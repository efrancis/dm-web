import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import type { A36MData } from '../data/a36m.ts'
import type { Party } from '../dungeon/party.ts'
import { type Area, CHARACTER_WIDTH, type Surface, amigaRgb } from '../render/surface.ts'
import { INTERFACE_PALETTE, TEXTS } from '../data/tables.ts'
import { getSkillLevel } from '../party/champion.ts'
import { MouseButton, type PointerInput } from './input.ts'
import { FADE_STEPS, fadeStep } from '../render/fade.ts'
import { VERTICAL_BLANK_HZ } from '../core/tickEngine.ts'
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../core/constants.ts'

/**
 * Port of F0444_STARTEND_Endgame for a dead party (ENDGAME.C). The party
 * screams; 240 vertical blanks later the screen fades to black and
 * shows THE END, white on dark blue. After 300 more, if the game was saved
 * or loaded (G0524_B_RestartGameAllowed), RESTART THIS GAME and QUIT wait
 * 900 vertical blanks for a click (F1011_). Then the credits fade in; a
 * key or click there brings THE END and the two buttons back
 * (CHANGE7_37_IMPROVEMENT), or quits (F0666_endgame) when there is no game
 * to restart. Quitting goes back to the welcome page.
 */

/** C005_GRAPHIC_CREDITS, C006_GRAPHIC_THE_END. */
const Graphic = { Credits: 5, TheEnd: 6, ChampionPortraits: 26, ChampionMirror: 346 } as const
/** C412 / C416_ZONE_ENDGAME_CHAMPION_MIRROR_0 / PORTRAIT_0. */
const ZONE_CHAMPION_MIRROR = 412
const ZONE_CHAMPION_PORTRAIT = 416
/** M100 / M101 of a champion portrait in graphic 26 (8 to a row). */
const PORTRAIT_WIDTH = 32
const PORTRAIT_HEIGHT = 29
/** G2014_ai_SkillLevelNames (levels 2-16) and G2015_ai_BaseSkillNames: text indices. */
const SKILL_LEVEL_NAMES = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]
const BASE_SKILL_NAMES = [0, 1, 3, 2]
/** G3088_aui_Palette_TopAndBottomScreen: the won screen's palette. */
const PALETTE_INTERFACE = amigaRgb(INTERFACE_PALETTE)
/** C005_ZONE_SCREEN_CENTERED_DIALOG, C437_ZONE_ENDGAME_RESTART_THIS_GAME, C438_ZONE_ENDGAME_QUIT. */
const ZONE_SCREEN_CENTERED_DIALOG = 5
const ZONE_RESTART_THIS_GAME = 437
const ZONE_QUIT = 438
/** DEFS.H C77_RESTART_THIS_GAME, C103_QUIT. */
const TEXT_RESTART_THIS_GAME = 77
const TEXT_QUIT = 103
/** F1011_: the box around a button's text (G3043_ + G3045_, G3044_ + G3046_), then its inner black part (G3045_, G3046_). */
const BUTTON_MARGIN = 5
const BUTTON_BORDER = 2
const Color = { Black: 0, DarkGray: 1, Cyan: 4, Flesh: 10, Gold: 9, DarkestGray: 12, LightestGray: 13 } as const
/** F0444: how long the restart buttons wait for a click. */
const RESTART_CHOICE_VERTICAL_BLANKS = 900
/** F0022_MAIN_Delay counts in vertical blanks. */
const SCREAM_DELAY_VERTICAL_BLANKS = 240
const THE_END_DELAY_VERTICAL_BLANKS = 300
const VERTICAL_BLANK_MS = 1000 / VERTICAL_BLANK_HZ
/** M501_RGB_DARK_BLUE, M509_RGB_WHITE. */
const RGB_DARK_BLUE = 0x004
const RGB_WHITE = 0xfff
/** F0645's text height. */
const TEXT_HEIGHT = 5
/** G3161_ac_Buffer724Bytes->_aui_Palette_0x188: all black. */
const PALETTE_BLACK = amigaRgb(new Array<number>(16).fill(0))
/** L1421_aui_Palette_DarkBlue. */
const PALETTE_DARK_BLUE = amigaRgb(new Array<number>(16).fill(RGB_DARK_BLUE))
/** L1419_aui_Palette: dark blue, with THE END's colour 15 white. */
const PALETTE_THE_END = amigaRgb([...new Array<number>(15).fill(RGB_DARK_BLUE), RGB_WHITE])
/** M503_RGB_PINK. With the restart buttons, colour 1 (their frames) is pink and colour 4 (their text) white. */
const RGB_PINK = 0x86f
const PALETTE_RESTART = amigaRgb([RGB_DARK_BLUE, RGB_PINK, RGB_DARK_BLUE, RGB_DARK_BLUE, RGB_WHITE, ...new Array<number>(10).fill(RGB_DARK_BLUE), RGB_WHITE])
/** G0019_aui_Graphic562_Palette_Credits. */
const PALETTE_CREDITS = amigaRgb([0x006, 0x0aa, 0xff6, 0x840, 0xff8, 0x000, 0x080, 0xa00, 0xc84, 0xffa, 0xf84, 0xfc0, 0xfa0, 0x000, 0x620, 0xffc])

type Phase =
  | { readonly kind: 'scream' }
  /** The game screen fading to black (its two palettes, top/bottom and middle). */
  | { readonly kind: 'fadeOutGame' }
  | { readonly kind: 'fade'; readonly from: Uint32Array; readonly to: Uint32Array; readonly image: 'won' | 'theEnd' | 'credits' }
  /** The game is won: the champions in their mirrors, until a key or click. */
  | { readonly kind: 'won' }
  /** THE END shown, waiting `delay` vertical blanks (300 the first time, none after the credits). */
  | { readonly kind: 'theEnd'; readonly delay: number }
  | { readonly kind: 'restartChoice' }
  /** RESTART THIS GAME was clicked; the game checks and loads the saved game. */
  | { readonly kind: 'restarting' }
  | { readonly kind: 'credits' }

/** What restarting needs from the game: whether it may, and doing it (false if the saved game can't be used). */
export interface EndgameRestart {
  readonly allowed: () => boolean
  readonly restart: () => Promise<boolean>
}

export class Endgame {
  private phase: Phase | null = null
  /** Time spent in the current phase. */
  private elapsedMs = 0
  private readonly surface: Surface
  private readonly data: A36MData
  private readonly party: Party
  private readonly quit: () => void
  private readonly restart: EndgameRestart
  /** The restart buttons' boxes, as F1011_ drew them. */
  private readonly buttons: (Area | null)[] = [null, null]

  constructor(data: A36MData, party: Party, input: PointerInput, quit: () => void, restart: EndgameRestart) {
    this.data = data
    this.party = party
    this.quit = quit
    this.restart = restart
    this.surface = data.surface(SCREEN_WIDTH, SCREEN_HEIGHT)
    // F0444 removes every input list; only G0446's restart buttons take clicks.
    input.addExclusiveMode(() => this.active)
    const choices = [() => this.restartGame(), () => this.quit()]
    choices.forEach((onPress, i) => {
      const buttons = this.buttons
      input.addRegion(
        {
          get box() {
            const b = buttons[i] ?? { x: -1, y: -1, width: 0, height: 0 }
            return { x1: b.x, x2: b.x + b.width - 1, y1: b.y, y2: b.y + b.height - 1 }
          },
          buttons: MouseButton.Left,
          enabled: () => this.phase?.kind === 'restartChoice',
          onPress,
        },
        true,
      )
    })
    // F0712_AnyKeyboardOrMouseInput, once the credits show.
    for (const type of ['keydown', 'pointerdown'] as const) {
      window.addEventListener(type, () => {
        if (this.phase?.kind === 'won') {
          this.enter({ kind: 'fade', from: PALETTE_INTERFACE, to: PALETTE_BLACK, image: 'won' })
          return
        }
        if (this.phase?.kind !== 'credits') return
        if (this.restart.allowed()) this.enter({ kind: 'fade', from: PALETTE_DARK_BLUE, to: PALETTE_THE_END, image: 'theEnd' })
        else this.quit()
      })
    }
  }

  /** Whether RESTART THIS GAME is being processed: the game may show a dialog on the screen meanwhile. */
  get restarting(): boolean {
    return this.phase?.kind === 'restarting'
  }

  /** C215_COMMAND_RESTART_GAME: load the saved game, or carry on to the credits if it can't be. */
  private restartGame(): void {
    this.enter({ kind: 'restarting' })
    void this.restart.restart().then((restarted) => {
      if (!restarted) this.enter({ kind: 'fade', from: PALETTE_RESTART, to: PALETTE_DARK_BLUE, image: 'theEnd' })
    })
  }

  /** F0444 hides the pointer (M522) but shows it (M523) while the restart buttons wait for a click. */
  get showsPointer(): boolean {
    return this.phase?.kind === 'restartChoice'
  }

  /** Whether the endgame has begun: the game takes no more input. */
  get active(): boolean {
    return this.phase !== null
  }

  /** Whether the endgame draws the whole screen (from the fade to black on). */
  get ownsScreen(): boolean {
    return this.phase !== null && this.phase.kind !== 'scream' && this.phase.kind !== 'fadeOutGame' && this.phase.kind !== 'restarting'
  }

  /**
   * F0444 with P0856_B_DoNotDrawCreditsOnly: for a dead party the scream;
   * once the game is won (G0302_B_GameWon), straight to the fade.
   */
  start(): void {
    if (this.phase) return
    const { party } = this
    if (party.gameWon) {
      this.enter({ kind: 'fadeOutGame' })
      return
    }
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
        if (verticalBlanks < FADE_STEPS) break
        if (this.party.gameWon) this.enter({ kind: 'fade', from: PALETTE_BLACK, to: PALETTE_INTERFACE, image: 'won' })
        else this.enter({ kind: 'fade', from: PALETTE_BLACK, to: PALETTE_THE_END, image: 'theEnd' })
        break
      case 'fade':
        if (verticalBlanks < FADE_STEPS) break
        // The won screen fades in and waits; faded out, THE END follows as for a dead party.
        if (phase.image === 'won') {
          this.enter(phase.to === PALETTE_INTERFACE ? { kind: 'won' } : { kind: 'fade', from: PALETTE_BLACK, to: PALETTE_THE_END, image: 'theEnd' })
          break
        }
        if (phase.image === 'credits') this.enter({ kind: 'credits' })
        // The first time THE END waits 300 vertical blanks; back from the credits it doesn't (CHANGE7_37).
        else if (phase.to === PALETTE_THE_END) this.enter({ kind: 'theEnd', delay: phase.from === PALETTE_BLACK ? THE_END_DELAY_VERTICAL_BLANKS : 0 })
        // Fading THE END out to dark blue, then the credits fade in.
        else this.enter({ kind: 'fade', from: PALETTE_DARK_BLUE, to: PALETTE_CREDITS, image: 'credits' })
        break
      case 'theEnd':
        if (verticalBlanks < phase.delay) break
        if (this.restart.allowed()) this.enter({ kind: 'restartChoice' })
        else this.enter({ kind: 'fade', from: PALETTE_THE_END, to: PALETTE_DARK_BLUE, image: 'theEnd' })
        break
      case 'restartChoice':
        if (verticalBlanks >= RESTART_CHOICE_VERTICAL_BLANKS) this.enter({ kind: 'fade', from: PALETTE_RESTART, to: PALETTE_DARK_BLUE, image: 'theEnd' })
        break
      case 'credits':
      case 'won':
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
    if (phase.kind === 'won' || (phase.kind === 'fade' && phase.image === 'won')) {
      this.drawWonScreen()
      palette = phase.kind === 'fade' ? fadeStep(phase.from, phase.to, this.fadeStepIndex()) : PALETTE_INTERFACE
    } else if (phase.kind === 'credits' || (phase.kind === 'fade' && phase.image === 'credits')) {
      // F0466_EXPAND_GraphicToBitmap: the credits cover the screen.
      surface.blit(data.bitmap(Graphic.Credits), { x: 0, y: 0, width: SCREEN_WIDTH, height: SCREEN_HEIGHT })
      palette = phase.kind === 'fade' ? fadeStep(phase.from, phase.to, this.fadeStepIndex()) : PALETTE_CREDITS
    } else {
      // M518_FillScreenBlack, then THE END in the middle.
      surface.blitZone(data.bitmap(Graphic.TheEnd), ZONE_SCREEN_CENTERED_DIALOG)
      palette = phase.kind === 'fade' ? fadeStep(phase.from, phase.to, this.fadeStepIndex()) : PALETTE_THE_END
      if (phase.kind === 'restartChoice') {
        this.buttons[0] = this.drawButton(ZONE_RESTART_THIS_GAME, TEXTS[TEXT_RESTART_THIS_GAME])
        this.buttons[1] = this.drawButton(ZONE_QUIT, TEXTS[TEXT_QUIT])
        palette = fadeStep(PALETTE_THE_END, PALETTE_RESTART, this.fadeStepIndex())
      }
    }
    surface.present(ctx, palette)
  }

  /**
   * F0444's won screen: each champion in a Hall of Champions mirror, with
   * their name and title in gold and their base skill levels (without
   * object modifiers or recent practice) below, in the scroll font (F0443).
   */
  private drawWonScreen(): void {
    const { surface, data, party } = this
    surface.pixels.fill(Color.DarkestGray)
    const print = (x: number, y: number, color: number, text: string) =>
      surface.print(x, y, color, Color.DarkestGray, [...text].map((c) => (c >= 'A' && c <= 'Z' ? String.fromCharCode(c.charCodeAt(0) - 64) : c)).join(''))
    party.champions.forEach((champion, index) => {
      let y = index * 48
      surface.blitZone(data.bitmap(Graphic.ChampionMirror), ZONE_CHAMPION_MIRROR + index, Color.Flesh)
      const p = champion.portraitIndex
      surface.blitZone(data.bitmap(Graphic.ChampionPortraits), ZONE_CHAMPION_PORTRAIT + index, Color.DarkGray, (p & 7) * PORTRAIT_WIDTH, (p >> 3) * PORTRAIT_HEIGHT, PORTRAIT_WIDTH, PORTRAIT_HEIGHT)
      print(87, (y += 14), Color.Gold, champion.name)
      const separator = ',;-'.includes(champion.title[0]) ? 0 : CHARACTER_WIDTH
      print(87 + CHARACTER_WIDTH * champion.name.length + separator, y++, Color.Gold, champion.title)
      for (let skill = 0; skill <= 3; skill++) {
        const level = Math.min(16, getSkillLevel(champion, skill, true, true))
        if (level === 1) continue
        print(105, (y += 8), Color.LightestGray, `${TEXTS[SKILL_LEVEL_NAMES[level - 2]]} ${TEXTS[BASE_SKILL_NAMES[skill]]}`)
      }
    })
  }

  /** F1011_: the text in a black box framed in colour 1. Returns the box. */
  private drawButton(zone: number, text: string): Area | null {
    const { surface } = this
    const z = surface.layout.resolve(zone, text.length * CHARACTER_WIDTH - 1, TEXT_HEIGHT)
    if (!z) return null
    const frame = { x: z.x - BUTTON_MARGIN, y: z.y - BUTTON_MARGIN, width: z.width + BUTTON_MARGIN * 2, height: z.height + BUTTON_MARGIN * 2 }
    surface.fill(frame, Color.DarkGray)
    const box = { x: frame.x + BUTTON_BORDER, y: frame.y + BUTTON_BORDER, width: frame.width - BUTTON_BORDER * 2, height: frame.height - BUTTON_BORDER * 2 }
    surface.fill(box, Color.Black)
    surface.printZone(zone, Color.Cyan, Color.Black, text)
    return box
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
