import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { getMaximumLoad, getMovementTicks } from '../party/championStats.ts'
import { AttackType, addPendingDamage, decrementStamina } from '../party/championTime.ts'
import { type DungeonMap, Element, getSquareType, isPassable } from './mockMap.ts'
import type { Mover } from './move.ts'
import { type Party, normalizeDirection, relativeSquare } from './party.ts'

/** Creature groups, as movement sees them. */
export interface MovementObstacles {
  groupAt(x: number, y: number): unknown
  /** F0209 reaction C31: the group turns to attack the party that bumped into it. */
  partyBumpedInto(x: number, y: number): void
  /** F0286_CHAMPION_GetTargetChampionIndex. */
  targetChampionIndex(x: number, y: number, cell: number): number
}

/** MASK0x0008_WOUND_TORSO | MASK0x0010_WOUND_LEGS: where walking into a wall hurts. */
const WALL_BUMP_WOUNDS = 0x0008 | 0x0010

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
 * G0465_ai_Graphic561_MovementArrowToStepForwardCount and ...StepRightCount,
 * indexed by command - C003_COMMAND_MOVE_FORWARD.
 */
const STEP_FORWARD = [1, 0, -1, 0] as const
const STEP_RIGHT = [0, 1, 0, -1] as const

export const isStepCommand = (command: Command) => command >= Command.MoveForward

/**
 * F0380's check: a step waits in the queue while the party recovers from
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
 * Port of F0365 (turn) / F0366 (move) in CLIKMENU.C. Every step
 * attempt, even into a wall, costs each champion stamina depending on their
 * load. A step goes through the mover (F0267), so the party may fall through
 * a pit or be teleported, and floor sensors notice. A successful step stops
 * the party from stepping again for as many ticks as its slowest living
 * champion needs (G0310_i_DisabledMovementTicks); the caller keeps step
 * commands queued until then. Walking into a creature is blocked and makes
 * it attack; walking into a wall or closed door hurts the champions on
 * that side a little, with a thud. Turning or stepping back on stairs, or stepping onto
 * them, takes the stairs (F0364).
 */
export function executeCommand(map: DungeonMap, party: Party, command: Command, mover: Mover, obstacles?: MovementObstacles): CommandResult {
  const onStairs = getSquareType(map, party.x, party.y) === Element.Stairs
  if (!isStepCommand(command)) {
    // F0365: turning on stairs takes them.
    if (onStairs) mover.takeStairs()
    else mover.turnParty(command === Command.TurnRight ? 1 : -1)
    return 'turned'
  }
  // Dead champions don't lose stamina when the party moves (CHANGE8_10).
  for (const champion of party.champions) {
    if (champion.currentHealth) decrementStamina(champion, Math.trunc((champion.load * 3) / getMaximumLoad(champion)) + 1)
  }
  const arrow = command - Command.MoveForward
  // F0366: stepping back on stairs takes them; so does stepping onto stairs (without a movement delay).
  if (onStairs && command === Command.MoveBackward) {
    mover.takeStairs()
    return 'moved'
  }
  const dest = relativeSquare(party.direction, STEP_FORWARD[arrow], STEP_RIGHT[arrow], party.x, party.y)
  if (getSquareType(map, dest.x, dest.y) === Element.Stairs) {
    const from = { x: party.x, y: party.y }
    party.x = dest.x
    party.y = dest.y
    mover.takeStairs(from)
    return 'moved'
  }
  // With no champions F0366 doesn't check for groups: the party walks onto one and F0267 deletes it.
  if (party.champions.length && obstacles?.groupAt(dest.x, dest.y)) {
    obstacles.partyBumpedInto(dest.x, dest.y)
    return 'blocked'
  }
  if (!isPassable(map, dest.x, dest.y)) {
    // The champions on the side facing the wall (or closed door) hurt themselves (F0321, C2_ATTACK_SELF).
    if (party.champions.length && obstacles) {
      const cell = normalizeDirection(arrow + party.direction + 2)
      const first = obstacles.targetChampionIndex(dest.x, dest.y, cell)
      let damage = first >= 0 ? addPendingDamage(party.champions[first], 1, WALL_BUMP_WOUNDS, AttackType.Self) : 0
      const second = obstacles.targetChampionIndex(dest.x, dest.y, normalizeDirection(cell + 1))
      if (second >= 0 && second !== first) damage += addPendingDamage(party.champions[second], 1, WALL_BUMP_WOUNDS, AttackType.Self)
      if (damage) requestPlaySound(Sound.PartyDamaged, map.index, dest.x, dest.y, SoundMode.PlayImmediately)
    }
    return 'blocked'
  }
  mover.moveParty(dest.x, dest.y)
  party.disabledMovementTicks = Math.max(1, ...party.champions.filter((c) => c.currentHealth).map(getMovementTicks))
  party.projectileDisabledMovementTicks = 0
  return 'moved'
}
