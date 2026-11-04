import { Graphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, flipHorizontal } from '../data/graphicsDat.ts'
import { FIELD_ASPECTS, PIT_FRAMES } from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import { ViewSquare, WALL_FRAME_BOXES } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Pit bitmaps (like floor objects) use C10_COLOR_FLESH as transparency. */
const TRANSPARENT = 10

/** How a view square draws a pit: its PIT_FRAMES entry, its PIT_BITMAPS index (and invisible variant), mirrored or not. */
interface PitView {
  readonly frame: number
  readonly bitmap: number
  /** The C057..C062 invisible pit bitmap, or null where invisible pits aren't drawn (D3). */
  readonly invisibleBitmap: number | null
  readonly flip: boolean
}

/** F116-F127's floor pits (C049..C062, frames G140-G151). Right-hand squares mirror the left ones (F105). */
const FLOOR_PITS: Partial<Record<ViewSquare, PitView>> = {
  [ViewSquare.D3L]: { frame: 0, bitmap: 0, invisibleBitmap: null, flip: false },
  [ViewSquare.D3C]: { frame: 1, bitmap: 1, invisibleBitmap: null, flip: false },
  [ViewSquare.D3R]: { frame: 2, bitmap: 0, invisibleBitmap: null, flip: true },
  [ViewSquare.D2L]: { frame: 3, bitmap: 2, invisibleBitmap: 8, flip: false },
  [ViewSquare.D2C]: { frame: 4, bitmap: 3, invisibleBitmap: 9, flip: false },
  [ViewSquare.D2R]: { frame: 5, bitmap: 2, invisibleBitmap: 8, flip: true },
  [ViewSquare.D1L]: { frame: 6, bitmap: 4, invisibleBitmap: 10, flip: false },
  [ViewSquare.D1C]: { frame: 7, bitmap: 5, invisibleBitmap: 11, flip: false },
  [ViewSquare.D1R]: { frame: 8, bitmap: 4, invisibleBitmap: 10, flip: true },
  [ViewSquare.D0L]: { frame: 9, bitmap: 6, invisibleBitmap: 12, flip: false },
  [ViewSquare.D0C]: { frame: 10, bitmap: 7, invisibleBitmap: 13, flip: false },
  [ViewSquare.D0R]: { frame: 11, bitmap: 6, invisibleBitmap: 12, flip: true },
}

/** F112's ceiling pits (C063..C068, frames G152-G160): none at D3. */
const CEILING_PITS: Partial<Record<ViewSquare, PitView>> = {
  [ViewSquare.D2L]: { frame: 12, bitmap: 14, invisibleBitmap: null, flip: false },
  [ViewSquare.D2C]: { frame: 13, bitmap: 15, invisibleBitmap: null, flip: false },
  [ViewSquare.D2R]: { frame: 14, bitmap: 14, invisibleBitmap: null, flip: true },
  [ViewSquare.D1L]: { frame: 15, bitmap: 16, invisibleBitmap: null, flip: false },
  [ViewSquare.D1C]: { frame: 16, bitmap: 17, invisibleBitmap: null, flip: false },
  [ViewSquare.D1R]: { frame: 17, bitmap: 16, invisibleBitmap: null, flip: true },
  [ViewSquare.D0L]: { frame: 18, bitmap: 18, invisibleBitmap: null, flip: false },
  [ViewSquare.D0C]: { frame: 19, bitmap: 19, invisibleBitmap: null, flip: false },
  [ViewSquare.D0R]: { frame: 20, bitmap: 18, invisibleBitmap: null, flip: true },
}

const pitCache = new Map<string, OffscreenCanvas>()

function pitCanvas(bitmap: number, flip: boolean): OffscreenCanvas {
  const key = `${bitmap}|${flip}`
  let canvas = pitCache.get(key)
  if (!canvas) {
    const native = graphic(Graphic.FirstPit + bitmap)
    canvas = bitmapToCanvas(flip ? flipHorizontal(native) : native, { transparent: TRANSPARENT })
    pitCache.set(key, canvas)
  }
  return canvas
}

/** F104 / F105: blit a FRAME's box of a (possibly mirrored) bitmap into the viewport. */
function blitFrame(ctx: Ctx2D, view: PitView, bitmap: number): void {
  const [x1, x2, y1, y2, , , sourceX, sourceY] = PIT_FRAMES[view.frame]
  const w = x2 - x1 + 1
  const h = y2 - y1 + 1
  ctx.drawImage(pitCanvas(bitmap, view.flip), sourceX, sourceY, w, h, x1, y1, w, h)
}

/**
 * F104_DUNGEONVIEW_DrawFloorPitOrStairsBitmap for an open pit on a view
 * square: the hole in the floor, or the faint outline of an invisible pit
 * (not drawn at D3). The side squares at D3 beyond the frame (D3L2/D3R2)
 * show none.
 */
export function drawFloorPit(ctx: Ctx2D, square: ViewSquare, invisible: boolean): void {
  const view = FLOOR_PITS[square]
  if (!view) return
  const bitmap = invisible ? view.invisibleBitmap : view.bitmap
  if (bitmap !== null) blitFrame(ctx, view, bitmap)
}

/** F112_DUNGEONVIEW_DrawCeilingPit: the hole above a square that is an open pit on the level above. */
export function drawCeilingPit(ctx: Ctx2D, square: ViewSquare): void {
  const view = CEILING_PITS[square]
  if (view) blitFrame(ctx, view, view.bitmap)
}

/** F133's source: a bitmap is a stream of 16-pixel units, row by row. */
const UNIT = 16
const fieldMaskCache = new Map<number, IndexedBitmap>()

function fieldMask(mask: number): IndexedBitmap {
  let bitmap = fieldMaskCache.get(mask)
  if (!bitmap) {
    const native = graphic(Graphic.FirstFieldMask + (mask & 0x7f))
    bitmap = mask & 0x80 ? flipHorizontal(native) : native
    fieldMaskCache.set(mask, bitmap)
  }
  return bitmap
}

const fieldCache = new Map<string, OffscreenCanvas>()

/**
 * F113_DUNGEONVIEW_DrawField for a visible teleporter on a view square,
 * drawn over everything on it. F133_VIDEO_BlitBoxFilledWithMaskedBitmap
 * fills the square's wall frame box with the 32x32 field pattern read as a
 * stream of 16-pixel units, from a random unit to a random last one and
 * back to the first, so the speckles never line up and shimmer each time
 * the view is redrawn (here: each game tick, `tick`). Side squares shape
 * the field with a mask (flipped on the left), shifted by the aspect's x;
 * flesh-coloured pixels stay transparent.
 */
export function drawTeleporterField(ctx: Ctx2D, square: ViewSquare, tick: number): void {
  // G188 covers D3C..D0R only: DM draws nothing but walls on the D3L2 / D3R2 slivers.
  if (!FIELD_ASPECTS[square]) return
  const key = `${square}|${tick}`
  let canvas = fieldCache.get(key)
  if (!canvas) {
    if (fieldCache.size > 64) fieldCache.clear()
    canvas = fieldCanvas(square)
    fieldCache.set(key, canvas)
  }
  const box = WALL_FRAME_BOXES[square]
  ctx.drawImage(canvas, box.x1, box.y1)
}

function fieldCanvas(square: ViewSquare): OffscreenCanvas {
  const [, baseStartUnit, transparentByte, maskByte, , , maskX] = FIELD_ASPECTS[square]
  const box = WALL_FRAME_BOXES[square]
  const width = box.x2 - box.x1 + 1
  const height = box.y2 - box.y1 + 1
  const useMask = transparentByte !== 255 && !(transparentByte & 0x80) && maskByte !== 255
  const transparent = transparentByte & 0x7f
  const mask = useMask ? fieldMask(maskByte) : null
  const source = graphic(Graphic.FirstField)
  const unitsPerRow = source.width / UNIT
  // Visual randomness only: the game's random number sequence is left alone.
  const lastUnit = baseStartUnit + Math.floor(Math.random() * 2)
  let unit = Math.floor(Math.random() * 32)
  const pixels = new Uint8Array(width * height).fill(transparent)
  for (let y = 0; y < height; y++) {
    for (let x0 = 0; x0 < width; x0 += UNIT) {
      const sourceRow = Math.floor(unit / unitsPerRow) % source.height
      const sourceX = (unit % unitsPerRow) * UNIT
      for (let i = 0; i < UNIT && x0 + i < width; i++) {
        const x = x0 + i
        if (mask && !mask.pixels[y * mask.width + x + maskX]) continue
        pixels[y * width + x] = source.pixels[sourceRow * source.width + sourceX + i]
      }
      if (++unit > lastUnit) unit = 0
    }
  }
  return bitmapToCanvas({ width, height, pixels }, { transparent: TRANSPARENT })
}
