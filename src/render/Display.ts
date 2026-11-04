import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../core/constants.ts'

export interface DisplayOptions {
  /**
   * Snap the scale factor to a whole number of device pixels so every source
   * pixel is the same size on screen. Off = fill as much of the window as
   * possible (some pixel rows/columns may be 1 device pixel wider).
   */
  integerScale: boolean
  /**
   * Width:height ratio of a single source pixel. 1 = square pixels.
   * 1.2 reproduces a 320x200 image stretched to a 4:3 CRT, as on a real Amiga.
   */
  pixelAspect: number
}

/**
 * Owns the two canvases of the pipeline:
 *
 *   game code -> `ctx` (offscreen 320x200 back buffer)
 *             -> present() blits it to the visible 320x200 canvas
 *             -> CSS upscales the visible canvas with `image-rendering: pixelated`
 *
 * Game code only ever sees `ctx` and works in native 320x200 coordinates.
 */
export class Display {
  readonly ctx: OffscreenCanvasRenderingContext2D
  readonly options: DisplayOptions

  private readonly canvas: HTMLCanvasElement
  private readonly screenCtx: CanvasRenderingContext2D
  private readonly backBuffer: OffscreenCanvas
  private readonly onResize = () => this.resize()

  constructor(canvas: HTMLCanvasElement, options: Partial<DisplayOptions> = {}) {
    this.canvas = canvas
    this.options = { integerScale: false, pixelAspect: 1, ...options }

    canvas.width = SCREEN_WIDTH
    canvas.height = SCREEN_HEIGHT
    const screenCtx = canvas.getContext('2d', { alpha: false })
    if (!screenCtx) throw new Error('2D canvas context unavailable')
    screenCtx.imageSmoothingEnabled = false
    this.screenCtx = screenCtx

    this.backBuffer = new OffscreenCanvas(SCREEN_WIDTH, SCREEN_HEIGHT)
    const ctx = this.backBuffer.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Offscreen 2D canvas context unavailable')
    ctx.imageSmoothingEnabled = false
    this.ctx = ctx

    window.addEventListener('resize', this.onResize)
    // Fires when the window moves between monitors with different DPR.
    this.watchDevicePixelRatio()
    this.resize()
  }

  /** Copy the back buffer to the visible canvas. Call once per frame. */
  present(): void {
    this.screenCtx.drawImage(this.backBuffer, 0, 0)
  }

  /** Recompute the canvas's CSS size to fit the window at the correct aspect. */
  resize(): void {
    const dpr = window.devicePixelRatio || 1
    const { integerScale, pixelAspect } = this.options

    // Work in device pixels so integer scaling is exact on HiDPI screens.
    const availW = window.innerWidth * dpr
    const availH = window.innerHeight * dpr
    let scale = Math.min(availW / (SCREEN_WIDTH * pixelAspect), availH / SCREEN_HEIGHT)
    if (integerScale) scale = Math.max(1, Math.floor(scale))

    const deviceW = Math.round(SCREEN_WIDTH * pixelAspect * scale)
    const deviceH = Math.round(SCREEN_HEIGHT * scale)
    this.canvas.style.width = `${deviceW / dpr}px`
    this.canvas.style.height = `${deviceH / dpr}px`
  }

  /** Map a mouse/pointer event position to native screen coordinates. */
  clientToScreen(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.canvas.getBoundingClientRect()
    const x = Math.floor(((clientX - rect.left) / rect.width) * SCREEN_WIDTH)
    const y = Math.floor(((clientY - rect.top) / rect.height) * SCREEN_HEIGHT)
    if (x < 0 || y < 0 || x >= SCREEN_WIDTH || y >= SCREEN_HEIGHT) return null
    return { x, y }
  }

  get element(): HTMLCanvasElement {
    return this.canvas
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize)
  }

  private watchDevicePixelRatio(): void {
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    mq.addEventListener(
      'change',
      () => {
        this.resize()
        this.watchDevicePixelRatio()
      },
      { once: true },
    )
  }
}
