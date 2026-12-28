import { Sound, startSoundAtVolume } from '../audio/sound.ts'
import { VERTICAL_BLANK_HZ } from '../core/tickEngine.ts'
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../core/constants.ts'
import type { A36MData } from '../data/a36m.ts'
import { ENTRANCE_VIEW, buildEntranceMicroDungeon } from '../dungeon/mockMap.ts'
import type { ViewportA36M } from '../render/a36m/viewport.ts'
import { FADE_STEPS, fadeStep } from '../render/fade.ts'
import { type Surface, amigaRgb } from '../render/surface.ts'
import { MouseButton, type PointerInput } from './input.ts'

/**
 * The entrance (ENTRANCE.C F0441_STARTEND_ProcessEntrance): the dungeon's
 * closed doors on graphic #4, with ENTER (or Return), RESUME and CREDITS.
 * The button chosen shows pressed with a click; ENTER then opens the doors
 * onto a little corridor (F0438, the doors rattling as they slide apart)
 * and the new game begins; RESUME loads the saved game. QUIT went back to
 * the Amiga's Workbench (C216_COMMAND_QUIT, F0666_endgame); here it goes
 * back to the welcome page.
 */

/** C002 / C003_GRAPHIC_ENTRANCE_LEFT / RIGHT_DOOR, C004_GRAPHIC_ENTRANCE, C005_GRAPHIC_CREDITS, C011_GRAPHIC_ENTRANCE_BUTTONS. */
const Graphic = { LeftDoor: 2, RightDoor: 3, Entrance: 4, Credits: 5, Buttons: 11 } as const
/** C407 / C409 / C411 / C434 buttons; C427 / C429 where the animated area is and its size; C430-C432 doors and view in it; C435 + choice the pressed button. */
const Zone = { Enter: 407, Resume: 409, Credits: 411, Quit: 434, AnimationArea: 427, AnimationAreaSize: 429, LeftDoor: 430, RightDoor: 431, View: 432, PressedButton: 435 } as const
/** G2347_ / G2348_: a pressed button image; G2349_: pixels the doors move per step. */
const BUTTON_WIDTH = 14
const BUTTON_HEIGHT = 13
const DOOR_STEP = 2
/** F0438: a step every 2 vertical blanks, the rattle every 40; F0441 waits 20 after the click; credits stay 1800. */
const VERTICAL_BLANKS_PER_STEP = 2
const VERTICAL_BLANKS_PER_RATTLE = 40
const VERTICAL_BLANKS_AFTER_CLICK = 20
const CREDITS_VERTICAL_BLANKS = 1800
const VERTICAL_BLANK_MS = 1000 / VERTICAL_BLANK_HZ
/** G3077_s_EntranceSoundVolume. */
const ENTRANCE_SOUND_VOLUME = { left: 64, right: 64 }
/** G0020_aui_Graphic562_Palette_Entrance, G0019_aui_Graphic562_Palette_Credits. */
const PALETTE_ENTRANCE = amigaRgb([0x000, 0x666, 0x888, 0x840, 0xca8, 0x0c0, 0x080, 0x0a0, 0x864, 0xf00, 0xa86, 0x642, 0x444, 0xaaa, 0x620, 0xfff])
const PALETTE_CREDITS = amigaRgb([0x006, 0x0aa, 0xff6, 0x840, 0xff8, 0x000, 0x080, 0xa00, 0xc84, 0xffa, 0xf84, 0xfc0, 0xfa0, 0x000, 0x620, 0xffc])
const PALETTE_BLACK = amigaRgb(new Array<number>(16).fill(0))

export type EntranceChoice = 'enter' | 'resume'

type Phase = 'hidden' | 'waiting' | 'pressed' | 'opening' | 'credits'

export class Entrance {
  private phase: Phase = 'hidden'
  private choice: EntranceChoice = 'enter'
  /** Time in the current phase, and since the screen last faded in. */
  private elapsedMs = 0
  private fadeMs = 0
  private steps = 0
  private rattles = 0
  private readonly surface: Surface
  private readonly data: A36MData
  private readonly viewport: ViewportA36M
  private readonly onChoice: (choice: EntranceChoice) => void

  constructor(data: A36MData, viewport: ViewportA36M, input: PointerInput, onChoice: (choice: EntranceChoice) => void, quit: () => void) {
    this.data = data
    this.viewport = viewport
    this.onChoice = onChoice
    this.surface = data.surface(SCREEN_WIDTH, SCREEN_HEIGHT)
    // G0445_as_Graphic561_PrimaryMouseInput_Entrance: the only input on the entrance.
    input.addExclusiveMode(() => this.phase !== 'hidden')
    const button = (zone: number, onPress: () => void) => {
      const z = this.surface.zone(zone)
      if (!z) return
      const box = { x1: z.x, x2: z.x + z.width - 1, y1: z.y, y2: z.y + z.height - 1 }
      input.addRegion({ box, buttons: MouseButton.Left, enabled: () => this.phase === 'waiting', onPress }, true)
    }
    button(Zone.Enter, () => this.press('enter'))
    button(Zone.Resume, () => this.press('resume'))
    // C216_COMMAND_QUIT: no pressed button, no sound.
    button(Zone.Quit, quit)
    button(Zone.Credits, () => this.enter('credits'))
    // F0442: any key or click leaves the credits.
    for (const type of ['keydown', 'pointerdown'] as const) {
      window.addEventListener(type, () => {
        if (this.phase === 'credits' && this.elapsedMs > 0) this.show()
      })
    }
  }

  /** Whether the entrance has the screen. */
  get isShown(): boolean {
    return this.phase !== 'hidden'
  }

  /** F0439_STARTEND_DrawEntrance: the closed doors, fading in. */
  show(): void {
    this.steps = 0
    this.rattles = 0
    this.fadeMs = 0
    this.enter('waiting')
  }

  hide(): void {
    this.phase = 'hidden'
  }

  /** C200_COMMAND_ENTRANCE_ENTER_DUNGEON (also Return). */
  pressReturn(): void {
    if (this.phase === 'waiting') this.press('enter')
  }

  private press(choice: EntranceChoice): void {
    this.choice = choice
    startSoundAtVolume(Sound.Switch, ENTRANCE_SOUND_VOLUME)
    this.enter('pressed')
  }

  private enter(phase: Phase): void {
    this.phase = phase
    this.elapsedMs = 0
    if (phase === 'credits') this.fadeMs = 0
  }

  frame(dtMs: number): void {
    if (this.phase === 'hidden') return
    this.elapsedMs += dtMs
    this.fadeMs += dtMs
    const verticalBlanks = this.elapsedMs / VERTICAL_BLANK_MS
    switch (this.phase) {
      case 'pressed':
        if (verticalBlanks < VERTICAL_BLANKS_AFTER_CLICK) break
        if (this.choice === 'resume') {
          this.hide()
          this.onChoice('resume')
        } else {
          this.enter('opening')
        }
        break
      case 'opening': {
        if (verticalBlanks >= this.rattles * VERTICAL_BLANKS_PER_RATTLE) {
          startSoundAtVolume(Sound.DoorRattleEntrance, ENTRANCE_SOUND_VOLUME)
          this.rattles++
        }
        this.steps = Math.floor(verticalBlanks / VERTICAL_BLANKS_PER_STEP) + 1
        const doorWidth = Math.max(this.data.bitmap(Graphic.LeftDoor).width, this.data.bitmap(Graphic.RightDoor).width)
        if (this.steps * DOOR_STEP >= doorWidth) {
          this.hide()
          this.onChoice('enter')
        }
        break
      }
      case 'credits':
        if (verticalBlanks >= CREDITS_VERTICAL_BLANKS) this.show()
        break
    }
  }

  draw(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D): void {
    if (this.phase === 'hidden') return
    const { surface, data } = this
    const fade = Math.min(FADE_STEPS, Math.floor(this.fadeMs / VERTICAL_BLANK_MS) + 1)
    if (this.phase === 'credits') {
      surface.blit(data.bitmap(Graphic.Credits), { x: 0, y: 0, width: SCREEN_WIDTH, height: SCREEN_HEIGHT })
      surface.present(ctx, fadeStep(PALETTE_BLACK, PALETTE_CREDITS, fade))
      return
    }
    surface.blit(data.bitmap(Graphic.Entrance), { x: 0, y: 0, width: SCREEN_WIDTH, height: SCREEN_HEIGHT })
    // G2222: where F0788 places the animation bitmap (C429's size) on the screen.
    const size = surface.zone(Zone.AnimationAreaSize)
    const area = surface.layout.resolve(Zone.AnimationArea, size?.width ?? 0, size?.height ?? 0) ?? { x: 0, y: 0 }
    const place = (zone: number, width: number, height: number) => {
      const z = surface.layout.resolve(zone, width, height)
      return z ? { x: area.x + z.x, y: area.y + z.y, width: z.width, height: z.height } : null
    }
    if (this.phase === 'opening') {
      // F0797: the corridor behind the doors.
      this.viewport.draw(buildEntranceMicroDungeon(), { ...ENTRANCE_VIEW, thievesEyeCount: 0, scents: [], firstScentIndex: 0, lastScentIndex: 0 }, {
        paletteIndex: 0,
        gameTime: 0,
        ceilingPitAt: () => false,
        floorItemsAt: () => [],
        groupAt: () => undefined,
        creatureOrdinalInCell: () => 0,
        projectiles: [],
        explosions: [],
      })
      const view = place(Zone.View, 224, 136)
      if (view) surface.blit({ width: 224, height: 136, pixels: this.viewport.pixels }, view)
    }
    const shift = this.steps * DOOR_STEP
    const left = data.bitmap(Graphic.LeftDoor)
    const leftArea = place(Zone.LeftDoor, left.width, left.height)
    if (leftArea && left.width - shift > 0) surface.blit(left, { ...leftArea, width: left.width - shift }, shift, 0)
    const right = data.bitmap(Graphic.RightDoor)
    const rightArea = place(Zone.RightDoor, right.width, right.height)
    if (rightArea && right.width - shift > 0) surface.blit(right, { ...rightArea, x: rightArea.x + shift, width: right.width - shift }, 0, 0)
    if (this.phase === 'pressed') {
      const mode = this.choice === 'enter' ? 0 : 1
      const z = surface.layout.resolve(Zone.PressedButton + mode, BUTTON_WIDTH, BUTTON_HEIGHT, BUTTON_WIDTH, BUTTON_HEIGHT)
      if (z) surface.blit(data.bitmap(Graphic.Buttons), { x: z.x, y: z.y, width: BUTTON_WIDTH, height: BUTTON_HEIGHT }, 0, BUTTON_HEIGHT * mode)
    }
    surface.present(ctx, this.phase === 'waiting' ? fadeStep(PALETTE_BLACK, PALETTE_ENTRANCE, fade) : PALETTE_ENTRANCE)
  }
}
