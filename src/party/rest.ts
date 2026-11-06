import { MAXIMUM_VERTICAL_BLANKS_PER_TICK, type TickEngine } from '../core/tickEngine.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'

/**
 * Resting (C145_COMMAND_REST, F0314_CHAMPION_WakeUp). While the party
 * rests the view is black with WAKE UP in it, the menus are disabled and
 * time runs as fast as it can (a tick every vertical blank). Champions
 * regenerate faster (F0331), but every skill counts as level 1 (F0303) and
 * dexterity and wound defense are halved (F0311, F0313). Creatures moving
 * around make no sound (F0514).
 *
 * The party wakes up when the player clicks the view, right-clicks
 * anywhere or presses Return, when a creature attacks a champion (F0230)
 * or when a champion is hurt by anything but a Normal attack (F0321): a
 * fall, fire, a spell... Hunger and thirst don't wake the party: they drain
 * stamina, and the health this then costs is a Normal attack (F0325).
 */

/** G0300_B_PartyIsResting. */
let resting = false
let engine: TickEngine | null = null

export const isPartyResting = () => resting

/** Give the rest code the game clock (whose tick length resting changes). */
export function initRest(tickEngine: TickEngine): void {
  engine = tickEngine
}

/**
 * Port of F0380's C145_COMMAND_REST (with CHANGE2_15_FIX: not while a
 * candidate's inventory is open). The inventory closes, every queued
 * command is dropped and ticks stop waiting for input
 * (G0318_i_WaitForInputMaximumVerticalBlankCount = 0).
 */
export function rest(party: Party): void {
  if (party.candidateIndex !== NO_CHAMPION || resting) return
  party.inventoryIndex = NO_CHAMPION
  resting = true
  if (!engine) return
  engine.maximumVerticalBlanksPerTick = 0
  engine.discardQueuedCommands()
}

/** For loading: the party is awake (3.6 can't save while resting). */
export function resetRest(): void {
  resting = false
  if (engine) engine.maximumVerticalBlanksPerTick = MAXIMUM_VERTICAL_BLANKS_PER_TICK
}

/** Port of F0314_CHAMPION_WakeUp: back to normal input and tick length, ending the current tick. */
export function wakeUp(): void {
  if (!resting) return
  resting = false
  if (!engine) return
  engine.stopWaitingForInput()
  engine.maximumVerticalBlanksPerTick = MAXIMUM_VERTICAL_BLANKS_PER_TICK
  engine.discardQueuedCommands()
}
