import type { TickEngine } from '../core/tickEngine.ts'
import { CHAR_ADVANCE, drawText } from '../render/text.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

const ROW_COUNT = 4
/** Row r's text baseline is at y = 177 + 7r (F046), across the full screen width. */
const FIRST_ROW_Y = 177
const ROW_SPACING = 7
const COLUMN_COUNT = 53
/** F046: a row is cleared 70 ticks after the last text printed on it. */
const ROW_EXPIRATION_TICKS = 70
const COLOR_BLACK = 0

interface Segment {
  readonly color: number
  readonly text: string
}

interface Row {
  readonly segments: Segment[]
  expirationTime: number
}

/**
 * The four-line message area at the bottom of the screen (TEXT.C F043-F051).
 * New rows scroll in from the bottom; rows clear themselves when they expire.
 * Word wrapping is not implemented: text past column 53 is cut off.
 */
export class MessageArea {
  private readonly engine: TickEngine
  private rows: (Row | null)[] = new Array(ROW_COUNT).fill(null)
  private cursorRow = 0
  private cursorColumn = 0

  constructor(engine: TickEngine) {
    this.engine = engine
  }

  /** F051_TEXT_MESSAGEAREA_PrintLineFeed. */
  printLineFeed(): void {
    this.printMessage(COLOR_BLACK, '\n')
  }

  /** F047_TEXT_MESSAGEAREA_PrintMessage: '\n' starts a new row, except at the very top. */
  printMessage(color: number, text: string): void {
    for (const [i, part] of text.split('\n').entries()) {
      if (i > 0 && (this.cursorColumn !== 0 || this.cursorRow !== 0)) {
        this.cursorColumn = 0
        this.createNewRow()
      }
      if (part) this.printString(color, part)
    }
  }

  draw(ctx: Ctx2D): void {
    this.clearExpiredRows()
    this.rows.forEach((row, r) => {
      let column = 0
      for (const { color, text } of row?.segments ?? []) {
        const visible = text.slice(0, Math.max(0, COLUMN_COUNT - column))
        drawText(ctx, column * CHAR_ADVANCE, FIRST_ROW_Y + r * ROW_SPACING, color, COLOR_BLACK, visible)
        column += text.length
      }
    })
  }

  /** F045_TEXT_MESSAGEAREA_CreateNewRow: move down a row, scrolling up when on the last one. */
  private createNewRow(): void {
    if (this.cursorRow === ROW_COUNT - 1) {
      this.rows = [...this.rows.slice(1), null]
    } else {
      this.cursorRow++
    }
  }

  /** F046_TEXT_MESSAGEAREA_PrintString. */
  private printString(color: number, text: string): void {
    const row = (this.rows[this.cursorRow] ??= { segments: [], expirationTime: 0 })
    row.segments.push({ color, text })
    row.expirationTime = this.engine.gameTime + ROW_EXPIRATION_TICKS
    this.cursorColumn += text.length
  }

  /** F044_TEXT_MESSAGEAREA_ClearExpiredRows. */
  private clearExpiredRows(): void {
    this.rows = this.rows.map((row) => (row && row.expirationTime <= this.engine.gameTime ? null : row))
  }
}
