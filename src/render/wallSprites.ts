import { Graphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, flipHorizontal } from '../data/graphicsDat.ts'
import { WALL_FRAMES, WALL_PATCH_BEHIND_INSCRIPTION } from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import { blitBox } from './blit.ts'
import { ViewSquare } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * The wall set and floor set bitmaps (F094 / F095) and how DM draws them:
 * F098 copies the ceiling (rows 0-28) and the floor (rows 66-135) into the
 * viewport, black between; F100 blits a wall bitmap through its G163 frame
 * with colour 10 transparent. DM only has floor set 0 and wall set 0.
 */

/** C077 + i: the 13 graphics of a wall set, as G088 slots 1-13 (slot 0 and 14 are flipped copies). */
const WallGraphic = {
  WallD0R: 7,
  WallD0L: 8,
  WallD1LCR: 9,
  WallD2LCR: 10,
  WallD3LCR: 11,
  WallD3L2: 12,
} as const

const CEILING_HEIGHT = 29
const FLOOR_TOP = 66
const VIEWPORT_WIDTH = 224
/** F100's transparent colour, C10_COLOR_FLESH. */
const TRANSPARENT = 10

/** The wall graphic F116-F127 and F128 blit for each view square (D0C has none). */
const SQUARE_WALL: Readonly<Record<ViewSquare, number | null>> = {
  [ViewSquare.D3C]: WallGraphic.WallD3LCR,
  [ViewSquare.D3L]: WallGraphic.WallD3LCR,
  [ViewSquare.D3R]: WallGraphic.WallD3LCR,
  [ViewSquare.D2C]: WallGraphic.WallD2LCR,
  [ViewSquare.D2L]: WallGraphic.WallD2LCR,
  [ViewSquare.D2R]: WallGraphic.WallD2LCR,
  [ViewSquare.D1C]: WallGraphic.WallD1LCR,
  [ViewSquare.D1L]: WallGraphic.WallD1LCR,
  [ViewSquare.D1R]: WallGraphic.WallD1LCR,
  [ViewSquare.D0C]: null,
  [ViewSquare.D0L]: WallGraphic.WallD0L,
  [ViewSquare.D0R]: WallGraphic.WallD0R,
  [ViewSquare.D3R2]: WallGraphic.WallD3L2,
  [ViewSquare.D3L2]: WallGraphic.WallD3L2,
}

/**
 * The D3LCR and D2LCR bitmaps have padding on the right, so F096 builds their
 * flipped copies by blitting the mirrored bitmap from source x 11 / 8 into
 * G161 / G162 (x 0-115 / 0-135), filling the rest with colour 10.
 */
const FLIPPED_WALL_SHIFT: Readonly<Record<number, { sourceX: number; x2: number }>> = {
  [WallGraphic.WallD3LCR]: { sourceX: 11, x2: 115 },
  [WallGraphic.WallD2LCR]: { sourceX: 8, x2: 135 },
}

function flip(bitmap: IndexedBitmap, index: number): IndexedBitmap {
  const mirrored = flipHorizontal(bitmap)
  const shift = FLIPPED_WALL_SHIFT[index - Graphic.FirstWallSet]
  if (!shift) return mirrored
  const { width, height } = bitmap
  const pixels = new Uint8Array(width * height).fill(TRANSPARENT)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x <= shift.x2; x++) pixels[y * width + x] = mirrored.pixels[y * width + x + shift.sourceX]
  }
  return { width, height, pixels }
}

const cache = new Map<string, OffscreenCanvas>()

function canvasFor(index: number, flipped: boolean, transparent?: number): OffscreenCanvas {
  const key = `${index}|${flipped}|${transparent}`
  let canvas = cache.get(key)
  if (!canvas) {
    const bitmap = graphic(index)
    canvas = bitmapToCanvas(flipped ? flip(bitmap, index) : bitmap, { transparent })
    cache.set(key, canvas)
  }
  return canvas
}

/**
 * F128: whether this view uses the mirrored floor and walls, ((x + y +
 * direction) & 1), so that stepping or turning changes the picture. DM
 * mirrors the walls only with a large heap (1 MB machines); this always does.
 */
export const isViewFlipped = (x: number, y: number, direction: number) => ((x + y + direction) & 1) === 1

/** F098 with F128's flip: the floor is mirrored in flipped views, the ceiling in the others. */
export function drawFloorAndCeilingBitmaps(ctx: Ctx2D, flipped: boolean): void {
  ctx.fillStyle = '#000'
  ctx.fillRect(0, CEILING_HEIGHT, VIEWPORT_WIDTH, FLOOR_TOP - CEILING_HEIGHT)
  ctx.drawImage(canvasFor(Graphic.FirstFloorSet + 1, !flipped), 0, 0)
  ctx.drawImage(canvasFor(Graphic.FirstFloorSet, flipped), 0, FLOOR_TOP)
}

/** F100: the wall of a view square through its G163 frame. D3R2 is D3L2 mirrored; the others are mirrored in flipped views. */
export function drawWallBitmap(ctx: Ctx2D, square: ViewSquare, flipped: boolean): void {
  let wall = SQUARE_WALL[square]
  const frame = WALL_FRAMES[square]
  if (wall === null || !frame.byteWidth) return
  // F096: the flipped D0L is the mirrored D0R and vice versa.
  if (flipped && wall === WallGraphic.WallD0L) wall = WallGraphic.WallD0R
  else if (flipped && wall === WallGraphic.WallD0R) wall = WallGraphic.WallD0L
  const flip = square === ViewSquare.D3R2 || (square !== ViewSquare.D3L2 && flipped)
  const { box } = frame
  const width = box.x2 - box.x1 + 1
  const height = box.y2 - box.y1 + 1
  ctx.drawImage(canvasFor(Graphic.FirstWallSet + wall, flip, TRANSPARENT), frame.x, frame.y, width, height, box.x1, box.y1, width, height)
}

/**
 * F107 before writing an inscription at D1C: copy a strip of the D1LCR wall
 * (as drawn, so mirrored in flipped views) from (94, 28) over G202's box,
 * covering the mortar joint the text would cross.
 */
export function drawWallPatchBehindInscription(ctx: Ctx2D, flipped: boolean): void {
  const [x1, x2, y1, y2] = WALL_PATCH_BEHIND_INSCRIPTION
  blitBox(ctx, canvasFor(Graphic.FirstWallSet + WallGraphic.WallD1LCR, flipped), x1, x2, y1, y2, 94, 28)
}
