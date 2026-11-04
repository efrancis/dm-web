import { Graphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, flipHorizontal, shrinkBitmap } from '../data/graphicsDat.ts'
import { CreatureGraphic, CreatureSize, creatureInfo, creatureSize } from '../creatures/creatureInfo.ts'
import type { Creature, Group } from '../creatures/groups.ts'
import type { Direction } from '../dungeon/party.ts'
import { CREATURE_ASPECTS, CREATURE_COORDINATE_SETS, CREATURE_SHIFT_SETS } from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import type { MapPalette } from './dungeonPalette.ts'
import type { CellHalf } from './projectileSprites.ts'
import { ViewSquare } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** C20_SCALE_D2 and C16_SCALE_D3, in 32nds. */
const SCALE_D2 = 20
const SCALE_D3 = 16
/** M78_SCALED_DIMENSION. */
const scaled = (dimension: number, scale: number) => (dimension * scale + (scale >> 1)) >> 5

/** View cells of the coordinate tables: the four quarters, then the centre (C04_VIEW_CELL_FRONT_ROW). */
const CENTER_VIEW_CELL = 4
/** C00_VIEW_CELL_LEFT_COLUMN / C01_VIEW_CELL_RIGHT_COLUMN, for a pair of half-square creatures seen from the front. */
const LEFT_COLUMN = 0
const RIGHT_COLUMN = 1
/** F115: a creature in a side lane is drawn 100 pixels left or right of the centre lane's position. */
const LANE_OFFSET = 100

const cache = new Map<string, OffscreenCanvas>()

/** The creature bitmap to draw, shrunk and recoloured for depth and mirrored as needed, cached. */
function sprite(type: number, bitmapIndex: number, depth: number, flip: boolean, transparent: number, palette: MapPalette): OffscreenCanvas {
  // F115: the creature's front, side, back and attack bitmaps follow each other from its aspect's first one.
  const native = graphic(Graphic.FirstCreature + CREATURE_ASPECTS[creatureInfo(type).aspectIndex].firstNativeBitmapRelativeIndex + bitmapIndex)
  const key = `${type}|${bitmapIndex}|${depth}|${flip}|${palette.key}`
  let canvas = cache.get(key)
  if (!canvas) {
    let bmp: IndexedBitmap = native
    if (depth >= 2) {
      const scale = depth === 2 ? SCALE_D2 : SCALE_D3
      // ByteWidth is half the pixel width: DM scales it, then doubles it back.
      bmp = shrinkBitmap(native, scaled(native.width >> 1, scale) << 1, scaled(native.height, scale), depth === 2 ? palette.creatureD2 : palette.creatureD3)
    }
    if (flip) bmp = flipHorizontal(bmp)
    canvas = bitmapToCanvas(bmp, { transparent })
    cache.set(key, canvas)
  }
  return canvas
}

/**
 * Which of the creature's bitmaps F115 uses (front, side, back, attack, in
 * that order among those it has) and whether to mirror it, from the angle
 * between the creature's and the party's facing.
 */
function bitmapFor(group: Group, creature: Creature, partyDirection: Direction): { index: number; flip: boolean } {
  const graphicInfo = creatureInfo(group.type).graphicInfo
  const delta = (partyDirection - creature.direction) & 3
  const hasSide = (graphicInfo & CreatureGraphic.Side) !== 0
  const hasBack = (graphicInfo & CreatureGraphic.Back) !== 0
  if (hasSide && delta & 1) return { index: 1, flip: delta === 1 }
  if (hasBack && delta === 0) return { index: hasSide ? 2 : 1, flip: false }
  if (creature.aspect.attacking && graphicInfo & CreatureGraphic.Attack) {
    return { index: 1 + Number(hasSide) + Number(hasBack), flip: creature.aspect.flip }
  }
  return { index: 0, flip: (graphicInfo & CreatureGraphic.FlipNonAttack) !== 0 && creature.aspect.flip }
}

/**
 * Port of the creature part of F115_DUNGEONVIEW_DrawObjectsCreaturesProjectilesExplosions:
 * draw the creatures of a group in view square `square`, in viewport-local
 * coordinates. Quarter-square creatures stand in their cells (far cells in
 * the 'far' pass, near cells after); a centred creature, full-square
 * creatures and half-square pairs (always shown from the front here) are
 * drawn last, in front of a door.
 */
export function drawSquareCreatures(
  ctx: Ctx2D,
  group: Group,
  square: ViewSquare,
  depth: number,
  partyDirection: Direction,
  half: CellHalf,
  palette: MapPalette,
): void {
  if (square === ViewSquare.D0C || square > ViewSquare.D0R) return
  const info = creatureInfo(group.type)
  const aspect = CREATURE_ASPECTS[info.aspectIndex]
  const size = creatureSize(info)
  // The coordinate tables skip D0C: D0L and D0R move down one row.
  const row = square > ViewSquare.D0C ? square - 1 : square
  const lane = (square + 3) % 3
  const coordinates = CREATURE_COORDINATE_SETS[aspect.coordinateSet][row]
  const shiftSet = CREATURE_SHIFT_SETS[depth >= 2 ? depth - 1 : 0]
  const transparent = depth >= 2 ? (depth === 2 ? palette.creatureD2 : palette.creatureD3)[aspect.transparentColor] : aspect.transparentColor

  const draw = (creature: Creature, viewCell: number) => {
    const [cx, cy] = coordinates[viewCell]
    if (!cy) return // Not visible from here.
    const { index, flip } = bitmapFor(group, creature, partyDirection)
    const image = sprite(group.type, index, depth, flip, transparent, palette)
    let x = cx + shiftSet[creature.aspect.horizontalOffset]
    if (lane === 1) x -= LANE_OFFSET
    else if (lane === 2) x += LANE_OFFSET
    const bottom = cy + shiftSet[creature.aspect.verticalOffset]
    // Box X1 = x - ByteWidth + 1, X2 = x + ByteWidth; the bitmap's bottom row is at y.
    ctx.drawImage(image, x - (image.width >> 1) + 1, bottom - image.height + 1)
  }

  const viewCellOf = (cell: number) => (cell - partyDirection + 4) & 3
  if (size === CreatureSize.Quarter && !group.centered) {
    const ordered = [...group.creatures].sort((a, b) => Number(viewCellOf(a.cell) >= 2) - Number(viewCellOf(b.cell) >= 2))
    for (const creature of ordered) {
      const viewCell = viewCellOf(creature.cell)
      if (half === 'all' || (half === 'far') === viewCell < 2) draw(creature, viewCell)
    }
    return
  }
  if (half === 'far') return
  if (group.centered || size === CreatureSize.Full) {
    draw(group.creatures[0], CENTER_VIEW_CELL)
    return
  }
  // Half-square creatures, front view: the one on the left half of the square in the left column.
  for (const creature of group.creatures) {
    const onLeft = creature.cell === partyDirection || creature.cell === ((partyDirection + 3) & 3)
    draw(creature, onLeft ? LEFT_COLUMN : RIGHT_COLUMN)
  }
}
