/**
 * Doors. DM stores a door's state in its square as 0 (open) .. 4 (closed),
 * with 5 for destroyed (M36_DOOR_STATE). Here `closed` runs from 0 (open)
 * to 1 (closed) in DM's quarter steps, one step per game tick; the renderer
 * can interpolate between `previousClosed` and `closed` for smooth motion.
 */

/** Axis along which the party walks through the door. */
export type DoorAxis = 'northSouth' | 'westEast'

/** DOOR.Vertical: slides up into the ceiling, or splits into two halves. */
export type DoorMechanism = 'vertical' | 'split'

/** Appearance in the primitive renderer (DM's door sets use bitmaps). */
export type DoorStyle = 'wood' | 'portcullis'

export type DoorStatus = 'open' | 'closed' | 'opening' | 'closing'

export interface Door {
  readonly axis: DoorAxis
  readonly mechanism: DoorMechanism
  readonly style: DoorStyle
  /** First of its door set's three bitmaps, for D3, D2 and D1: C108 + 3 * the map's DoorSet0 or DoorSet1. */
  readonly graphic: number
  /** DOOR.OrnamentOrdinal as a global door ornament index (graphic 303 + i), drawn on the door; null for none. */
  readonly ornament: number | null
  /** DOOR_INFO MASK0x0004_ANIMATED: F111 mirrors the bitmap at random each time it is drawn. */
  readonly animated: boolean
  /** Bashed or blasted (state C5): passable, and drawn closed with a hole in it (door mask C15). */
  readonly destroyed: boolean
  /** DOOR.Button: a push button beside the frame toggles the door. */
  readonly button: boolean
  /** 0 = open, 1 = closed. DM's C1..C3 states are 0.25, 0.5 and 0.75. */
  closed: number
  /** `closed` before the last tick's step, for interpolating between ticks. */
  previousClosed: number
  /** Where the door is heading: 0 opens it, 1 closes it. */
  target: 0 | 1
}

/** Door states between open and closed (M36_DOOR_STATE C0..C4). */
const STATES = 4

export function doorStatus(door: Door): DoorStatus {
  if (door.closed === door.target) return door.target ? 'closed' : 'open'
  return door.target ? 'closing' : 'opening'
}

/** F244's SET (open) and CLEAR (close): the door starts moving that way (F241 animates it). */
export function setDoor(door: Door, open: boolean): void {
  door.target = open ? 0 : 1
}

/**
 * F366: the party can walk through a door that is open or at most a quarter
 * closed (C0/C1, and destroyed doors).
 */
export function isDoorPassable(door: Door): boolean {
  return door.closed <= 1 / STATES
}

/**
 * One game tick of a door's animation: F241_TIMELINE_ProcessEvent1_
 * DoorAnimation moves a door one state and reschedules itself one tick
 * later until it is fully open or closed, so a full open or close takes 4
 * ticks. A door closing on the party bounces back open (DM also damages
 * the champions, not modelled yet).
 */
export function stepDoor(door: Door, partyInDoorway: boolean): void {
  door.previousClosed = door.closed
  if (door.closed === door.target) return
  if (door.target === 1 && partyInDoorway) {
    door.target = 0
  }
  const step = 1 / STATES
  door.closed = door.target ? Math.min(1, door.closed + step) : Math.max(0, door.closed - step)
}

/** DM's discrete door state (0-4) for a continuous `closed` value. */
export function dmDoorState(closed: number): number {
  return Math.round(closed * STATES)
}

/**
 * F172_DUNGEON_SetSquareAspect: a door is seen face-on (C17_ELEMENT_DOOR_FRONT)
 * when the party faces along its axis, otherwise side-on (C16_ELEMENT_DOOR_SIDE).
 * `direction` is 0 N, 1 E, 2 S, 3 W.
 */
export function isDoorFacing(door: Door, direction: number): boolean {
  return (door.axis === 'northSouth') === (direction % 2 === 0)
}
