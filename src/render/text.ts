import { extraGraphic } from '../data/graphics.ts'
import { paletteColor } from './bitmap.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

const GLYPH_WIDTH = 5
const GLYPH_HEIGHT = 6
/** Each character cell is the 5-pixel glyph plus 1 pixel of spacing. */
export const CHAR_ADVANCE = 6
/** C557_GRAPHIC_FONT is 128 character columns of 8 pixels; a glyph is the 5 pixels from column 3. */
const FONT_COLUMN_WIDTH = 8
const GLYPH_FIRST_PIXEL = 3
const FONT_INK = 15
/**
 * The 3.6 texts' codes for characters this ST font has elsewhere
 * (G0255 expands the escapes for ? and ! to x and y, 3.6 font codes).
 */
const ST_FONT_CODES: Readonly<Record<string, string>> = { x: '?', y: '!' }

/**
 * Port of F040_TEXT_Print with DM's 5x6 interface font (graphic #557).
 * `y` is the baseline as DM passes it: the glyph's top row is y - 4. Each
 * glyph's 5x6 cell is filled with `background` first (the spacing column
 * is left untouched, as in the original).
 */
export function drawText(ctx: Ctx2D, x: number, y: number, color: number, background: number, text: string): void {
  const top = y - 4
  const fg = paletteColor(color)
  const bg = paletteColor(background)
  const font = extraGraphic('font')
  for (let i = 0; i < text.length; i++) {
    const code = (ST_FONT_CODES[text[i]] ?? text[i]).charCodeAt(0) & 0x7f
    const left = x + i * CHAR_ADVANCE
    ctx.fillStyle = bg
    ctx.fillRect(left, top, GLYPH_WIDTH, GLYPH_HEIGHT)
    ctx.fillStyle = fg
    for (let row = 0; row < GLYPH_HEIGHT; row++) {
      const rowStart = row * font.width + code * FONT_COLUMN_WIDTH + GLYPH_FIRST_PIXEL
      for (let col = 0; col < GLYPH_WIDTH; col++) {
        if (font.pixels[rowStart + col] === FONT_INK) ctx.fillRect(left + col, top + row, 1, 1)
      }
    }
  }
}

/** F288_CHAMPION_GetStringFromInteger with padding: right-aligned in `width` characters. */
export function padNumber(value: number, width: number): string {
  return String(value).padStart(width, ' ')
}
