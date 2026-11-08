/**
 * Doors. DM stores a door's state in its square as 0 (open) .. 4 (closed),
 * with 5 for destroyed (M036_DOOR_STATE). Here `closed` runs from 0 (open)
 * to 1 (closed) in DM's quarter steps, one step per game tick.
 */

/** Axis along which the party walks through the door. */
export type DoorAxis = 'northSouth' | 'westEast'

/** DOOR.Vertical: slides up into the ceiling, or splits into two halves. */
export type DoorMechanism = 'vertical' | 'split'

export type DoorStatus = 'open' | 'closed' | 'opening' | 'closing'

export interface Door {
  readonly axis: DoorAxis
  readonly mechanism: DoorMechanism
  /** The map's DoorSet0 or DoorSet1: the door set (and DOOR_INFO entry) of the door's type. */
  readonly doorSet: number
  /** DOOR_INFO MASK0x0001_CREATURES_CAN_SEE_THROUGH (portcullises and Ra doors). */
  readonly seeThrough: boolean
  /** DOOR.OrnamentOrdinal as a global door ornament index (3.6 graphic 441 + i), drawn on the door; null for none. */
  readonly ornament: number | null
  /** DOOR_INFO MASK0x0004_ANIMATED: F0111 mirrors the bitmap at random each time it is drawn. */
  readonly animated: boolean
  /** Bashed or blasted (state C5): open for good, and drawn closed with a hole in it (door mask C15). */
  destroyed: boolean
  /** DOOR.MeleeDestructible / MagicDestructible: what can break it when closed (F0232). */
  readonly meleeDestructible: boolean
  readonly magicDestructible: boolean
  /** DOOR.Button: a push button beside the frame toggles the door. */
  readonly button: boolean
  /** 0 = open, 1 = closed. DM's C1..C3 states are 0.25, 0.5 and 0.75. */
  closed: number
  /** Where the door is heading: 0 opens it, 1 closes it. */
  target: 0 | 1
  /**
   * Ticks the door waits before moving again: after it hit the party or a
   * creature, F0241 tries again 2 ticks later instead of 1. Absent = 0.
   */
  waitTicks?: number
}

/** Door states between open and closed (M036_DOOR_STATE C0..C4). */
const STATES = 4

export function doorStatus(door: Door): DoorStatus {
  if (door.closed === door.target) return door.target ? 'closed' : 'open'
  return door.target ? 'closing' : 'opening'
}

/** F0244's SET (open) and CLEAR (close): the door starts moving that way (F0241 animates it). */
export function setDoor(door: Door, open: boolean): void {
  door.target = open ? 0 : 1
}

/**
 * F0366: the party can walk through a door that is open or at most a quarter
 * closed (C0/C1, and destroyed doors).
 */
export function isDoorPassable(door: Door): boolean {
  return door.closed <= 1 / STATES
}

/**
 * The ordinary step of F0241_TIMELINE_ProcessEvent1_DoorAnimation: the door
 * moves one state toward its target, one step per tick, so a full open or
 * close takes 4 ticks. Returns whether it moved (it rattles,
 * C02_SOUND_DOOR_RATTLE). What a closing door does to the party or
 * creatures under it is stepDoors' (mockMap.ts).
 */
export function stepDoor(door: Door): boolean {
  if (door.closed === door.target) return false
  const step = 1 / STATES
  door.closed = door.target ? Math.min(1, door.closed + step) : Math.max(0, door.closed - step)
  return true
}

/** A door state (0-4) as `closed`. */
export const doorClosedForState = (state: number) => state / STATES

/** DM's discrete door state (0-4) for a continuous `closed` value. */
export function dmDoorState(closed: number): number {
  return Math.round(closed * STATES)
}

/**
 * F0172_DUNGEON_SetSquareAspect: a door is seen face-on (C17_ELEMENT_DOOR_FRONT)
 * when the party faces along its axis, otherwise side-on (C16_ELEMENT_DOOR_SIDE).
 * `direction` is 0 N, 1 E, 2 S, 3 W.
 */
export function isDoorFacing(door: Door, direction: number): boolean {
  return (door.axis === 'northSouth') === (direction % 2 === 0)
}
