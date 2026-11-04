import { graphic } from '../data/graphics.ts'
import { type IndexedBitmap, flipHorizontal, shrinkBitmap } from '../data/graphicsDat.ts'
import type { Door } from '../dungeon/doors.ts'
import {
  DOOR_FRAME_FRAMES,
  DOOR_ORNAMENT_COORDINATE_SETS,
  DOOR_ORNAMENT_COORDINATE_SET_INDICES,
  DOOR_ORNAMENT_PALETTE_D2,
  DOOR_ORNAMENT_PALETTE_D3,
} from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import { blitFrame } from './blit.ts'
import { ViewSquare } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Doors and door frames use colour 10 (flesh) as transparency; door ornaments are blitted onto the door with colour 9 (gold) transparent. */
const TRANSPARENT = 10
const ORNAMENT_TRANSPARENT = 9
/** C303_GRAPHIC_FIRST_DOOR_ORNAMENT and C301_GRAPHIC_FIRST_DOOR_MASK (C15_DOOR_ORNAMENT_DESTROYED_MASK, drawn with coordinate set 1). */
const FIRST_DOOR_ORNAMENT = 303
const DESTROYED_MASK = 301
const DESTROYED_MASK_COORDINATE_SET = 1
/** C077_GRAPHIC_FIRST_WALL_SET + the G088 slot - 1 of the door frame bitmaps (wall set 0). */
const DoorFrameGraphic = {
  Front: 77,
  LeftD1C: 78,
  LeftD2C: 79,
  LeftD3C: 80,
  LeftD3L: 81,
  TopD1LCR: 82,
  TopD2LCR: 83,
} as const

/** C0_VIEW_DOOR_ORNAMENT_D3LCR .. C2_VIEW_DOOR_ORNAMENT_D1LCR, also the offset of the door's bitmap in its door set. */
const doorView = (depth: number) => 3 - depth

const cache = new Map<string, OffscreenCanvas>()

function cached(key: string, make: () => IndexedBitmap): OffscreenCanvas {
  let canvas = cache.get(key)
  if (!canvas) {
    canvas = bitmapToCanvas(make(), { transparent: TRANSPARENT })
    cache.set(key, canvas)
  }
  return canvas
}

/**
 * F109_DUNGEONVIEW_DrawDoorOrnament: blit a door ornament (or door mask)
 * into its G207 coordinates on the door bitmap, shrunk from the D1 bitmap
 * with G201 / G200's palette changes for D2 / D3. Colour 9 is transparent.
 */
function drawDoorOrnament(door: IndexedBitmap, native: IndexedBitmap, coordinateSet: number, view: number): void {
  const [x1, x2, y1, y2, , height] = DOOR_ORNAMENT_COORDINATE_SETS[coordinateSet][view]
  const ornament = view === 2 ? native : shrinkBitmap(native, x2 - x1 + 1, height, view === 0 ? DOOR_ORNAMENT_PALETTE_D3 : DOOR_ORNAMENT_PALETTE_D2)
  for (let y = y1; y <= y2 && y - y1 < ornament.height && y < door.height; y++) {
    for (let x = x1; x <= x2 && x - x1 < ornament.width && x < door.width; x++) {
      const c = ornament.pixels[(y - y1) * ornament.width + (x - x1)]
      if (c !== ORNAMENT_TRANSPARENT) door.pixels[y * door.width + x] = c
    }
  }
}

/** F131: mirror top to bottom. */
function flipVertical(bmp: IndexedBitmap): IndexedBitmap {
  const pixels = new Uint8Array(bmp.pixels.length)
  for (let y = 0; y < bmp.height; y++) pixels.set(bmp.pixels.subarray((bmp.height - 1 - y) * bmp.width, (bmp.height - y) * bmp.width), y * bmp.width)
  return { width: bmp.width, height: bmp.height, pixels }
}

/**
 * The closed door image F111 crops for a door at depth 1-3: its door set's
 * bitmap with the door's ornament and, if destroyed, the C15 mask (which
 * punches the hole) drawn on it. An animated door is mirrored at random
 * each time it is drawn: `random` (0-3) picks the horizontal and vertical
 * flips.
 */
export function doorSprite(door: Door, depth: number, random: number): OffscreenCanvas {
  const view = doorView(depth)
  const flips = door.animated ? random & 3 : 0
  return cached(`${door.graphic}|${door.ornament}|${door.destroyed}|${view}|${flips}`, () => {
    const native = graphic(door.graphic + view)
    let bmp: IndexedBitmap = { width: native.width, height: native.height, pixels: native.pixels.slice() }
    if (door.ornament !== null) drawDoorOrnament(bmp, graphic(FIRST_DOOR_ORNAMENT + door.ornament), DOOR_ORNAMENT_COORDINATE_SET_INDICES[door.ornament], view)
    if (flips & 1) bmp = flipHorizontal(bmp)
    if (flips & 2) bmp = flipVertical(bmp)
    if (door.destroyed) drawDoorOrnament(bmp, graphic(DESTROYED_MASK), DESTROYED_MASK_COORDINATE_SET, view)
    return bmp
  })
}

/** One door frame bitmap: its graphic, its DOOR_FRAME_FRAMES index (G164 + i), and whether F103 mirrors it. */
type FramePiece = readonly [graphic: number, frame: number, flip: boolean]

/**
 * The door frame pieces F116-F127 blit for a door seen face-on, in order:
 * the D3 and D2C/D1C pillars (the right one is the mirrored left one) and
 * the D2/D1 lintels. Side doors at D3 and D1/D2 sides show only part of
 * this, as the walls beside them hide the rest.
 */
const FRONT_FRAMES: Partial<Record<ViewSquare, readonly FramePiece[]>> = {
  [ViewSquare.D3L]: [[DoorFrameGraphic.LeftD3L, 0, false]],
  [ViewSquare.D3R]: [[DoorFrameGraphic.LeftD3L, 1, true]],
  [ViewSquare.D3C]: [
    [DoorFrameGraphic.LeftD3C, 2, false],
    [DoorFrameGraphic.LeftD3C, 3, true],
  ],
  [ViewSquare.D2L]: [[DoorFrameGraphic.TopD2LCR, 9, false]],
  [ViewSquare.D2R]: [[DoorFrameGraphic.TopD2LCR, 11, false]],
  [ViewSquare.D2C]: [
    [DoorFrameGraphic.TopD2LCR, 10, false],
    [DoorFrameGraphic.LeftD2C, 4, false],
    [DoorFrameGraphic.LeftD2C, 5, true],
  ],
  [ViewSquare.D1L]: [[DoorFrameGraphic.TopD1LCR, 12, false]],
  [ViewSquare.D1R]: [[DoorFrameGraphic.TopD1LCR, 14, false]],
  [ViewSquare.D1C]: [
    [DoorFrameGraphic.TopD1LCR, 13, false],
    [DoorFrameGraphic.LeftD1C, 6, false],
    [DoorFrameGraphic.LeftD1C, 7, true],
  ],
}

/** G172: standing in a doorway and looking across it (C16_ELEMENT_DOOR_SIDE at D0C), the frame's edge is straight ahead. */
const D0C_SIDE_FRAME: FramePiece = [DoorFrameGraphic.Front, 8, false]

function drawPiece(ctx: Ctx2D, [index, frame, flip]: FramePiece): void {
  blitFrame(ctx, cached(`frame|${index}|${flip}`, () => (flip ? flipHorizontal(graphic(index)) : graphic(index))), DOOR_FRAME_FRAMES[frame])
}

/** F100 / F103 for the door frame of a door seen face-on. */
export function drawDoorFrame(ctx: Ctx2D, square: ViewSquare): void {
  for (const piece of FRONT_FRAMES[square] ?? []) drawPiece(ctx, piece)
}

/** F127: the edge of the doorway the party stands in. */
export function drawDoorFrameD0C(ctx: Ctx2D): void {
  drawPiece(ctx, D0C_SIDE_FRAME)
}
