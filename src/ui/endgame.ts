import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import type { A36MData } from '../data/a36m.ts'
import type { Party } from '../dungeon/party.ts'
import { type Surface, amigaRgb } from '../render/surface.ts'
import { VERTICAL_BLANK_HZ } from '../core/tickEngine.ts'
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../core/constants.ts'

/**
 * Port of F0444_STARTEND_Endgame for a dead party (ENDGAME.C). The party
 * screams; 240 vertical blanks later the screen fades to black and
 * shows THE END, white on dark blue. After 300 more, the credits fade in;
 * any key or click then quits (F0666_endgame). Restart This Game is only
 * offered once the game has been saved or loaded (G0524_B_RestartGameAllowed),
 * which dm-web can't do yet, so quitting starts a new game instead.
 */

/** C005_GRAPHIC_CREDITS, C006_GRAPHIC_THE_END. */
const Graphic = { Credits: 5, TheEnd: 6 } as const
/** C005_ZONE_SCREEN_CENTERED_DIALOG. */
const ZONE_SCREEN_CENTERED_DIALOG = 5
/** F0022_MAIN_Delay counts in vertical blanks. */
const SCREAM_DELAY_VERTICAL_BLANKS = 240
const THE_END_DELAY_VERTICAL_BLANKS = 300
/** F1127_TransitionFromPaletteToPalette: 15 steps, one per vertical blank. */
const FADE_STEPS = 15
const VERTICAL_BLANK_MS = 1000 / VERTICAL_BLANK_HZ
/** M501_RGB_DARK_BLUE, M509_RGB_WHITE. */
const RGB_DARK_BLUE = 0x004
const RGB_WHITE = 0xfff
/** G3161_ac_Buffer724Bytes->_aui_Palette_0x188: all black. */
const PALETTE_BLACK = amigaRgb(new Array<number>(16).fill(0))
/** L1421_aui_Palette_DarkBlue. */
const PALETTE_DARK_BLUE = amigaRgb(new Array<number>(16).fill(RGB_DARK_BLUE))
/** L1419_aui_Palette: dark blue, with THE END's colour 15 white. */
const PALETTE_THE_END = amigaRgb([...new Array<number>(15).fill(RGB_DARK_BLUE), RGB_WHITE])
/** G0019_aui_Graphic562_Palette_Credits. */
const PALETTE_CREDITS = amigaRgb([0x006, 0x0aa, 0xff6, 0x840, 0xff8, 0x000, 0x080, 0xa00, 0xc84, 0xffa, 0xf84, 0xfc0, 0xfa0, 0x000, 0x620, 0xffc])

/** One F1127 step toward `to`, 4 bits per component as the Amiga's palette has. */
function fadeStep(from: Uint32Array, to: Uint32Array, step: number): Uint32Array {
  return from.map((rgb, i) => {
    let out = 0
    for (const shift of [16, 8, 0]) {
      const a = ((rgb >> shift) & 0xff) / 17
      const b = ((to[i] >> shift) & 0xff) / 17
      out |= Math.round(a + ((b - a) * step) / FADE_STEPS) * 17 << shift
    }
    return out
  })
}

type Phase =
  | { readonly kind: 'scream' }
  /** The game screen fading to black (its two palettes, top/bottom and middle). */
  | { readonly kind: 'fadeOutGame' }
  | { readonly kind: 'fade'; readonly from: Uint32Array; readonly to: Uint32Array; readonly image: 'theEnd' | 'credits' }
  | { readonly kind: 'theEnd' }
  | { readonly kind: 'credits' }

export class Endgame {
  private phase: Phase | null = null
  /** Time spent in the current phase. */
  private elapsedMs = 0
  private readonly surface: Surface
  private readonly data: A36MData
  private readonly party: Party
  private readonly quit: () => void

  constructor(data: A36MData, party: Party, quit: () => void) {
    this.data = data
    this.party = party
    this.quit = quit
    this.surface = data.surface(SCREEN_WIDTH, SCREEN_HEIGHT)
    // F0712_AnyKeyboardOrMouseInput, once the credits show.
    for (const type of ['keydown', 'pointerdown'] as const) {
      window.addEventListener(type, () => {
        if (this.phase?.kind === 'credits') this.quit()
      })
    }
  }

  /** Whether the endgame has begun: the game takes no more input. */
  get active(): boolean {
    return this.phase !== null
  }

  /** Whether the endgame draws the whole screen (from the fade to black on). */
  get ownsScreen(): boolean {
    return this.phase !== null && this.phase.kind !== 'scream' && this.phase.kind !== 'fadeOutGame'
  }

  /** F0444 with P0856_B_DoNotDrawCreditsOnly for a dead party: the scream. */
  start(): void {
    if (this.phase) return
    const { party } = this
    requestPlaySound(Sound.Scream, party.mapIndex, party.x, party.y, SoundMode.PlayImmediately)
    this.enter({ kind: 'scream' })
  }

  /** The game screen's palette while it fades to black. */
  gamePalette(palette: Uint32Array): Uint32Array {
    if (this.phase?.kind !== 'fadeOutGame') return palette
    return fadeStep(palette, PALETTE_BLACK, this.fadeStepIndex())
  }

  frame(dtMs: number): void {
    const phase = this.phase
    if (!phase) return
    this.elapsedMs += dtMs
    const verticalBlanks = this.elapsedMs / VERTICAL_BLANK_MS
    switch (phase.kind) {
      case 'scream':
        if (verticalBlanks >= SCREAM_DELAY_VERTICAL_BLANKS) this.enter({ kind: 'fadeOutGame' })
        break
      case 'fadeOutGame':
        if (verticalBlanks >= FADE_STEPS) this.enter({ kind: 'fade', from: PALETTE_BLACK, to: PALETTE_THE_END, image: 'theEnd' })
        break
      case 'fade':
        if (verticalBlanks < FADE_STEPS) break
        if (phase.image === 'credits') this.enter({ kind: 'credits' })
        else if (phase.to === PALETTE_THE_END) this.enter({ kind: 'theEnd' })
        // Fading THE END out to dark blue, then the credits fade in.
        else this.enter({ kind: 'fade', from: PALETTE_DARK_BLUE, to: PALETTE_CREDITS, image: 'credits' })
        break
      case 'theEnd':
        if (verticalBlanks >= THE_END_DELAY_VERTICAL_BLANKS) this.enter({ kind: 'fade', from: PALETTE_THE_END, to: PALETTE_DARK_BLUE, image: 'theEnd' })
        break
      case 'credits':
        break
    }
  }

  /** Draw the whole screen (when ownsScreen). */
  draw(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D): void {
    const phase = this.phase
    if (!phase || !this.ownsScreen) return
    const { surface, data } = this
    surface.pixels.fill(0)
    let palette: Uint32Array
    if (phase.kind === 'credits' || (phase.kind === 'fade' && phase.image === 'credits')) {
      // F0466_EXPAND_GraphicToBitmap: the credits cover the screen.
      surface.blit(data.bitmap(Graphic.Credits), { x: 0, y: 0, width: SCREEN_WIDTH, height: SCREEN_HEIGHT })
      palette = phase.kind === 'fade' ? fadeStep(phase.from, phase.to, this.fadeStepIndex()) : PALETTE_CREDITS
    } else {
      // M518_FillScreenBlack, then THE END in the middle.
      surface.blitZone(data.bitmap(Graphic.TheEnd), ZONE_SCREEN_CENTERED_DIALOG)
      palette = phase.kind === 'fade' ? fadeStep(phase.from, phase.to, this.fadeStepIndex()) : PALETTE_THE_END
    }
    surface.present(ctx, palette)
  }

  private enter(phase: Phase): void {
    this.phase = phase
    this.elapsedMs = 0
  }

  /** 1-15: how far the current fade is. */
  private fadeStepIndex(): number {
    return Math.min(FADE_STEPS, Math.floor(this.elapsedMs / VERTICAL_BLANK_MS) + 1)
  }
}
