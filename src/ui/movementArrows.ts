import { TICK_MS } from '../core/tickEngine.ts'
import type { A36MData } from '../data/a36m.ts'
import { Command } from '../dungeon/commands.ts'
import { type Surface, areaToBox } from '../render/surface.ts'
import { MouseButton, type PointerInput } from './input.ts'

/** C009_ZONE_MOVEMENT_ARROWS, where F0395 blits C013_GRAPHIC_MOVEMENT_ARROWS. */
const ZONE_MOVEMENT_ARROWS = 9
const GRAPHIC_MOVEMENT_ARROWS = 13

/** G0448_as_Graphic561_SecondaryMouseInput_Movement: command and zone (C068-C073_ZONE_*), left button. */
const MOVEMENT_ARROW_ZONES: readonly { command: Command; zone: number }[] = [
  { command: Command.TurnLeft, zone: 68 },
  { command: Command.MoveForward, zone: 70 },
  { command: Command.TurnRight, zone: 69 },
  { command: Command.MoveLeft, zone: 73 },
  { command: Command.MoveBackward, zone: 72 },
  { command: Command.MoveRight, zone: 71 },
]

/**
 * A highlighted box stays inverted until the main loop ends the current game
 * tick (F0363_COMMAND_HighlightBoxDisable): at most one idle tick.
 */
const HIGHLIGHT_MS = TICK_MS
/** F0698_InvertBox inverts bit plane 2: black <-> cyan on the arrows. */
const HIGHLIGHT_XOR_MASK = 4
const COLOR_BLACK = 0

/** The bottom-right movement arrow panel (F0395_MENUS_DrawMovementArrows). */
export class MovementArrows {
  private readonly screen: Surface
  private readonly data: A36MData
  private readonly enabled: () => boolean
  private highlight: { zone: number; until: number } | null = null

  /**
   * `enabled` reports whether movement input is active; when it isn't (the
   * inventory's input list replaces it) the arrows are hatched black
   * (F0355) and ignore clicks.
   */
  constructor(input: PointerInput, screen: Surface, data: A36MData, onCommand: (command: Command) => void, enabled: () => boolean) {
    this.screen = screen
    this.data = data
    this.enabled = enabled
    for (const { command, zone } of MOVEMENT_ARROW_ZONES) {
      input.addRegion({ box: areaToBox(screen.zone(zone)!), buttons: MouseButton.Left, enabled, onPress: () => onCommand(command) })
    }
  }

  /**
   * Invert the arrow for `command`, as F0365/F0366 do whenever a movement
   * command runs, whether it came from the mouse or the keyboard.
   */
  flash(command: Command, now: number): void {
    const { zone } = MOVEMENT_ARROW_ZONES.find((a) => a.command === command)!
    this.highlight = { zone, until: now + HIGHLIGHT_MS }
  }

  draw(now: number): void {
    if (this.highlight && now >= this.highlight.until) this.highlight = null
    this.screen.blitZone(this.data.bitmap(GRAPHIC_MOVEMENT_ARROWS), ZONE_MOVEMENT_ARROWS)
    if (!this.enabled()) this.screen.shade(this.screen.zone(ZONE_MOVEMENT_ARROWS), COLOR_BLACK)
    else if (this.highlight) this.screen.xor(this.screen.zone(this.highlight.zone), HIGHLIGHT_XOR_MASK)
  }
}
