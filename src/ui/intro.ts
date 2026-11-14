import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../core/constants.ts'
import { VERTICAL_BLANK_HZ } from '../core/tickEngine.ts'
import type { A36MData } from '../data/a36m.ts'
import { expandGraphic } from '../data/graphicsDat.ts'
import { type Surface, amigaRgb } from '../render/surface.ts'
import type { SoundVolume } from '../audio/sound.ts'
import type { PointerInput } from './input.ts'

/**
 * What 3.6 shows before the entrance, as its launcher (BJELoad_R) runs one
 * program after the other:
 *
 *   SWSH.FTL  the FTL logo, drawn on a black palette, lit by a palette
 *             animation while the swoosh sound plays (SWSH.C main, F0904);
 *   ANIM.FTL  TITL.DAT, the "Dungeon Master" title animation (ANIM.C);
 *   APPB.FTL  the language choice, only on a disk without a language file
 *             (dm-web is English only: left out);
 *   KAOS.FTL  the game, which starts at the entrance.
 *
 * ReDMCSB has no 3.6 source for SWSH.FTL and ANIM.FTL, but both files are
 * byte for byte the ones it rebuilds for earlier media (ReDMCSB.xlsx:
 * SWSH.FTL as A31E, ANIM.FTL as A35M), so their code is ported from those
 * builds. The data is 3.6's own: the logo and the sound are read from its
 * SWSH.FTL, and TITL.DAT is its own animation.
 *
 * The Amiga keeps the last picture on screen while it loads the next
 * program from the disk; LOGO_HOLD_MS and TITLE_HOLD_MS stand in for that
 * loading time. A click or a key ends the title (its script is breakable,
 * F1201), and in dm-web the wait after it too; the logo can't be skipped.
 */

const VERTICAL_BLANK_MS = 1000 / VERTICAL_BLANK_HZ
/** Stand-ins for the disk loading after each program (not in the data). */
const LOGO_HOLD_MS = 1000
const TITLE_HOLD_MS = 2500

/** G8187_Graphic_FTLLogo and G0746_auc_SwooshSoundData: where they lie in 3.6's SWSH.FTL (MD5 FF3872BAAED8EE4E83EE3C0684B2EEEC). */
const LOGO_OFFSET = 452
const LOGO_BYTE_COUNT = 2310
const SWOOSH_OFFSET = 2796
/** G0745_SwooshSoundDataByteCount, G0744_i_Period. */
const SWOOSH_BYTE_COUNT = 9078
const SWOOSH_PERIOD = 334
/** F0908: both channels at ioa_Volume 64. */
const SWOOSH_VOLUME: SoundVolume = { left: 64, right: 64 }
/** PAL Amiga colour clock, for the swoosh's length. */
const PAL_CLOCK_HZ = 3546895

/**
 * G0741_aai_PaletteAnimationData: { colour index, Amiga RGB } sets a colour;
 * { -1, n } shows the colours set so far (LoadRGB4) and waits n vertical
 * blanks (WaitTOF). The swoosh lights up from its tip (colours 1-7), then
 * the letters, the sparkle and the flash behind them.
 */
const PALETTE_ANIMATION: readonly (readonly [number, number])[] = [
  [1, 0xfff], [-1, 1], [2, 0xfff], [-1, 1], [3, 0xfff], [-1, 2], [4, 0xfff], [-1, 2], [5, 0xfff], [-1, 3], [6, 0xfff], [-1, 3], [7, 0xfff], [-1, 3],
  [8, 0xfff], [9, 0xfff], [10, 0xaaa], [15, 0xfff], [-1, 3], [8, 0], [11, 0xfff], [12, 0xaaa], [13, 0x444], [-1, 12], [15, 0xff0], [14, 0xff0], [-1, 0],
]

/** ANIMSTEP: a 2-character type, the byte count of its data, an attribute. */
const STEP_HEADER = 6

interface TitleFrame {
  readonly pixels: Uint8Array
  readonly palette: Uint32Array
  /** When the frame shows, in vertical blanks from the start of the title (F1227 waits for the previous frame's count). */
  readonly at: number
  /** F1201: whether a click or a key ends the animation from here (the 'BR' step). */
  readonly breakable: boolean
}

/**
 * Port of F1199's loop over TITL.DAT's steps (F1196): every frame the
 * player would show, with its palette and time. 'EN' expands a whole
 * frame into the back buffer (F1204); 'DL' first copies the frame on
 * screen there and expands over it, its skipped pixels keeping what was
 * there (F1205). 'PL' sets colours, shown with the next frame (F1206,
 * F1227). 'FO' / 'NE' / 'BN' loop (F1190-F1192). The sound steps
 * ('SD', 'SO', 'MD', 'MI', 'SF', 'MF', 'DO') are not used by TITL.DAT.
 */
function titleFrames(data: Uint8Array): { frames: TitleFrame[]; end: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const type = (o: number) => String.fromCharCode(data[o], data[o + 1])
  const next = (o: number) => o + STEP_HEADER + view.getUint16(o + 2)
  const attribute = (o: number) => view.getInt16(o + 4)
  // G3280_Screen / G3281_: the two screen buffers; the player draws into the one not shown.
  let shown = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT)
  let back = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT)
  // G3286_: the colours being set; G3285_: whether they changed since the last frame.
  const colors = new Array<number>(16).fill(0)
  let colorsChanged = false
  let palette = amigaRgb(colors)
  const loops: { offset: number; count: number }[] = []
  const frames: TitleFrame[] = []
  let breakable = false
  let at = 0
  let wait = 0
  let o = 0
  while (o < data.length) {
    switch (type(o)) {
      case 'BR':
        breakable = attribute(o) !== 0
        break
      case 'PL': {
        const count = view.getInt16(o + STEP_HEADER)
        for (let i = 0; i < count; i++) {
          const [index, red, green, blue] = data.subarray(o + STEP_HEADER + 2 + 4 * i, o + STEP_HEADER + 6 + 4 * i)
          colors[index] = (red << 8) | (green << 4) | blue
        }
        colorsChanged = true
        break
      }
      case 'EN':
      case 'DL': {
        if (type(o) === 'DL') back.set(shown)
        expandGraphic(data.subarray(o + STEP_HEADER, next(o)), 0, back)
        ;[shown, back] = [back, shown]
        if (colorsChanged) palette = amigaRgb(colors)
        colorsChanged = false
        at += wait
        wait = attribute(o)
        frames.push({ pixels: shown.slice(), palette, at, breakable })
        break
      }
      case 'FO':
        loops.push({ offset: next(next(o)), count: attribute(o) - 1 })
        break
      case 'NE':
        if (loops[loops.length - 1].count-- === 0) {
          loops.pop()
          o = next(next(o))
        }
        break
      case 'BN':
        o = loops[loops.length - 1].offset
        continue
    }
    o = next(o)
  }
  // F1199 waits for the last frame's count before leaving.
  return { frames, end: at + wait }
}

/** The swoosh's palettes and when each shows, in vertical blanks; and when the animation ends. */
function logoPalettes(): { palettes: { at: number; palette: Uint32Array }[]; end: number } {
  const colors = new Array<number>(16).fill(0)
  const palettes: { at: number; palette: Uint32Array }[] = []
  let at = 0
  for (const [index, value] of PALETTE_ANIMATION) {
    if (index !== -1) {
      colors[index] = value
      continue
    }
    palettes.push({ at, palette: amigaRgb(colors) })
    at += value
  }
  return { palettes, end: at }
}

export interface IntroFiles {
  /** 3.6's SWSH.FTL and TITL.DAT. */
  readonly swoosh: Uint8Array
  readonly title: Uint8Array
}

type Phase = 'hidden' | 'logo' | 'title'

export class Intro {
  private phase: Phase = 'hidden'
  private elapsedMs = 0
  private readonly surface: Surface
  private readonly logo: Uint8Array
  private readonly logoPalettes: { at: number; palette: Uint32Array }[]
  /** When the logo gives way to the title: the palette animation and the swoosh are over (F0910 waits for the sound), and the next program has loaded. */
  private readonly logoEndMs: number
  private readonly swooshSamples: Uint8Array
  private readonly frames: TitleFrame[]
  private readonly titleEndMs: number
  private readonly playSamples: (samples: Uint8Array, period: number, volume: SoundVolume) => void
  private onDone: () => void = () => {}

  constructor(data: A36MData, files: IntroFiles, input: PointerInput, playSamples: (samples: Uint8Array, period: number, volume: SoundVolume) => void) {
    this.surface = data.surface(SCREEN_WIDTH, SCREEN_HEIGHT)
    this.playSamples = playSamples
    this.logo = expandGraphic(files.swoosh.subarray(LOGO_OFFSET, LOGO_OFFSET + LOGO_BYTE_COUNT)).pixels
    this.swooshSamples = files.swoosh.subarray(SWOOSH_OFFSET, SWOOSH_OFFSET + SWOOSH_BYTE_COUNT)
    const logo = logoPalettes()
    this.logoPalettes = logo.palettes
    const swooshMs = (SWOOSH_BYTE_COUNT * SWOOSH_PERIOD * 1000) / PAL_CLOCK_HZ
    this.logoEndMs = Math.max(logo.end * VERTICAL_BLANK_MS, swooshMs) + LOGO_HOLD_MS
    const title = titleFrames(files.title)
    this.frames = title.frames
    this.titleEndMs = title.end * VERTICAL_BLANK_MS + TITLE_HOLD_MS
    // Nothing else takes the mouse or the keys meanwhile (the key ending the title
    // mustn't press ENTER on the entrance too); a click or a key may end the title.
    input.addExclusiveMode(() => this.phase !== 'hidden')
    window.addEventListener('pointerdown', () => this.skip())
    window.addEventListener('keydown', (e) => {
      if (this.phase === 'hidden') return
      e.stopImmediatePropagation()
      if (!e.repeat) this.skip()
    })
  }

  /** Load 3.6's SWSH.FTL and TITL.DAT from public/a36m/, or null if they haven't been exported. */
  static async loadFiles(baseUrl: string): Promise<IntroFiles | null> {
    try {
      const [swoosh, title] = await Promise.all(
        ['SWSH.FTL', 'TITL.DAT'].map(async (name) => {
          const response = await fetch(`${baseUrl}${name}`)
          return response.ok ? new Uint8Array(await response.arrayBuffer()) : null
        }),
      )
      // The logo's header: 320 x 200, big-endian.
      const isLogo = swoosh && swoosh[LOGO_OFFSET] === 0x01 && swoosh[LOGO_OFFSET + 1] === 0x40 && swoosh[LOGO_OFFSET + 3] === 0xc8
      return isLogo && title ? { swoosh, title } : null
    } catch {
      return null
    }
  }

  /** Whether the intro has the screen. */
  get isShown(): boolean {
    return this.phase !== 'hidden'
  }

  /** Play the logo and the title, then call `onDone`. */
  play(onDone: () => void): void {
    this.onDone = onDone
    this.enter('logo')
    // F0909_PlaySwooshSound, just before the palette animation starts.
    this.playSamples(this.swooshSamples, SWOOSH_PERIOD, SWOOSH_VOLUME)
  }

  private enter(phase: Phase): void {
    this.phase = phase
    this.elapsedMs = 0
  }

  private finish(): void {
    this.phase = 'hidden'
    this.onDone()
  }

  /** F1201: a click or a key ends a breakable title animation. */
  private skip(): void {
    if (this.phase !== 'title') return
    if (this.frames[this.currentFrameIndex()]?.breakable ?? true) this.finish()
  }

  private currentFrameIndex(): number {
    const verticalBlanks = this.elapsedMs / VERTICAL_BLANK_MS
    let index = 0
    while (index + 1 < this.frames.length && this.frames[index + 1].at <= verticalBlanks) index++
    return index
  }

  frame(dtMs: number): void {
    if (this.phase === 'hidden') return
    this.elapsedMs += dtMs
    if (this.phase === 'logo' && this.elapsedMs >= this.logoEndMs) this.enter('title')
    else if (this.phase === 'title' && this.elapsedMs >= this.titleEndMs) this.finish()
  }

  draw(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D): void {
    if (this.phase === 'hidden') return
    const { surface } = this
    if (this.phase === 'logo') {
      const verticalBlanks = this.elapsedMs / VERTICAL_BLANK_MS
      // Before the first LoadRGB4 the screen's colours are all black.
      let palette: Uint32Array = amigaRgb(new Array<number>(16).fill(0))
      for (const step of this.logoPalettes) if (step.at <= verticalBlanks) palette = step.palette
      surface.pixels.set(this.logo)
      surface.present(ctx, palette)
      return
    }
    const frame = this.frames[this.currentFrameIndex()]
    surface.pixels.set(frame.pixels)
    surface.present(ctx, frame.palette)
  }
}
