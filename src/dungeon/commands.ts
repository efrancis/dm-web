import { getMaximumLoad, getMovementTicks } from '../party/championStats.ts'
import { decrementStamina } from '../party/championTime.ts'
import { type DungeonMap, isPassable } from './mockMap.ts'
import type { Mover } from './move.ts'
import { type Party, normalizeDirection, relativeSquare } from './party.ts'

/** Creature groups, as movement sees them. */
export interface MovementObstacles {
  groupAt(x: number, y: number): unknown
  /** F209 reaction C31: the group turns to attack the party that bumped into it. */
  partyBumpedInto(x: number, y: number): void
}

/**
 * Party movement commands, numbered as DEFS.H C001_COMMAND_TURN_LEFT ..
 * C006_COMMAND_MOVE_LEFT. Keyboard and mouse input both resolve to these,
 * as in DM, so the two are guaranteed to behave identically.
 */
export const Command = {
  TurnLeft: 1,
  TurnRight: 2,
  MoveForward: 3,
  MoveRight: 4,
  MoveBackward: 5,
  MoveLeft: 6,
} as const
export type Command = (typeof Command)[keyof typeof Command]

/**
 * G465_ai_Graphic561_MovementArrowToStepForwardCount and ...StepRightCount,
 * indexed by command - C003_COMMAND_MOVE_FORWARD.
 */
const STEP_FORWARD = [1, 0, -1, 0] as const
const STEP_RIGHT = [0, 1, 0, -1] as const

export const isStepCommand = (command: Command) => command >= Command.MoveForward

/**
 * F380's check: a step waits in the queue while the party recovers from
 * its last step, or, just after a throw or a projectile spell, if it
 * would go the way the projectile flies.
 */
export function isStepDisabled(party: Party, command: Command): boolean {
  if (!isStepCommand(command)) return false
  if (party.disabledMovementTicks > 0) return true
  return (
    party.projectileDisabledMovementTicks > 0 &&
    party.lastProjectileDisabledMovementDirection === normalizeDirection(party.direction + command - Command.MoveForward)
  )
}

/** What a command did: steps can be blocked; turns always succeed. */
export type CommandResult = 'turned' | 'moved' | 'blocked'

/**
 * Port of F365 (turn) / F366 (move) in COMMAND.C, minus sounds. Every step
 * attempt, even into a wall, costs each champion stamina depending on their
 * load. A step goes through the mover (F267), so the party may fall through
 * a pit or be teleported, and floor sensors notice. A successful step stops
 * the party from stepping again for as many ticks as its slowest living
 * champion needs (G310_i_DisabledMovementTicks); the caller keeps step
 * commands queued until then. Walking into a creature is blocked and makes
 * it attack. Not modelled: champions hurting themselves walking into walls.
 */
export function executeCommand(map: DungeonMap, party: Party, command: Command, mover: Mover, obstacles?: MovementObstacles): CommandResult {
  if (!isStepCommand(command)) {
    mover.turnParty(command === Command.TurnRight ? 1 : -1)
    return 'turned'
  }
  for (const champion of party.champions) {
    decrementStamina(champion, Math.trunc((champion.load * 3) / getMaximumLoad(champion)) + 1)
  }
  const arrow = command - Command.MoveForward
  const dest = relativeSquare(party.direction, STEP_FORWARD[arrow], STEP_RIGHT[arrow], party.x, party.y)
  // With no champions F366 doesn't check for groups: the party walks onto one and F267 deletes it.
  if (party.champions.length && obstacles?.groupAt(dest.x, dest.y)) {
    obstacles.partyBumpedInto(dest.x, dest.y)
    return 'blocked'
  }
  if (!isPassable(map, dest.x, dest.y)) return 'blocked'
  mover.moveParty(dest.x, dest.y)
  party.disabledMovementTicks = Math.max(1, ...party.champions.filter((c) => c.currentHealth).map(getMovementTicks))
  party.projectileDisabledMovementTicks = 0
  return 'moved'
}
