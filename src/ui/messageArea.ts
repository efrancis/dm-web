import type { TickEngine } from '../core/tickEngine.ts'
import type { A36MData } from '../data/a36m.ts'
import { CHARACTER_WIDTH, type Surface } from '../render/surface.ts'

/** C015_ZONE_MESSAGE_AREA. */
const ZONE_MESSAGE_AREA = 15
/** M532_MESSAGE_AREA_ROW_COUNT, G2088_C7_TextLineHeight, G2083_C6_ (the rows a cleared row fills). */
const ROW_COUNT = 4
const LINE_HEIGHT = 7
const ROW_CLEAR_HEIGHT = 6
/** G2092_MessageAreaWidth. */
const WIDTH = 320
/** F0046: a row is cleared 70 ticks after the last text printed on it. */
const ROW_EXPIRATION_TICKS = 70
/** F0047: the rest of a line too long for its row goes on the next row, this many pixels in. */
const WRAP_INDENT = 12
const COLOR_BLACK = 0

/**
 * The four-line message area at the bottom of the screen (TEXT.C
 * F0042-F0051), kept in its own bitmap like the screen region it is. New
 * rows scroll in from the bottom (at once, not a pixel row per vertical
 * blank); rows clear themselves when they expire.
 */
export class MessageArea {
  private readonly engine: TickEngine
  private readonly screen: Surface
  private readonly rows: Surface
  /** G0360_al_MessageAreaRowExpirationTime (-1: nothing to clear). */
  private readonly expiration = new Array<number>(ROW_COUNT).fill(-1)
  /** G0358_i_MessageAreaCursorRow and G0359_i_MessageAreaCursorColumn (in pixels). */
  private cursorRow = ROW_COUNT - 1
  private cursorColumn = 0

  constructor(engine: TickEngine, screen: Surface, data: A36MData) {
    this.engine = engine
    this.screen = screen
    this.rows = data.surface(WIDTH, ROW_COUNT * LINE_HEIGHT)
  }

  /** F0051_TEXT_MESSAGEAREA_PrintLineFeed. */
  printLineFeed(): void {
    this.printMessage(COLOR_BLACK, '\n')
  }

  /**
   * F0047_TEXT_MESSAGEAREA_PrintMessage: '\n' starts a new row; text that
   * doesn't fit is split at its last space that does (F0646) and goes on
   * indented on the next row.
   */
  printMessage(color: number, text: string): void {
    let index = 0
    while (index < text.length) {
      const { part, width, next } = largestPrintableSubstring(text, index, WIDTH - this.cursorColumn)
      index = next
      if (text[index] === '\n') {
        this.createNewRow()
        this.printString(color, part)
        this.cursorColumn = 0
        index++
        continue
      }
      if (index < text.length) {
        this.printString(color, part)
        this.createNewRow()
        this.cursorColumn = WRAP_INDENT
        continue
      }
      this.printString(color, part)
      this.cursorColumn += width
    }
  }

  draw(): void {
    this.clearExpiredRows()
    const zone = this.screen.zone(ZONE_MESSAGE_AREA)
    if (zone) this.screen.blit(this.rows, zone)
  }

  /** F0043_TEXT_MESSAGEAREA_ClearAllRows: blank, the cursor at the start of the last row. */
  clearAllRows(): void {
    this.rows.pixels.fill(COLOR_BLACK)
    this.cursorRow = ROW_COUNT - 1
    this.cursorColumn = 0
    this.expiration.fill(-1)
  }

  /** F0045_TEXT_MESSAGEAREA_CreateNewRow: move down a row, scrolling up when on the last one. */
  private createNewRow(): void {
    if (this.cursorRow === ROW_COUNT - 1) {
      const { pixels } = this.rows
      pixels.copyWithin(0, LINE_HEIGHT * WIDTH)
      pixels.fill(COLOR_BLACK, (ROW_COUNT - 1) * LINE_HEIGHT * WIDTH)
      this.expiration.copyWithin(0, 1)
      this.expiration[ROW_COUNT - 1] = -1
    } else {
      this.cursorRow++
    }
  }

  /** F0046_TEXT_MESSAGEAREA_PrintString. */
  private printString(color: number, text: string): void {
    this.rows.print(this.cursorColumn, this.cursorRow * LINE_HEIGHT + ROW_CLEAR_HEIGHT - 2, color, COLOR_BLACK, text)
    this.expiration[this.cursorRow] = this.engine.gameTime + ROW_EXPIRATION_TICKS
  }

  /** F0044_TEXT_MESSAGEAREA_ClearExpiredRows. */
  private clearExpiredRows(): void {
    this.expiration.forEach((time, row) => {
      if (time === -1 || time > this.engine.gameTime) return
      this.rows.fill({ x: 0, y: row * LINE_HEIGHT, width: WIDTH, height: ROW_CLEAR_HEIGHT }, COLOR_BLACK)
      this.expiration[row] = -1
    })
  }
}

/**
 * F0646_GetLargestPrintableSubString: the characters from `index` up to the
 * next '\n' or the end that fit in `width` pixels, cut back to the last
 * space if they don't all fit. `next` is where the rest starts.
 */
function largestPrintableSubstring(text: string, index: number, width: number): { part: string; width: number; next: number } {
  let part = ''
  let used = 0
  let space: { at: number; length: number; width: number } | null = null
  for (;;) {
    if (index >= text.length || text[index] === '\n') return { part, width: used, next: index }
    if (text[index] === ' ') space = { at: index, length: part.length, width: used }
    if (used + CHARACTER_WIDTH >= width) break
    used += CHARACTER_WIDTH
    part += text[index++]
  }
  if (space) return { part: part.slice(0, space.length), width: space.width, next: space.at + 1 }
  return { part, width: used, next: index }
}
