/**
 * Port of A36M F0115_DUNGEONVIEW_DrawObjectsCreaturesProjectilesExplosions_CPSEF:
 * the things on one view square, drawn through the layout zones. For each
 * view cell in the order the caller gives: the objects on that cell, then
 * at most one creature (or a pair of half-square creatures), then the
 * projectiles. Explosions come last, over everything on the square.
 *
 * In an alcove only the objects show, and a Vi altar's rebirth explosions.
 */

import type { IndexedBitmap as Bitmap } from '../../data/graphicsDat.ts'
import { CreatureSize, creatureInfo, creatureSize } from '../../creatures/creatureInfo.ts'
import type { Group } from '../../creatures/groups.ts'
import type { Direction } from '../../dungeon/party.ts'
import { CENTERED_CELL, type Explosion, ExplosionType, type Projectile } from '../../dungeon/projectiles.ts'
import { type FloorItem, type Item, objectInfo, weaponInfo } from '../../items/items.ts'
import { CREATURE_ASPECTS, OBJECT_ASPECTS } from '../../data/tables.ts'
import { ZONE_SHIFT } from '../../data/zoneLayout.ts'
import type { Box } from '../../core/geometry.ts'

/** What F0115 needs from the viewport renderer. */
export interface ThingPainter {
  readonly bitmap: (graphic: number) => Bitmap
  /** F0675: shrunk to scale / 32 with palette changes (null: none), mirrored by `flip` (bit 0 left-right, bit 1 upside down). */
  readonly scaled: (graphic: number, flip: number, scale: number, palette: readonly number[] | null) => Bitmap
  /** F0791: place in zone (with ZONE_SHIFT, `shiftX` / `shiftY` move the anchor) and blit. */
  readonly blit: (bitmap: Bitmap, zone: number, transparent: number, shiftX: number, shiftY: number) => Box | null
  /** G0222 / G0221 with the map's replacement colours (F0093), for creatures at depth 2 / 3. */
  readonly creaturePalette: (depth: number) => readonly number[]
  /** F0113 with the Fluxcage field, in zone C702 + the square's field aspect index. */
  readonly drawFluxcage: (viewSquare: number) => void
  /** F0133: explosion pattern graphic `graphic` (optionally recoloured) over zone C004, for an explosion on the party's square. */
  readonly drawExplosionPattern: (graphic: number, palette: readonly number[] | null) => void
}

/** The things of one square, as F0115 walks its thing list. */
export interface SquareThings {
  readonly items: readonly FloorItem[]
  readonly group: Group | undefined
  /** F0176_GROUP_GetCreatureOrdinalInCell. */
  readonly creatureOrdinalInCell: (group: Group, cell: number) => number
  readonly projectiles: readonly Projectile[]
  readonly explosions: readonly Explosion[]
  /** The square's map coordinates (projectile flips depend on them). */
  readonly x: number
  readonly y: number
}

/** M609..M599 / C09..C15 view square indices. */
export const ViewSquareIndex = {
  D0C: 0, D0L: 1, D0R: 2, D1C: 3, D1L: 4, D1R: 5, D2C: 6, D2L: 7, D2R: 8, D2L2: 9, D2R2: 10,
  D3C: 11, D3L: 12, D3R: 13, D3L2: 14, D3R2: 15, D4C: 16, D4L: 17, D4R: 18,
} as const

/** G2026 / G2027: lane (-3 left .. 3 right) and depth (0-4) of each view square. */
const VIEW_LANE = [0, -1, 1, 0, -1, 1, 0, -1, 1, -2, 2, 0, -1, 1, -2, 2, 0, -1, 1]
const VIEW_DEPTH = [0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4]
/** G2028 / G2029 / G2033 / G2034: index of the square in the object / alcove / creature / explosion zone sets (-1: none). */
const OBJECT_ZONE_SET = [11, -1, -1, 8, 9, 10, 5, 6, 7, -1, -1, 0, 1, 2, 3, 4, -1, -1, -1]
const ALCOVE_ZONE_SET = [-1, -1, -1, 6, -1, -1, 3, 4, 5, -1, -1, 0, 1, 2, -1, -1, -1, -1, -1]
const CREATURE_ZONE_SET = [-1, 11, 12, 8, 9, 10, 5, 6, 7, -1, -1, 0, 1, 2, 3, 4, -1, -1, -1]
const EXPLOSION_ZONE_SET = [14, 15, 16, 11, 12, 13, 8, 9, 10, -1, -1, 3, 4, 5, 6, 7, 0, 1, 2]

/** C3000 / C3007: rebirth explosion steps 1 and 2, by alcove zone set. */
const ZONE_REBIRTH_STEP1 = 3000
const ZONE_REBIRTH_STEP2 = 3007
/** G2037_auc_RebirthStep1ExplosionScale / G2036_auc_RebirthStep2ExplosionScale, by alcove zone set. */
const REBIRTH_STEP1_SCALES = [15, 15, 15, 20, 20, 20, 32]
const REBIRTH_STEP2_SCALES = [12, 12, 12, 16, 16, 16, 24]
/** F0142's projectile aspect index for a Lightning Bolt, whose image rebirth step 1 shows. */
const LIGHTNING_BOLT_PROJECTILE_ASPECT = 3
/** C2500 / C2548 / C3200 / C2900 / C3014 / C3031 zones. */
const ZONE_OBJECT = 2500
const ZONE_ALCOVE_OBJECT = 2548
const ZONE_CREATURE = 3200
const ZONE_PROJECTILE = 2900
const ZONE_EXPLOSION_CENTERED = 3014
const ZONE_EXPLOSION = 3031

/** M612 / M618 / M613 / M614. */
const FIRST_OBJECT_GRAPHIC = 498
const FIRST_CREATURE_GRAPHIC = 584
const FIRST_PROJECTILE_GRAPHIC = 454
const FIRST_EXPLOSION_GRAPHIC = 486
/** M636_GRAPHIC_FIRST_EXPLOSION_PATTERN: 3 sizes per explosion aspect. */
const FIRST_EXPLOSION_PATTERN_GRAPHIC = 489
/** C050_EXPLOSION_FLUXCAGE. */
const EXPLOSION_FLUXCAGE = 50

const COLOR_FLESH = 10
const NO_FLIP = 0
const FLIP_HORIZONTAL = 1
const FLIP_VERTICAL = 2
/** C32_SCALE_D1: native size. */
const NATIVE_SCALE = 32

/** OBJECT_ASPECT.GraphicInfo: MASK0x0001_FLIP_ON_RIGHT, MASK0x0010_ALCOVE. */
const OBJECT_FLIP_ON_RIGHT = 0x0001
const OBJECT_ALCOVE_IMAGE = 0x0010
/** CREATURE_INFO.GraphicInfo bits. */
const CREATURE_FLIP_NON_ATTACK = 0x0004
const CREATURE_SIDE = 0x0008
const CREATURE_BACK = 0x0010
const CREATURE_ATTACK = 0x0020
const CREATURE_SPECIAL_D2_FRONT = 0x0080
const CREATURE_SPECIAL_D2_FRONT_IS_FLIPPED_FRONT = 0x0100

/** G2030_auc_ObjectScales, by shift set index 0-4 (D1 back .. D3 back / D4). */
const OBJECT_SCALES = [27, 21, 18, 14, 12]
/** G2031: palette changes by (shift set + 1) / 2: none, D2 (G0214), D3 (G0213). */
const PALETTE_FLOOR_D3: readonly number[] = [0, 12, 1, 3, 4, 3, 0, 6, 3, 9, 10, 11, 0, 2, 14, 13]
const PALETTE_FLOOR_D2: readonly number[] = [0, 1, 2, 3, 4, 3, 6, 7, 5, 9, 10, 11, 12, 13, 14, 15]
const OBJECT_PALETTES: readonly (readonly number[] | null)[] = [null, PALETTE_FLOOR_D2, PALETTE_FLOOR_D3]
/** G0075_apuc_PaletteChanges_Projectile, by projectile scale index / 2. */
const PROJECTILE_PALETTES: readonly (readonly number[] | null)[] = [null, null, PALETTE_FLOOR_D2, PALETTE_FLOOR_D3]
const SCALE_D2 = 21
const SCALE_D3 = 14
/** G0217_aauc_Graphic558_ObjectPileShiftSetIndices: [x, y] shift index pairs. */
const PILE_SHIFTS: readonly (readonly [number, number])[] = [
  [2, 5], [0, 6], [5, 7], [3, 0], [7, 1], [1, 2], [6, 3], [3, 3], [5, 5], [2, 6], [7, 7], [1, 0], [3, 1], [6, 2], [1, 3], [5, 3],
]
/** G0223_aac_Graphic558_ShiftSets: D0 back or D1 front, D1 back or D2 front, D2 back or D3 front. */
const SHIFT_SETS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 0, -3, -2, -1],
  [0, 1, 1, 2, 0, -2, -1, -1],
  [0, 1, 1, 1, 0, -1, -1, -1],
]
/** G0210_as_Graphic558_ProjectileAspects: first native bitmap (relative to M613) and GraphicInfo. */
const PROJECTILE_ASPECTS: readonly { readonly first: number; readonly graphicInfo: number }[] = [
  { first: 0, graphicInfo: 0x0011 }, { first: 3, graphicInfo: 0x0011 }, { first: 6, graphicInfo: 0x0010 }, { first: 9, graphicInfo: 0x0112 },
  { first: 11, graphicInfo: 0x0011 }, { first: 14, graphicInfo: 0x0010 }, { first: 17, graphicInfo: 0x0010 }, { first: 20, graphicInfo: 0x0011 },
  { first: 23, graphicInfo: 0x0011 }, { first: 26, graphicInfo: 0x0012 }, { first: 28, graphicInfo: 0x0103 }, { first: 29, graphicInfo: 0x0103 },
  { first: 30, graphicInfo: 0x0103 }, { first: 31, graphicInfo: 0x0103 },
]
/** PROJECTIL_ASPECT.GraphicInfo. */
const PROJECTILE_ASPECT_TYPE = 0x0003
const PROJECTILE_SIDE = 0x0010
const PROJECTILE_SCALE_WITH_KINETIC_ENERGY = 0x0100
const AspectType = { BackAndRotation: 0, BackNoRotation: 1, NoBackRotation: 2, NoBackNoRotation: 3 } as const
/** G0215_auc_Graphic558_ProjectileScales: D1 back, D2 front, D2 back, D3 front, D3 back, D4 front, D4 back. */
const PROJECTILE_SCALES = [32, 27, 21, 18, 14, 12, 9]
/** G0216_auc_Graphic558_ExplosionBaseScales by depth. */
const EXPLOSION_BASE_SCALES = [32, 32, 21, 14, 9]
/** G0212_auc_Graphic558_PaletteChanges_Smoke. */
const PALETTE_SMOKE: readonly number[] = [0, 1, 2, 3, 4, 5, 12, 1, 8, 9, 10, 11, 12, 13, 14, 15]
/** C0..C3_EXPLOSION_ASPECT_*. */
const ExplosionAspect = { Fire: 0, Spell: 1, Poison: 2, Smoke: 3 } as const

/** F0142_DUNGEON_GetProjectileAspect: a projectile aspect index (spells, weapons that fly with their own image), or else the object aspect. */
function projectileAspect(p: Projectile): { projectile: number } | { object: number } {
  if (p.item) {
    const ordinal = ((weaponInfo(p.item)?.attributes ?? 0) >> 8) & 0x1f
    return ordinal ? { projectile: ordinal - 1 } : { object: objectInfo(p.item).aspectIndex }
  }
  switch (p.type) {
    case ExplosionType.Fireball: return { projectile: 10 }
    case ExplosionType.Slime: return { projectile: 12 }
    case ExplosionType.LightningBolt: return { projectile: 3 }
    case ExplosionType.PoisonBolt:
    case ExplosionType.PoisonCloud: return { projectile: 13 }
    default: return { projectile: 11 }
  }
}

/** Decode a CELL_ORDER constant: optional door pass (1 or 2), then view cells (0 back left, 1 back right, 2 front right, 3 front left), or [] for an alcove. */
function cellOrder(order: number): { doorPass: number; cells: number[] } {
  let doorPass = 0
  if (order & 0x0008) {
    doorPass = (order & 0x0001) + 1
    order >>= 4
  }
  const cells: number[] = []
  for (; order; order >>= 4) cells.push((order & 0x0f) - 1)
  return { doorPass, cells }
}

/**
 * Draw the things of view square `viewSquare` for one F0115 call with cell
 * order `order` (a C0x... constant). `grabBoxes` receives the clickable box
 * of the top object of each reachable pile (G2210, by view cell).
 */
export function drawSquareThings(painter: ThingPainter, things: SquareThings, direction: Direction, viewSquare: number, order: number, grabBoxes: (Box | null)[]): void {
  const { doorPass, cells } = cellOrder(order)
  const alcove = cells.length === 0
  const lane = VIEW_LANE[viewSquare]
  const depth = VIEW_DEPTH[viewSquare]
  const zoneSet = alcove ? ALCOVE_ZONE_SET[viewSquare] : OBJECT_ZONE_SET[viewSquare]
  const group = things.group
  let creaturesDone = false
  let cellCounter = 0

  const drawObject = (aspectIndex: number, viewCell: number, alcoveImageWanted: boolean, zone: number | null, shiftIndex: number): void => {
    const aspect = OBJECT_ASPECTS[aspectIndex]
    let native = FIRST_OBJECT_GRAPHIC + aspect.firstNativeBitmapRelativeIndex
    const alcoveImage = alcoveImageWanted && (aspect.graphicInfo & OBJECT_ALCOVE_IMAGE) !== 0
    if (alcoveImage) native++
    const onRight = lane >= 1 || (lane === 0 && (viewCell === 1 || viewCell === 2))
    const flip = (aspect.graphicInfo & OBJECT_FLIP_ON_RIGHT) !== 0 && !alcoveImage && onRight ? FLIP_HORIZONTAL : NO_FLIP
    let shiftSet: number
    let bitmap: Bitmap
    if (depth === 0) {
      shiftSet = 0
      bitmap = painter.scaled(native, flip, NATIVE_SCALE, null)
    } else {
      shiftSet = depth * 2 - 1 - (viewCell === 4 ? 1 : viewCell >> 1)
      const scale = OBJECT_SCALES[shiftSet]
      shiftSet = (shiftSet + 1) >> 1
      bitmap = painter.scaled(native, flip, scale, OBJECT_PALETTES[shiftSet])
    }
    let box: Box | null
    if (zone === null) {
      // A pile is spread a little (G0217 / G0223); a projectile drawn as an object is not.
      const [sx, sy] = PILE_SHIFTS[shiftIndex]
      zone = alcove ? (ZONE_ALCOVE_OBJECT | ZONE_SHIFT) + aspect.coordinateSet * 7 + zoneSet : (ZONE_OBJECT | ZONE_SHIFT) + zoneSet * 4 + viewCell
      box = painter.blit(bitmap, zone, COLOR_FLESH, SHIFT_SETS[shiftSet][sx], SHIFT_SETS[shiftSet][sy])
    } else {
      box = painter.blit(bitmap, zone, COLOR_FLESH, 0, 0)
    }
    // G2210: the top object of a pile the party can reach (D0C front cells, D1C back cells, the alcove ahead: view cell 4).
    if (box && shiftSet === 0 && lane === 0) {
      const previous = grabBoxes[viewCell]
      grabBoxes[viewCell] = previous ? unionBox(previous, box) : minimumGrabBox(box)
    }
  }

  for (let c = 0; c <= cells.length; c++) {
    if (!alcove && c === cells.length) break
    const viewCell = alcove ? 4 : cells[c]
    const cell = alcove ? (direction + 2) & 3 : (viewCell + direction) & 3
    if (!alcove) cellCounter++
    // Draw objects.
    let shiftIndex = (alcove ? 2 : 0) + ((cell & 1) << 3)
    const visible = zoneSet >= 0 && (depth !== 3 || viewCell > 1) && (depth !== 0 || viewCell < 2)
    if (visible) {
      for (const { item, cell: itemCell } of things.items) {
        if (itemCell !== cell) continue
        drawObject(objectInfo(item).aspectIndex, viewCell, alcove && lane === 0, null, shiftIndex)
        shiftIndex++
        shiftIndex = alcove ? (shiftIndex >= 14 ? 2 : shiftIndex) : shiftIndex & 15
      }
    }
    if (alcove) break
    if (depth > 3) break
    // Draw creatures.
    const remaining = cells.length - c - 1
    const nextCell = remaining ? cells[c + 1] : -1
    const lastBackRowCell = (viewCell <= 1 || cellCounter === 1) && (!remaining || nextCell >= 2)
    if (group && !creaturesDone) {
      const creatureSet = CREATURE_ZONE_SET[viewSquare]
      if (creatureSet < 0) creaturesDone = true
      else creaturesDone = drawCreatures(painter, things, group, direction, viewSquare, depth, creatureSet, viewCell, cell, remaining > 0, doorPass, lastBackRowCell)
    }
    // Draw projectiles.
    const projectileSet = OBJECT_ZONE_SET[viewSquare]
    if (projectileSet < 0 || (depth === 3 && viewCell <= 1) || (depth === 0 && viewCell >= 2)) continue
    for (const p of things.projectiles) {
      if (p.cell !== cell) continue
      const zone = ZONE_PROJECTILE + projectileSet * 4 + viewCell
      const aspect = projectileAspect(p)
      if ('object' in aspect) {
        drawObject(aspect.object, viewCell, false, zone, 0)
        continue
      }
      drawProjectile(painter, p, PROJECTILE_ASPECTS[aspect.projectile], things, direction, lane, depth, viewCell, zone)
    }
  }
  if (alcove) drawRebirthExplosions(painter, things, direction, zoneSet)
  else drawExplosions(painter, things, direction, viewSquare, depth, doorPass)
}

/**
 * F0115's explosion loop for the rebirth explosions, which only show in a
 * visible alcove's cell: step 1 as a Lightning Bolt's image, step 2 as a
 * fire explosion.
 */
function drawRebirthExplosions(painter: ThingPainter, things: SquareThings, direction: Direction, alcoveSet: number): void {
  if (alcoveSet < 0) return
  const alcoveCell = (direction + 2) & 3
  for (const e of things.explosions) {
    if (e.cell !== alcoveCell) continue
    // M004_RANDOM(4) in the original; stable per explosion here so it doesn't flicker every frame.
    const flip = ((e.x * 7 + e.y * 13 + e.cell * 5) >>> 0) & 3
    if (e.type === ExplosionType.RebirthStep1) {
      const graphic = FIRST_PROJECTILE_GRAPHIC + PROJECTILE_ASPECTS[LIGHTNING_BOLT_PROJECTILE_ASPECT].first + 1
      painter.blit(painter.scaled(graphic, flip, REBIRTH_STEP1_SCALES[alcoveSet], null), ZONE_REBIRTH_STEP1 + alcoveSet, COLOR_FLESH, 0, 0)
    } else if (e.type === ExplosionType.RebirthStep2) {
      const bounded = Math.min(32, Math.max(4, REBIRTH_STEP2_SCALES[alcoveSet] & -2))
      painter.blit(painter.scaled(FIRST_EXPLOSION_GRAPHIC + ExplosionAspect.Fire, flip, bounded, null), ZONE_REBIRTH_STEP2 + alcoveSet, COLOR_FLESH, 0, 0)
    }
  }
}

/** F0115's creature part for one view cell. Returns whether no more creatures are to be drawn on this square. */
function drawCreatures(
  painter: ThingPainter, things: SquareThings, group: Group, direction: Direction, viewSquare: number, depth: number, creatureSet: number,
  processedViewCell: number, cell: number, cellsRemaining: boolean, doorPass: number, lastBackRowCell: boolean,
): boolean {
  const info = creatureInfo(group.type)
  const aspect = CREATURE_ASPECTS[info.aspectIndex]
  const size = creatureSize(info)
  let index: number
  let creatureIndex: number
  const ordinal = things.creatureOrdinalInCell(group, cell)
  if (ordinal) {
    index = creatureIndex = ordinal - 1
  } else if (size === CreatureSize.Half) {
    index = 0
    creatureIndex = -1
  } else {
    return false
  }
  const directionDelta = (direction - group.creatures[index].direction) & 3
  let viewCell = processedViewCell
  let pair = false
  let done = false
  if (group.centered) {
    // Wait until the last cell (and the second door pass) so it stands over every object on the square.
    if (cellsRemaining || doorPass === 1) return false
    done = true
    viewCell = size === CreatureSize.Half && directionDelta & 1 ? 3 : 4 // C03_VIEW_CELL_CENTER_COLUMN / C04_VIEW_CELL_FRONT_ROW
  } else if (size === CreatureSize.Half && (lastBackRowCell || !cellsRemaining || creatureIndex < 0)) {
    if (lastBackRowCell && doorPass !== 2) {
      // Side view of a half-square creature on the back row (pass 1 for a door square).
      if (creatureIndex >= 0 && directionDelta & 1) viewCell = 2 // C02_VIEW_CELL_BACK_ROW
      else return false
    } else if (doorPass !== 1 && !cellsRemaining) {
      if (directionDelta & 1) {
        if (creatureIndex >= 0) viewCell = 4 // C04_VIEW_CELL_FRONT_ROW
        else return false
      } else {
        // Front view of a pair: each in its own column.
        done = true
        if (creatureIndex < 0) creatureIndex = 0
        pair = group.creatures.length > 1
        const c = group.creatures[index].cell
        viewCell = c === direction || c === ((direction + 3) & 3) ? 0 : 1 // C00 left / C01 right column
      }
    } else {
      return false
    }
  } else if (size !== CreatureSize.Quarter) {
    return false
  }
  // Taken as is from F0115: with the D0L / D0R cell orders this never lets a quarter-square creature through.
  if (size === CreatureSize.Quarter && ((viewSquare === ViewSquareIndex.D0L && viewCell !== 2) || (viewSquare === ViewSquareIndex.D0R && viewCell !== 3))) return done

  // The bitmap choice uses the direction of the creature found in the cell, also for the second of a pair.
  const delta = directionDelta
  const draw = (creature: number, viewCell: number) => {
    const c = group.creatures[creature]
    const graphicInfo = info.graphicInfo
    let native = FIRST_CREATURE_GRAPHIC + aspect.firstNativeBitmapRelativeIndex
    const useSide = (graphicInfo & CREATURE_SIDE) !== 0 && (delta & 1) === 1
    let useBack = false
    let useAttack = false
    let useFlippedFront = false
    if (useSide) {
      native++
    } else {
      useBack = (graphicInfo & CREATURE_BACK) !== 0 && delta === 0
      useAttack = !useBack && c.aspect.attacking && (graphicInfo & CREATURE_ATTACK) !== 0
      if (useAttack) {
        native += 1 + Number((graphicInfo & CREATURE_SIDE) !== 0) + Number((graphicInfo & CREATURE_BACK) !== 0)
      } else if (useBack) {
        native += graphicInfo & CREATURE_SIDE ? 2 : 1
      } else {
        useFlippedFront = (graphicInfo & CREATURE_FLIP_NON_ATTACK) !== 0 && c.aspect.flip
      }
    }
    const specialD2Front = depth === 2 && (graphicInfo & CREATURE_SPECIAL_D2_FRONT) !== 0 && !useSide && !useBack && !useAttack
    const flip =
      (useSide && delta === 1) ||
      (useAttack && c.aspect.flip) ||
      (specialD2Front && (graphicInfo & CREATURE_SPECIAL_D2_FRONT_IS_FLIPPED_FRONT) !== 0) ||
      useFlippedFront
        ? FLIP_HORIZONTAL
        : NO_FLIP
    let shiftSet: number
    let transparent: number
    let bitmap: Bitmap
    if (depth <= 1) {
      shiftSet = 0
      transparent = aspect.transparentColor
      bitmap = painter.scaled(native, flip, NATIVE_SCALE, null)
    } else {
      const palette = painter.creaturePalette(depth)
      shiftSet = depth === 2 ? 1 : 2
      transparent = palette[aspect.transparentColor]
      bitmap = painter.scaled(native, flip, depth === 2 ? SCALE_D2 : SCALE_D3, palette)
    }
    const zone = (ZONE_CREATURE | ZONE_SHIFT) + aspect.coordinateSet * 65 + creatureSet * 5 + viewCell
    painter.blit(bitmap, zone, transparent, SHIFT_SETS[shiftSet][c.aspect.horizontalOffset], SHIFT_SETS[shiftSet][c.aspect.verticalOffset])
  }
  draw(creatureIndex < 0 ? 0 : creatureIndex, viewCell)
  if (pair) {
    const other = creatureIndex ? 0 : 1
    draw(other, viewCell === 1 ? 0 : 1)
  }
  return done
}

/** F0115's projectile part for a projectile with its own projectile aspect (spells, arrows...). */
function drawProjectile(
  painter: ThingPainter, p: Projectile, aspect: { first: number; graphicInfo: number }, things: SquareThings, direction: Direction,
  lane: number, depth: number, viewCell: number, zone: number,
): void {
  let native = FIRST_PROJECTILE_GRAPHIC + aspect.first
  const type = aspect.graphicInfo & PROJECTILE_ASPECT_TYPE
  const fixedScale = (aspect.graphicInfo & PROJECTILE_SCALE_WITH_KINETIC_ENERGY) === 0
  let scale: number
  let scaleIndex = 0
  if ((fixedScale || p.kineticEnergy === 255) && depth === 0) {
    scale = NATIVE_SCALE
  } else {
    scaleIndex = (depth << 1) - (viewCell >> 1)
    scale = PROJECTILE_SCALES[scaleIndex]
    if (!fixedScale) scale = Math.max(2, (scale * Math.max(96, p.kineticEnergy + 1)) >> 8)
  }
  let flip = NO_FLIP
  const hasBackAndRotation = type === AspectType.BackAndRotation
  const flipVertical = hasBackAndRotation && ((things.x + things.y) & 1) === 1
  let delta = 0
  if (type !== AspectType.NoBackNoRotation) {
    const westEast = (d: number) => (d & 1) === 1
    if (westEast(p.direction) !== westEast(direction)) {
      // Seen from the side.
      delta = type === AspectType.NoBackRotation ? 1 : 2
      if (hasBackAndRotation) {
        if (!viewCell || viewCell === 3) flip |= FLIP_HORIZONTAL
        if (flipVertical) flip |= FLIP_VERTICAL
        else flip ^= FLIP_HORIZONTAL
      } else if (((direction + 1) & 3) === p.direction) {
        flip |= FLIP_HORIZONTAL
      }
    } else {
      delta = type >= AspectType.NoBackRotation || (type === AspectType.BackNoRotation && p.direction !== direction) || (hasBackAndRotation && flipVertical) ? 0 : 1
      if (hasBackAndRotation && viewCell < 2) flip |= FLIP_VERTICAL
      const onRight = lane >= 1 || (lane === 0 && (viewCell === 1 || viewCell === 2))
      if (aspect.graphicInfo & PROJECTILE_SIDE && !onRight) flip |= FLIP_HORIZONTAL
    }
  }
  native += delta
  const palette = scale === NATIVE_SCALE ? null : PROJECTILE_PALETTES[scaleIndex >> 1]
  painter.blit(painter.scaled(native, flip, scale, palette), zone, COLOR_FLESH, 0, 0)
}

/** F0115's explosion part (all explosions on the square, after everything else) and F0114. */
function drawExplosions(painter: ThingPainter, things: SquareThings, direction: Direction, viewSquare: number, depth: number, doorPass: number): void {
  const set = EXPLOSION_ZONE_SET[viewSquare]
  let fluxcage = false
  for (const e of things.explosions) {
    if ((e.type as number) === EXPLOSION_FLUXCAGE) {
      // Drawn as a field after everything else on the square.
      if (depth < 4) fluxcage = true
      continue
    }
    // Rebirth explosions are on wall squares, drawn with the alcove's objects.
    if (set < 0 || e.type >= ExplosionType.RebirthStep1) continue
    let aspectIndex: number
    switch (e.type) {
      case ExplosionType.Fireball:
      case ExplosionType.LightningBolt:
        aspectIndex = ExplosionAspect.Fire
        break
      case ExplosionType.PoisonBolt:
      case ExplosionType.PoisonCloud:
        aspectIndex = ExplosionAspect.Poison
        break
      case ExplosionType.Smoke:
        aspectIndex = ExplosionAspect.Smoke
        break
      default:
        aspectIndex = ExplosionAspect.Spell
    }
    if (viewSquare === ViewSquareIndex.D0C) {
      // On the party's square: one of 3 pattern sizes by attack, blitted at random over the view. Smoke uses the poison pattern recoloured.
      let pattern = (aspectIndex === ExplosionAspect.Smoke ? aspectIndex - 1 : aspectIndex) * 3
      const size = e.attack >> 5
      if (size) pattern += size > 3 ? 2 : 1
      painter.drawExplosionPattern(FIRST_EXPLOSION_PATTERN_GRAPHIC + pattern, aspectIndex === ExplosionAspect.Smoke ? PALETTE_SMOKE : null)
      continue
    }
    // M004_RANDOM(4) in the original; stable per explosion here so it doesn't flicker every frame.
    const flip = ((e.x * 7 + e.y * 13 + e.cell * 5 + e.attack) >>> 0) & 3
    let zone: number
    if (e.cell === CENTERED_CELL) {
      zone = ZONE_EXPLOSION_CENTERED + set
    } else {
      const left = e.cell === direction || e.cell === ((direction + 3) & 3)
      zone = ZONE_EXPLOSION + set * 2 + (left ? 0 : 1)
    }
    const scale = (Math.max(48, e.attack + 1) * EXPLOSION_BASE_SCALES[depth]) >> 8
    // F0114: an even scale from 4 to 32.
    const bounded = Math.min(32, Math.max(4, scale & -2))
    const graphic = FIRST_EXPLOSION_GRAPHIC + Math.min(aspectIndex, ExplosionAspect.Poison)
    painter.blit(painter.scaled(graphic, flip, bounded, aspectIndex === ExplosionAspect.Smoke ? PALETTE_SMOKE : null), zone, COLOR_FLESH, 0, 0)
  }
  // G0077_B_DoNotDrawFluxcagesDuringEndgame is not modelled; the end game has no view.
  if (fluxcage && doorPass !== 1) painter.drawFluxcage(viewSquare)
}

/** G2210: a single grabbable object's box is made at least 14 x 11, centred on it. */
function minimumGrabBox(box: Box): Box {
  let { x1, x2, y1, y2 } = box
  const height = y2 - y1 + 1
  if (height < 15) {
    const newHeight = Math.max(11, height)
    y1 += (height >> 1) - 7
    y2 = y1 + newHeight - 1
  }
  const width = x2 - x1 + 1
  if (width < 14) {
    x1 += (width >> 1) - 7
    x2 = x1 + 13
  }
  return { x1, x2, y1, y2 }
}

/** G2210 for further objects in the pile: the box grows to include them. */
function unionBox(a: Box, b: Box): Box {
  return { x1: Math.min(a.x1, b.x1), x2: Math.max(a.x2, b.x2), y1: Math.min(a.y1, b.y1), y2: Math.max(a.y2, b.y2) }
}

export type { Item }
