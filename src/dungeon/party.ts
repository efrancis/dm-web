import type { Item } from '../items/items.ts'
import type { Champion } from '../party/champion.ts'

/**
 * Party state and DM's relative-movement maths.
 *
 * Directions follow DM: 0 = North, 1 = East, 2 = South, 3 = West, so
 * `(dir + 1) & 3` turns right. Map Y grows southward.
 */
export const Direction = {
  North: 0,
  East: 1,
  South: 2,
  West: 3,
} as const
export type Direction = (typeof Direction)[keyof typeof Direction]

export const DIRECTION_NAMES = ['North', 'East', 'South', 'West'] as const

/** G233_ai_Graphic559_DirectionToStepEastCount */
const STEP_EAST = [0, 1, 0, -1] as const
/** G234_ai_Graphic559_DirectionToStepNorthCount (negative = north, as Y grows south) */
const STEP_NORTH = [-1, 0, 1, 0] as const

/** CM1_CHAMPION_NONE: no leader / no inventory open. */
export const NO_CHAMPION = -1

export interface Party {
  /** G309_i_PartyMapIndex: the map the party is on. */
  mapIndex: number
  x: number
  y: number
  direction: Direction
  /** G407_s_Party.Champions, in status-box order (at most 4). */
  champions: Champion[]
  /** G411_i_LeaderIndex, or NO_CHAMPION. */
  leaderIndex: number
  /**
   * G414_T_LeaderHandObject: the object "held by the mouse pointer". It is
   * carried by the leader (its weight counts in the leader's load).
   */
  leaderHandObject: Item | null
  /** Champion whose inventory is open (G423_i_InventoryChampionOrdinal - 1), or NO_CHAMPION. */
  inventoryIndex: number
  /** G514_i_MagicCasterChampionIndex: whose runes the spell area shows, or NO_CHAMPION. */
  magicCasterIndex: number
  /** G407_s_Party.MagicalLightAmount: light added by spells, decaying over time. */
  magicalLightAmount: number
  /** G310_i_DisabledMovementTicks: ticks until the party may step again (turning is always allowed). */
  disabledMovementTicks: number
  /**
   * G311_i_ProjectileDisabledMovementTicks: after a throw or a projectile
   * spell, ticks during which the party may not step in G312's direction,
   * so it doesn't run into the projectile.
   */
  projectileDisabledMovementTicks: number
  /** G312_i_LastProjectileDisabledMovementDirection. */
  lastProjectileDisabledMovementDirection: Direction
  /** G362_l_LastPartyMovementTime: game time of the last step, for stamina recovery (F331). */
  lastMovementTime: number
  /** G361_l_LastCreatureAttackTime: champions turn back to the party's direction 60 ticks after it. */
  lastCreatureAttackTime: number
}

export function normalizeDirection(dir: number): Direction {
  return (dir & 3) as Direction
}

/**
 * Port of F150_wzzz_DUNGEON_UpdateMapCoordinatesAfterRelativeMovement: step
 * `forward` squares along `dir`, then turn right and step `right` squares.
 * Negative counts move backward / left.
 */
export function relativeSquare(
  dir: Direction,
  forward: number,
  right: number,
  x: number,
  y: number,
): { x: number; y: number } {
  x += STEP_EAST[dir] * forward
  y += STEP_NORTH[dir] * forward
  const rightDir = normalizeDirection(dir + 1)
  x += STEP_EAST[rightDir] * right
  y += STEP_NORTH[rightDir] * right
  return { x, y }
}
