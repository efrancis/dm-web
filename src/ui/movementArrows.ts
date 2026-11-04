import type { Box } from '../core/geometry.ts'
import { TICK_MS } from '../core/tickEngine.ts'
import { Graphic, graphic } from '../data/graphics.ts'
import { Command } from '../dungeon/commands.ts'
import { bitmapToCanvas } from '../render/bitmap.ts'
import { MouseButton, type PointerInput } from './input.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** G002_s_Graphic562_Box_MovementArrows: where F395 blits graphic #13. */
export const MOVEMENT_ARROWS_BOX: Box = { x1: 224, x2: 319, y1: 124, y2: 168 }

/**
 * G448_as_Graphic561_SecondaryMouseInput_Movement, extracted from graphic
 * #561: command, screen box, left button only.
 */
export const MOVEMENT_ARROW_INPUTS: readonly { command: Command; box: Box }[] = [
  { command: Command.TurnLeft, box: { x1: 234, x2: 261, y1: 125, y2: 145 } },
  { command: Command.MoveForward, box: { x1: 263, x2: 289, y1: 125, y2: 145 } },
  { command: Command.TurnRight, box: { x1: 291, x2: 318, y1: 125, y2: 145 } },
  { command: Command.MoveLeft, box: { x1: 234, x2: 261, y1: 147, y2: 167 } },
  { command: Command.MoveBackward, box: { x1: 263, x2: 289, y1: 147, y2: 167 } },
  { command: Command.MoveRight, box: { x1: 291, x2: 318, y1: 147, y2: 167 } },
]

/**
 * A highlighted box stays inverted until the main loop ends the current game
 * tick (F363_COMMAND_HighlightBoxDisable): at most one idle tick.
 */
const HIGHLIGHT_MS = TICK_MS

/**
 * F006_MAIN_HighlightScreenBox inverts bitplane 2 of the box, i.e. XORs
 * each pixel's palette index with 4 (black <-> cyan on the arrow panel).
 */
const HIGHLIGHT_XOR_MASK = 4

const COLOR_BLACK = 0

/** The bottom-right movement arrow panel (F395_MENUS_DrawMovementArrows). */
export class MovementArrows {
  private readonly normal = bitmapToCanvas(graphic(Graphic.MovementArrows))
  /** F355 shades the arrows black while the inventory is open. */
  private readonly shaded = bitmapToCanvas(graphic(Graphic.MovementArrows), { shade: COLOR_BLACK })
  private readonly highlighted = new Map<Command, OffscreenCanvas>()
  private readonly enabled: () => boolean
  private highlight: { command: Command; until: number } | null = null

  /**
   * `enabled` reports whether movement input is active; when it isn't (DM
   * swaps in another secondary input list) the arrows are shaded and ignore
   * clicks.
   */
  constructor(input: PointerInput, onCommand: (command: Command) => void, enabled: () => boolean) {
    this.enabled = enabled
    for (const { command, box } of MOVEMENT_ARROW_INPUTS) {
      input.addRegion({ box, buttons: MouseButton.Left, enabled, onPress: () => onCommand(command) })
    }
  }

  /**
   * Invert the arrow for `command`, as F365/F366 do whenever a movement
   * command runs, whether it came from the mouse or the keyboard.
   */
  flash(command: Command, now: number): void {
    this.highlight = { command, until: now + HIGHLIGHT_MS }
  }

  draw(ctx: Ctx2D, now: number): void {
    if (this.highlight && now >= this.highlight.until) this.highlight = null
    const image = !this.enabled()
      ? this.shaded
      : this.highlight
        ? this.highlightedImage(this.highlight.command)
        : this.normal
    ctx.drawImage(image, MOVEMENT_ARROWS_BOX.x1, MOVEMENT_ARROWS_BOX.y1)
  }

  private highlightedImage(command: Command): OffscreenCanvas {
    let image = this.highlighted.get(command)
    if (!image) {
      const { box } = MOVEMENT_ARROW_INPUTS.find((a) => a.command === command)!
      const { x1, y1 } = MOVEMENT_ARROWS_BOX
      image = bitmapToCanvas(graphic(Graphic.MovementArrows), {
        xor: { x1: box.x1 - x1, x2: box.x2 - x1, y1: box.y1 - y1, y2: box.y2 - y1, mask: HIGHLIGHT_XOR_MASK },
      })
      this.highlighted.set(command, image)
    }
    return image
  }
}
