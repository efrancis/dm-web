import { Graphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, flipHorizontal, shrinkBitmap } from '../data/graphicsDat.ts'
import type { Direction } from '../dungeon/party.ts'
import { type FloorItem, type Item, objectInfo } from '../items/items.ts'
import {
  CREATURE_SHIFT_SETS,
  FLOOR_PALETTE_D2,
  FLOOR_PALETTE_D3,
  OBJECT_ASPECTS,
  OBJECT_COORDINATE_SETS,
  OBJECT_PILE_SHIFTS,
} from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import type { CellHalf } from './projectileSprites.ts'
import { type Box, ViewSquare } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Object bitmaps use C10_COLOR_FLESH as transparency. */
const TRANSPARENT = 10
/** MASK0x0001_FLIP_ON_RIGHT and MASK0x0010_ALCOVE in OBJECT_ASPECT.GraphicInfo. */
const FLIP_ON_RIGHT = 0x0001
const ALCOVE_IMAGE = 0x0010
/** C04_VIEW_CELL_ALCOVE: the OBJECT_COORDINATE_SETS entry for objects in an alcove. */
const VIEW_CELL_ALCOVE = 4
const SCALE_D2 = 20
const SCALE_D3 = 16
/** M78_SCALED_DIMENSION. */
const scaled = (dimension: number, scale: number) => (dimension * scale + (scale >> 1)) >> 5

const cache = new Map<string, OffscreenCanvas>()

/** An object's bitmap at a scale; `alcove` picks its alcove image (the next graphic: a chest seen from the front). */
function sprite(aspectIndex: number, scale: number, flip: boolean, alcove = false): OffscreenCanvas {
  const native = graphic(Graphic.FirstObject + OBJECT_ASPECTS[aspectIndex].firstNativeBitmapRelativeIndex + (alcove ? 1 : 0))
  const key = `${aspectIndex}|${scale}|${flip}|${alcove}`
  let canvas = cache.get(key)
  if (!canvas) {
    let bmp: IndexedBitmap = native
    if (scale) {
      bmp = shrinkBitmap(native, scaled(native.width >> 1, scale) << 1, scaled(native.height, scale), scale === SCALE_D2 ? FLOOR_PALETTE_D2 : FLOOR_PALETTE_D3)
    }
    if (flip) bmp = flipHorizontal(bmp)
    canvas = bitmapToCanvas(bmp, { transparent: TRANSPARENT })
    cache.set(key, canvas)
  }
  return canvas
}

/** An object's native floor bitmap, for drawing it in flight (null if not embedded). */
export const objectFloorSprite = (item: Item): OffscreenCanvas => sprite(objectInfo(item).aspectIndex, 0, false)

/**
 * The object part of F115_DUNGEONVIEW_DrawObjectsCreaturesProjectilesExplosions:
 * objects lying in the cells of a view square, in viewport-local
 * coordinates. Objects at D0C and in the near cells of D1 are drawn at
 * full size, the rest shrunk for D2 or D3 with darker colours. Objects in
 * a pile are spread a little (G217); some are mirrored on the right. Not
 * visible on the side squares beside the party.
 *
 * Objects the party can reach (the front cells of its own square, the near
 * cells of the square ahead) record where the top object of each pile was
 * drawn in `grabBoxes`, by view cell (G291_aauc_DungeonViewClickableBoxes).
 */
export function drawSquareObjects(
  ctx: Ctx2D,
  items: readonly FloorItem[],
  square: ViewSquare,
  partyDirection: Direction,
  half: CellHalf,
  grabBoxes?: (Box | null)[],
): void {
  if (square > ViewSquare.D0C || !items.length) return
  // Far cells first, so nearer objects overlap them.
  for (const viewCells of [[0, 1], [3, 2]]) {
    for (const viewCell of viewCells) {
      if (half !== 'all' && (half === 'far') !== viewCell < 2) continue
      drawPile(ctx, items, square, viewCell, (viewCell + partyDirection) & 3, grabBoxes)
    }
  }
}

/**
 * F115 called with C0000_CELL_ORDER_ALCOVE: the objects in the alcove of a
 * wall square seen face-on, i.e. in the wall's cell facing the party.
 */
export function drawAlcoveObjects(ctx: Ctx2D, items: readonly FloorItem[], square: ViewSquare, partyDirection: Direction): void {
  if (square > ViewSquare.D1C || !items.length) return
  drawPile(ctx, items, square, VIEW_CELL_ALCOVE, (partyDirection + 2) & 3)
}

/** The objects in one cell of a square, drawn at view cell `viewCell`'s coordinates (pile spread by G217). */
function drawPile(ctx: Ctx2D, items: readonly FloorItem[], square: ViewSquare, viewCell: number, cell: number, grabBoxes?: (Box | null)[]): void {
  const lane = (square + 3) % 3
  const inAlcove = viewCell === VIEW_CELL_ALCOVE
  // Alcove piles start further into the shift table and wrap before its end.
  let shiftIndex = (inAlcove ? 2 : 0) + ((cell & 1) << 3)
  for (const { item } of items.filter((i) => i.cell === cell)) {
    const aspectIndex = objectInfo(item).aspectIndex
    const aspect = OBJECT_ASPECTS[aspectIndex]
    const [cx, cy] = OBJECT_COORDINATE_SETS[aspect.coordinateSet][square][viewCell]
    if (!cy) continue
    const alcoveImage = inAlcove && (aspect.graphicInfo & ALCOVE_IMAGE) !== 0 && lane === 0
    const flip = (aspect.graphicInfo & FLIP_ON_RIGHT) !== 0 && !alcoveImage && (lane === 2 || (lane === 0 && (viewCell === 1 || viewCell === 2)))
    let scale = 0
    let shiftSet = 0
    if (square === ViewSquare.D0C || (square >= ViewSquare.D1C && viewCell >= 2)) {
      scale = 0
    } else if (square >= ViewSquare.D1C || (square >= ViewSquare.D2C && viewCell >= 2)) {
      scale = SCALE_D2
      shiftSet = 1
    } else {
      scale = SCALE_D3
      shiftSet = 2
    }
    const [xShift, yShift] = OBJECT_PILE_SHIFTS[shiftIndex]
    shiftIndex = inAlcove ? (shiftIndex + 1 >= 14 ? 2 : shiftIndex + 1) : (shiftIndex + 1) & 15
    const x = cx + CREATURE_SHIFT_SETS[shiftSet][xShift]
    const bottom = cy + CREATURE_SHIFT_SETS[shiftSet][yShift]
    const image = sprite(aspectIndex, scale, flip, alcoveImage)
    const left = x - (image.width >> 1) + 1
    const width = image.width
    ctx.drawImage(image, left, bottom - image.height + 1)
    const top = bottom - image.height + 1
    const grabbable = (square === ViewSquare.D0C && viewCell < 2) || (square === ViewSquare.D1C && (viewCell === 2 || viewCell === 3))
    if (grabbable && grabBoxes) {
      grabBoxes[viewCell] = { x1: Math.max(0, left), x2: Math.min(223, left + width - 1), y1: Math.max(0, top), y2: Math.min(135, bottom) }
    }
  }
}
