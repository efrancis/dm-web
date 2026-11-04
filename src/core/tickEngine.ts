import { type EventPayloads, type EventType, Timeline, type TimelineEvent } from './timeline.ts'

/**
 * Vertical blank rate the timings assume: 60 Hz, as on an ST driving a
 * colour monitor in NTSC mode. PAL STs ran at 50 Hz, making the game 1/6
 * slower; change this to compare.
 */
export const VERTICAL_BLANK_HZ = 60
/**
 * F017_MAIN_Exception28Handler_VerticalBlank ends the wait for input once
 * the count passes G318_i_WaitForInputMaximumVerticalBlankCount = 10: "every
 * 11 vertical blank cycles".
 */
export const MAXIMUM_VERTICAL_BLANKS_PER_TICK = 10
/** Length of an idle game tick: 11 vertical blanks, 183 ms at 60 Hz (about 5.5 ticks/s). */
export const TICK_MS = ((MAXIMUM_VERTICAL_BLANKS_PER_TICK + 1) * 1000) / VERTICAL_BLANK_HZ

/** G432_as_CommandQueue holds 5 entries but "can only contain up to 4 actual commands". */
const COMMAND_QUEUE_LENGTH = 4

/** A queued player command (COMMAND in DM): what it does, and whether it may run yet. */
export interface QueuedCommand {
  /**
   * Run the command. Return true when it sets G321_B_StopWaitingForPlayerInput,
   * ending the current tick early.
   */
  readonly run: () => boolean
  /**
   * When this returns true the command stays at the head of the queue (and
   * blocks those behind it), as F380 leaves a movement command queued while
   * G310_i_DisabledMovementTicks is not 0.
   */
  readonly isBlocked?: () => boolean
}

/** Game-specific work done each tick, in F002_MAIN_GameLoop's order. */
export interface TickHooks {
  /** After the timeline's events, before the time advances (F320 pending damage, ...). */
  readonly afterEvents?: () => void
  /** After G313_ul_GameTime++ (time effects, cooldown counters, ...). */
  readonly afterTimeAdvance?: (gameTime: number) => void
}

/**
 * DM's discrete game clock, decoupled from the 60 fps render loop. One
 * iteration of F002_MAIN_GameLoop_COPYPROTECTIONDF is one tick:
 *
 *   1. F261: run the timeline events that are due;
 *   2. (draw the dungeon view: the render loop does that every frame);
 *   3. F320: apply pending damage;
 *   4. G313_ul_GameTime++, then the time-based upkeep;
 *   5. wait for player input, processing queued commands (F380), until a
 *      command stops the wait or the 11th vertical blank passes.
 *
 * Acting therefore makes time pass faster than standing still, as in DM.
 */
export class TickEngine {
  /** G313_ul_GameTime. */
  gameTime = 0
  readonly timeline = new Timeline()

  private readonly hooks: TickHooks
  private readonly commands: QueuedCommand[] = []
  /** Time spent in step 5 so far (G317_i_WaitForInputVerticalBlankCount, in ms). */
  private waitedMs = 0
  /** G321_B_StopWaitingForPlayerInput. */
  private stopWaiting = false

  constructor(hooks: TickHooks = {}) {
    this.hooks = hooks
  }

  /**
   * F359/F361: queue a player command. Returns false if the queue is full
   * and the command was dropped.
   */
  enqueue(command: QueuedCommand): boolean {
    if (this.commands.length >= COMMAND_QUEUE_LENGTH) return false
    this.commands.push(command)
    this.processCommands()
    return true
  }

  /** Add an event to run `ticks` ticks from now: { tickToExecute, eventType, payload }. */
  schedule<T extends EventType>(ticks: number, eventType: T, payload: EventPayloads[T], priority = 0): TimelineEvent<T> {
    return this.timeline.add({ tickToExecute: this.gameTime + ticks, eventType, priority, payload })
  }

  /** F357_COMMAND_DiscardAllInput: drop every queued command. */
  discardQueuedCommands(): void {
    this.commands.length = 0
  }

  get queuedCommandCount(): number {
    return this.commands.length
  }

  /** For input handled outside the queue: end the current wait, as a command setting G321 does. */
  stopWaitingForInput(): void {
    this.stopWaiting = true
  }

  /** How far through the current idle tick we are (0-1), for smoothing animations between ticks. */
  get tickProgress(): number {
    return Math.min(1, this.waitedMs / TICK_MS)
  }

  /** Advance real time by one render frame. Runs at most one tick per frame, as DM's loop could. */
  frame(dtMs: number): void {
    this.waitedMs += dtMs
    this.processCommands()
    if (!this.stopWaiting && this.waitedMs < TICK_MS) return
    // An early stop restarts the count; an elapsed wait keeps the remainder so the rate stays steady.
    this.waitedMs = this.stopWaiting ? 0 : Math.min(this.waitedMs - TICK_MS, TICK_MS)
    this.stopWaiting = false
    this.runTick()
  }

  /** Steps 1-4 of the loop. */
  private runTick(): void {
    this.timeline.process(this.gameTime)
    this.hooks.afterEvents?.()
    this.gameTime++
    this.hooks.afterTimeAdvance?.(this.gameTime)
  }

  /** F380_COMMAND_ProcessQueue, called until the wait ends. */
  private processCommands(): void {
    while (this.commands.length && !this.stopWaiting) {
      if (this.commands[0].isBlocked?.()) return
      const command = this.commands.shift()!
      if (command.run()) this.stopWaiting = true
    }
  }
}
