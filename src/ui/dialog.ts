import type { A36MData } from '../data/a36m.ts'
import { type Area, CHARACTER_WIDTH, NO_TRANSPARENCY, type Surface } from '../render/surface.ts'
import { MouseButton, type PointerInput } from './input.ts'

/**
 * The 3.6 dialog box (DIALOG.C F0427_DIALOG_Draw, F0424_DIALOG_GetChoice):
 * graphic #0 with up to two messages and 1 to 4 choice buttons, patched
 * for the number of choices. In the game it takes the place of the dungeon
 * view (dialog set 0); before the game starts it is centered on a black
 * screen (dialog set 1). While it is open nothing else takes input and
 * the game stands still. ask() resolves with the choice clicked (1-4).
 */

/** C000_GRAPHIC_DIALOG_BOX. */
const GRAPHIC_DIALOG_BOX = 0
/** C450_ZONE_DIALOG_VERSION .. C471_ZONE_DIALOG (viewport-relative). */
const Zone = {
  Version: 450,
  Patch1Choice: 451,
  Patch2Choices: 452,
  Patch4Choices: 453,
  BottomButton: 456,
  TopButton: 457,
  TopLeftButton: 458,
  TopRightButton: 459,
  BottomLeftButton: 460,
  BottomRightButton: 461,
  BottomChoice: 462,
  TopChoice: 463,
  TopLeftChoice: 464,
  TopRightChoice: 465,
  BottomLeftChoice: 466,
  BottomRightChoice: 467,
  MessagesFor1Choice: 469,
  Messages: 471,
} as const
/** G2002_NegativeBitmaps 53-55 (M621-M623): the part of the dialog graphic each patch copies. */
const PATCH_SOURCES: Record<number, { x: number; y: number; width: number; height: number; zone: number }> = {
  1: { x: 0, y: 14, width: 0, height: 75, zone: Zone.Patch1Choice },
  2: { x: 102, y: 52, width: 21, height: 37, zone: Zone.Patch2Choices },
  4: { x: 102, y: 99, width: 21, height: 36, zone: Zone.Patch4Choices },
}
/** Label and button zones by choice count (F0427, G0471-G0478). */
const LAYOUT: Record<number, { labels: number[]; buttons: number[] }> = {
  1: { labels: [Zone.BottomChoice], buttons: [Zone.BottomButton] },
  2: { labels: [Zone.TopChoice, Zone.BottomChoice], buttons: [Zone.TopButton, Zone.BottomButton] },
  3: { labels: [Zone.TopChoice, Zone.BottomLeftChoice, Zone.BottomRightChoice], buttons: [Zone.TopButton, Zone.BottomLeftButton, Zone.BottomRightButton] },
  4: {
    labels: [Zone.TopLeftChoice, Zone.TopRightChoice, Zone.BottomLeftChoice, Zone.BottomRightChoice],
    buttons: [Zone.TopLeftButton, Zone.TopRightButton, Zone.BottomLeftButton, Zone.BottomRightButton],
  },
}
const Color = { Black: 0, DarkGray: 1, LightGray: 2, LightBrown: 5, Gold: 9, Yellow: 11, DarkestGray: 12, LightestGray: 13 } as const
/** G2064_: message 1 is yellow, message 2 gold. */
const MESSAGE_COLORS = [Color.Yellow, Color.Gold]
/** G2083_C6_, G2084_C1_, G2085_, G2086_C1_, G2088_C7_TextLineHeight; F0645's text height. */
const TEXT_TOP = 6
const WORD_SPACING = 1
const LINE_SPACING = 1
const HEIGHT_ADJUST = 1
const TEXT_LINE_HEIGHT = 7
const TEXT_HEIGHT = 5
/** F0022_MAIN_Delay(5): how long a clicked button shows pressed, in ms. */
const PRESSED_MS = 100

export type DialogPlacement = 'viewport' | 'screen'

export interface DialogContent {
  readonly message1?: string | null
  readonly message2?: string | null
  /** Up to 4 labels; none for a message the player can't answer (laid out as one empty choice, as F0427 does). */
  readonly choices: readonly string[]
}

/** F0645: 6 pixels per character less the last spacing. */
const textWidth = (text: string) => (text ? text.length * CHARACTER_WIDTH - 1 : 0)

export class Dialog {
  /** The dialog as drawn (224 x 136, like the viewport). */
  readonly bitmap: Surface
  private readonly data: A36MData
  private content: DialogContent | null = null
  private placement: DialogPlacement = 'viewport'
  private resolve: ((choice: number) => void) | null = null
  private pressedButton: number | null = null

  constructor(data: A36MData, input: PointerInput, screen: Surface) {
    this.data = data
    const graphic = data.bitmap(GRAPHIC_DIALOG_BOX)
    this.bitmap = data.surface(graphic.width, graphic.height)
    // G0480: the buttons are the only input while a dialog is waiting for a choice.
    input.addExclusiveMode(() => this.isOpen)
    for (let count = 1; count <= 4; count++) {
      LAYOUT[count].buttons.forEach((zone, i) => {
        const box = () => {
          const z = this.bitmap.zone(zone)!
          const origin = this.origin(screen)
          return { x1: origin.x + z.x, x2: origin.x + z.x + z.width - 1, y1: origin.y + z.y, y2: origin.y + z.y + z.height - 1 }
        }
        input.addRegion(
          {
            get box() {
              return box()
            },
            buttons: MouseButton.Left,
            enabled: () => this.waiting && this.content!.choices.length === count,
            onPress: () => this.choose(i + 1),
          },
          true,
        )
      })
    }
  }

  /** Whether a dialog is shown (waiting for a choice or showing a message). */
  get isOpen(): boolean {
    return this.content !== null
  }

  get isInViewport(): boolean {
    return this.placement === 'viewport'
  }

  private get waiting(): boolean {
    return this.resolve !== null && this.pressedButton === null
  }

  /** F0427 then F0424: show the dialog and wait for a choice. */
  ask(content: DialogContent, placement: DialogPlacement = 'viewport'): Promise<number> {
    this.show(content, placement)
    return new Promise((resolve) => (this.resolve = resolve))
  }

  /** F0427 alone: a dialog without waiting (e.g. "SAVING GAME . . ."), until close() or the next ask(). */
  show(content: DialogContent, placement: DialogPlacement = 'viewport'): void {
    this.content = content
    this.placement = placement
    this.pressedButton = null
    this.resolve = null
    this.drawDialog()
  }

  close(): void {
    this.content = null
    this.resolve = null
  }

  /** The keyboard: with a single choice, Return picks it (F0424). */
  pressReturn(): void {
    if (this.waiting && this.content!.choices.length === 1) this.choose(1)
  }

  /** Where the dialog is on the screen: the viewport, or the screen's centered dialog zone (F0600). */
  origin(screen: Surface): { x: number; y: number } {
    const zone = this.placement === 'viewport' ? screen.zone(7) : screen.layout.resolve(5, this.bitmap.width, this.bitmap.height)
    return zone ? { x: zone.x, y: zone.y } : { x: 0, y: 0 }
  }

  private choose(choice: number): void {
    const resolve = this.resolve
    if (!resolve || !this.content) return
    // F0424: the button shows pressed for a moment, then released.
    const button = this.bitmap.zone(LAYOUT[this.content.choices.length].buttons[choice - 1])!
    this.pressedButton = choice
    this.drawPressed(button)
    setTimeout(() => {
      this.drawReleased(button)
      this.pressedButton = null
      this.resolve = null
      resolve(choice)
    }, PRESSED_MS)
  }

  private drawDialog(): void {
    const { bitmap, data } = this
    const content = this.content!
    const graphic = data.bitmap(GRAPHIC_DIALOG_BOX)
    bitmap.blit(graphic, { x: 0, y: 0, width: graphic.width, height: graphic.height })
    bitmap.printZone(Zone.Version, Color.LightGray, Color.DarkGray, 'V3.6')
    const count = Math.max(1, content.choices.length)
    const patch = PATCH_SOURCES[count]
    if (patch) {
      const width = patch.width || graphic.width
      const area = bitmap.layout.resolve(patch.zone, width, patch.height)
      if (area) bitmap.blit(graphic, { x: area.x, y: area.y, width, height: patch.height }, patch.x, patch.y, NO_TRANSPARENCY)
    }
    LAYOUT[count].labels.forEach((zone, i) => bitmap.printZone(zone, Color.Gold, Color.LightBrown, content.choices[i] ?? ''))
    this.drawMessages(count === 1 ? Zone.MessagesFor1Choice : Zone.Messages)
  }

  /** F0427's messages: centered in the zone, each on one line or, if too wide, two (F0646). */
  private drawMessages(zoneIndex: number): void {
    const { bitmap } = this
    const zone = bitmap.zone(zoneIndex)
    if (!zone) return
    const messages = [this.content!.message1 ?? null, this.content!.message2 ?? null]
    const lineCounts = messages.map((m): number => (m ? (textWidth(m) <= zone.width - (zone.width >> 3) ? 1 : 2) : 0))
    let y = lineCounts.reduce((sum, lines) => sum + lines * (TEXT_HEIGHT + LINE_SPACING * 2 - HEIGHT_ADJUST + 1), 0)
    if (!y) return
    y = zone.y + ((zone.height - (y - LINE_SPACING * 2)) >> 1) + TEXT_TOP - 1
    messages.forEach((message, i) => {
      if (!message) return
      let rest = message
      if (lineCounts[i] === 2) {
        const full = textWidth(message)
        const first = largestPrintablePrefix(message, Math.min(zone.width, full - (full >> 3)))
        bitmap.print((bitmap.width - textWidth(first)) >> 1, y, MESSAGE_COLORS[i], Color.LightBrown, first)
        y += TEXT_LINE_HEIGHT + LINE_SPACING
        rest = message.slice(first.length + WORD_SPACING)
      }
      bitmap.print((bitmap.width - textWidth(rest)) >> 1, y, MESSAGE_COLORS[i], Color.LightBrown, rest)
      y += TEXT_LINE_HEIGHT + LINE_SPACING
    })
  }

  /** F0424's pressed button: its frame drawn sunken. */
  private drawPressed(button: Area): void {
    const z = { x: button.x - 3, y: button.y - 2, width: button.width + 6, height: button.height + 5 }
    const fill = (x: number, y: number, width: number, height: number, color: number) => this.bitmap.fill({ x, y, width, height }, color)
    fill(z.x + 1, z.y, z.width - 1, 1, Color.LightBrown)
    fill(z.x + z.width - 1, z.y, 1, z.height - 1, Color.Black)
    fill(z.x - 1, z.y + z.height - 2, z.width + 1, 2, Color.Black)
    fill(z.x, z.y, 1, z.height - 2, Color.LightBrown)
    fill(z.x - 1, z.y + z.height + 1, z.width + 3, 1, Color.LightestGray)
    fill(z.x + z.width + 2, z.y - 1, 1, z.height + 3, Color.LightestGray)
  }

  /** F0424's released button. */
  private drawReleased(button: Area): void {
    const z = { x: button.x - 3, y: button.y - 2, width: button.width + 6, height: button.height + 5 }
    const fill = (x: number, y: number, width: number, height: number, color: number) => this.bitmap.fill({ x, y, width, height }, color)
    fill(z.x + 2, z.y + 1, z.width - 3, 1, Color.LightBrown)
    fill(z.x + 1, z.y, 1, z.height - 2, Color.LightBrown)
    fill(z.x + z.width - 2, z.y, 1, z.height - 2, Color.DarkestGray)
    fill(z.x, z.y + z.height - 3, z.width - 1, 1, Color.DarkestGray)
    fill(z.x, z.y + z.height, z.width + 1, 1, Color.DarkGray)
    fill(z.x + z.width + 1, z.y, 1, z.height + 1, Color.DarkGray)
  }
}

/** F0646_GetLargestPrintableSubString: the longest run of whole words that fits in `width`. */
function largestPrintablePrefix(text: string, width: number): string {
  let fit = ''
  for (let i = text.indexOf(' '); i !== -1; i = text.indexOf(' ', i + 1)) {
    const candidate = text.slice(0, i)
    if (textWidth(candidate) > width) break
    fit = candidate
  }
  return fit || text
}
