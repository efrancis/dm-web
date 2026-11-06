import { type Box, boxContains } from '../core/geometry.ts'
import type { Display } from '../render/Display.ts'

/** Button masks, as DEFS.H MASK0x0001_MOUSE_RIGHT_BUTTON / MASK0x0002_MOUSE_LEFT_BUTTON. */
export const MouseButton = {
  Right: 0x0001,
  Left: 0x0002,
} as const

export interface ScreenPoint {
  readonly x: number
  readonly y: number
}

/**
 * A clickable screen area, in native 320x200 coordinates. Equivalent to a
 * DM MOUSE_INPUT entry: a box, the buttons it accepts and what it does.
 */
export interface HitRegion {
  readonly box: Box
  /** Bitwise OR of MouseButton values this region responds to. */
  readonly buttons: number
  readonly onPress: (point: ScreenPoint, button: number) => void
  /**
   * Whether the region currently accepts input; omitted = always. Stands in
   * for DM swapping its secondary input lists (e.g. movement arrows vs.
   * inventory) when the screen mode changes.
   */
  readonly enabled?: () => boolean
}

/** DOM MouseEvent.button to DM button mask (0 if unsupported). */
function toButtonMask(domButton: number): number {
  if (domButton === 0) return MouseButton.Left
  if (domButton === 2) return MouseButton.Right
  return 0
}

/**
 * Global UI interaction layer. Translates raw pointer events on the canvas
 * into native 320x200 coordinates, tracks the pointer position for the
 * software cursor, and dispatches presses to registered hit regions.
 *
 * Like DM's F0359_COMMAND_ProcessClick_CPSC, a press goes to the
 * first enabled region (in registration order) whose box contains the point
 * and accepts the button, and fires on button-down rather than release.
 * Register DM's primary inputs before its secondary ones.
 */
export class PointerInput {
  /** Pointer position in native coordinates, or null when off the canvas. */
  position: ScreenPoint | null = null

  private readonly display: Display
  private readonly regions: HitRegion[] = []
  /**
   * While one of these returns true, only regions added with `exclusive`
   * respond, as when F0281 replaces every input list with the rename
   * panel's, or resting with G0450's; the rest of the time those regions
   * don't. Exclusive regions check which mode they belong to with `enabled`.
   */
  private readonly exclusiveModes: (() => boolean)[] = []
  private readonly releaseListeners: (() => void)[] = []
  private readonly exclusiveRegions = new Set<HitRegion>()

  constructor(display: Display) {
    this.display = display
    const el = display.element
    el.addEventListener('pointermove', (e) => {
      this.position = this.toScreen(e)
    })
    el.addEventListener('pointerleave', () => {
      this.position = null
    })
    el.addEventListener('pointerdown', (e) => {
      this.position = this.toScreen(e)
      if (this.position) this.dispatch(this.position, toButtonMask(e.button))
    })
    // Releases anywhere (even off the canvas) end press-and-hold controls like the inventory eye.
    window.addEventListener('pointerup', () => {
      for (const listener of this.releaseListeners) listener()
    })
    // Right button is a game button, not a browser menu.
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  /** Register a region (`exclusive`: one of the exclusive mode's). Returns a function that unregisters it. */
  addRegion(region: HitRegion, exclusive = false): () => void {
    if (exclusive) this.exclusiveRegions.add(region)
    this.regions.push(region)
    return () => {
      const i = this.regions.indexOf(region)
      if (i !== -1) this.regions.splice(i, 1)
    }
  }

  addExclusiveMode(active: () => boolean): void {
    this.exclusiveModes.push(active)
  }

  /** Call `listener` whenever a mouse button is released (G0588_i_MouseButtonsStatus going up). */
  onRelease(listener: () => void): void {
    this.releaseListeners.push(listener)
  }

  /** When this returns true no region gets clicks (F0444 removes every input list). */
  blocked: () => boolean = () => false

  private dispatch(point: ScreenPoint, button: number): void {
    if (!button || this.blocked()) return
    const exclusive = this.exclusiveModes.some((active) => active())
    const region = this.regions.find(
      (r) => r.buttons & button && boxContains(r.box, point.x, point.y) && (r.enabled?.() ?? true) && exclusive === this.exclusiveRegions.has(r),
    )
    region?.onPress(point, button)
  }

  private toScreen(e: PointerEvent): ScreenPoint | null {
    return this.display.clientToScreen(e.clientX, e.clientY)
  }
}
