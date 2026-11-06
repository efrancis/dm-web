import { type EventPayloads, type EventType, Timeline, type TimelineEvent } from './timeline.ts'

/** Vertical blank rate the timings assume: 50 Hz, a PAL Amiga's (the European 3.6 release). */
export const VERTICAL_BLANK_HZ = 50
/**
 * F0577_VerticalBlank_Handler_CPSDF ends the wait for input once the count passes
 * G0318_i_WaitForInputMaximumVerticalBlankCount, which 3.6 sets to 12
 * (CHAMPION.C): every 13 vertical blank cycles.
 */
export const MAXIMUM_VERTICAL_BLANKS_PER_TICK = 12
/** Length of an idle game tick: 13 vertical blanks, 260 ms at 50 Hz (about 3.8 ticks/s). */
export const TICK_MS = ((MAXIMUM_VERTICAL_BLANKS_PER_TICK + 1) * 1000) / VERTICAL_BLANK_HZ

/**
 * G0432_as_CommandQueue holds M529_COMMAND_QUEUE_SIZE + 1 = 9 entries; clicks
 * and key presses may fill 5 of them (2 are kept for button releases).
 */
const COMMAND_QUEUE_LENGTH = 5

/** A queued player command (COMMAND in DM): what it does, and whether it may run yet. */
export interface QueuedCommand {
  /**
   * Run the command. Return true when it sets G0321_B_StopWaitingForPlayerInput,
   * ending the current tick early.
   */
  readonly run: () => boolean
  /**
   * When this returns true the command stays at the head of the queue (and
   * blocks those behind it), as F0380 leaves a movement command queued while
   * G0310_i_DisabledMovementTicks is not 0.
   */
  readonly isBlocked?: () => boolean
}

/** Game-specific work done each tick, in F0002_MAIN_GameLoop_CPSDF's order. */
export interface TickHooks {
  /** After the timeline's events, before the time advances (F0320 pending damage, ...). */
  readonly afterEvents?: () => void
  /** Checked after afterEvents: when true the loop ends there, without the time advancing (G0303_B_PartyDead). */
  readonly stopped?: () => boolean
  /** After G0313_ul_GameTime++ (time effects, cooldown counters, ...). */
  readonly afterTimeAdvance?: (gameTime: number) => void
}

/**
 * DM's discrete game clock, decoupled from the 60 fps render loop. One
 * iteration of F0002_MAIN_GameLoop_CPSDF is one tick:
 *
 *   1. F0261: run the timeline events that are due;
 *   2. (draw the dungeon view: the render loop does that every frame);
 *   3. F0320: apply pending damage;
 *   4. G0313_ul_GameTime++, then the time-based upkeep;
 *   5. wait for player input, processing queued commands (F0380), until a
 *      command stops the wait or the 11th vertical blank passes.
 *
 * Acting therefore makes time pass faster than standing still, as in DM.
 */
export class TickEngine {
  /** G0313_ul_GameTime. */
  gameTime = 0
  /**
   * G0318_i_WaitForInputMaximumVerticalBlankCount: 12 normally, 0 while
   * the party rests (a tick every vertical blank).
   */
  maximumVerticalBlanksPerTick = MAXIMUM_VERTICAL_BLANKS_PER_TICK
  readonly timeline = new Timeline()

  private readonly hooks: TickHooks
  private readonly commands: QueuedCommand[] = []
  /** Time spent in step 5 so far (G0317_i_WaitForInputVerticalBlankCount, in ms). */
  private waitedMs = 0
  /** G0321_B_StopWaitingForPlayerInput. */
  private stopWaiting = false

  constructor(hooks: TickHooks = {}) {
    this.hooks = hooks
  }

  /**
   * F0359/F0361: queue a player command. Returns false if the queue is full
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

  /** F0357_COMMAND_DiscardAllInput: drop every queued command. */
  discardQueuedCommands(): void {
    this.commands.length = 0
  }

  get queuedCommandCount(): number {
    return this.commands.length
  }

  /** For input handled outside the queue: end the current wait, as a command setting G0321 does. */
  stopWaitingForInput(): void {
    this.stopWaiting = true
  }

  /** The length of an idle tick now, in ms. */
  get tickMs(): number {
    return ((this.maximumVerticalBlanksPerTick + 1) * 1000) / VERTICAL_BLANK_HZ
  }

  /** How far through the current idle tick we are (0-1), for smoothing animations between ticks. */
  get tickProgress(): number {
    return Math.min(1, this.waitedMs / this.tickMs)
  }

  /** Advance real time by one render frame. Runs at most one tick per frame, as DM's loop could. */
  frame(dtMs: number): void {
    this.waitedMs += dtMs
    this.processCommands()
    const tickMs = this.tickMs
    if (!this.stopWaiting && this.waitedMs < tickMs) return
    // An early stop restarts the count; an elapsed wait keeps the remainder so the rate stays steady.
    this.waitedMs = this.stopWaiting ? 0 : Math.min(this.waitedMs - tickMs, tickMs)
    this.stopWaiting = false
    this.runTick()
  }

  /** Steps 1-4 of the loop. */
  private runTick(): void {
    this.timeline.process(this.gameTime)
    this.hooks.afterEvents?.()
    if (this.hooks.stopped?.()) return
    this.gameTime++
    this.hooks.afterTimeAdvance?.(this.gameTime)
  }

  /** F0380_COMMAND_ProcessQueue_CPSC, called until the wait ends. */
  private processCommands(): void {
    while (this.commands.length && !this.stopWaiting) {
      if (this.commands[0].isBlocked?.()) return
      const command = this.commands.shift()!
      if (command.run()) this.stopWaiting = true
    }
  }
}
