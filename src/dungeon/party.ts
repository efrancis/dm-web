import type { Item } from '../items/items.ts'
import type { Champion } from '../party/champion.ts'
import type { Scent } from '../party/scents.ts'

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

/** G0233_ai_Graphic559_DirectionToStepEastCount */
const STEP_EAST = [0, 1, 0, -1] as const
/** G0234_ai_Graphic559_DirectionToStepNorthCount (negative = north, as Y grows south) */
const STEP_NORTH = [-1, 0, 1, 0] as const

/** CM1_CHAMPION_NONE: no leader / no inventory open. */
export const NO_CHAMPION = -1

export interface Party {
  /** G0309_i_PartyMapIndex: the map the party is on. */
  mapIndex: number
  x: number
  y: number
  direction: Direction
  /** G0407_s_Party.Champions, in status-box order (at most 4). */
  champions: Champion[]
  /** G0411_i_LeaderIndex, or NO_CHAMPION. */
  leaderIndex: number
  /**
   * G4055_s_LeaderHandObject: the object "held by the mouse pointer". It is
   * carried by the leader (its weight counts in the leader's load).
   */
  leaderHandObject: Item | null
  /** Champion whose inventory is open (G0423_i_InventoryChampionOrdinal - 1), or NO_CHAMPION. */
  inventoryIndex: number
  /**
   * G0299_ui_CandidateChampionOrdinal - 1: the champion just taken from a
   * mirror, still on trial (always the last one), or NO_CHAMPION.
   */
  candidateIndex: number
  /** G0514_i_MagicCasterChampionIndex: whose runes the spell area shows, or NO_CHAMPION. */
  magicCasterIndex: number
  /** G0407_s_Party.MagicalLightAmount: light added by spells, decaying over time. */
  magicalLightAmount: number
  /** G0407_s_Party.ShieldDefense / SpellShieldDefense / FireShieldDefense: the party's shields (magic/partySpells.ts). */
  shieldDefense: number
  spellShieldDefense: number
  fireShieldDefense: number
  /** G0407_s_Party.Event71Count_Invisibility: pending C71 events; the party is invisible while not 0. */
  invisibilityCount: number
  /** G0407_s_Party.Scents / ScentStrengths: the last 24 squares stepped on, oldest first (party/scents.ts). */
  scents: Scent[]
  scentStrengths: number[]
  /** G0407_s_Party.FirstScentIndex / LastScentIndex: the scents Magic Footprints shows. */
  firstScentIndex: number
  lastScentIndex: number
  /** G0407_s_Party.Event79Count_Footprints: pending C79 events; new scents get footprints while not 0. */
  footprintsCount: number
  /** G0302_B_GameWon: Lord Chaos was fused (F0446); he no longer acts and fluxcages stay. */
  gameWon: boolean
  /** G0407_s_Party.FreezeLifeTicks: while not 0 (counted down every tick, at most 200), creatures but Lord Chaos are frozen (F0209). */
  freezeLifeTicks: number
  /** G0407_s_Party.Event73Count_ThievesEye: pending C73 events; the party sees through the wall or door ahead while not 0. */
  thievesEyeCount: number
  /** G0310_i_DisabledMovementTicks: ticks until the party may step again (turning is always allowed). */
  disabledMovementTicks: number
  /**
   * G0311_i_ProjectileDisabledMovementTicks: after a throw or a projectile
   * spell, ticks during which the party may not step in G0312's direction,
   * so it doesn't run into the projectile.
   */
  projectileDisabledMovementTicks: number
  /** G0312_i_LastProjectileDisabledMovementDirection. */
  lastProjectileDisabledMovementDirection: Direction
  /** G0362_l_LastPartyMovementTime: game time of the last step, for stamina recovery (F0331). */
  lastMovementTime: number
  /** G0361_l_LastCreatureAttackTime: champions turn back to the party's direction 60 ticks after it. */
  lastCreatureAttackTime: number
}

export function normalizeDirection(dir: number): Direction {
  return (dir & 3) as Direction
}

/**
 * Port of F0150_DUNGEON_UpdateMapCoordinatesAfterRelativeMovement: step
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

/** Whether champion `index` is the candidate on trial (G0299_ui_CandidateChampionOrdinal). */
export const isCandidate = (party: Party, index: number) => index !== NO_CHAMPION && index === party.candidateIndex
