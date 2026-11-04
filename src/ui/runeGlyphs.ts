import { FIRST_SYMBOL_CHARACTER } from '../magic/runes.ts'
import { paletteColor } from '../render/bitmap.ts'
import { drawText } from '../render/text.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * Draws rune glyphs. Swap implementations to change the art without
 * touching the spell area: positions are given as the glyph's centre pixel,
 * and `size` is the box the glyph should fill (renderers with fixed-size
 * art may ignore it).
 */
export interface RuneGlyphRenderer {
  readonly name: string
  draw(ctx: Ctx2D, rune: number, centerX: number, centerY: number, size: number, color: number): void
}

/** A stroke is a polyline on a 5x5 grid (0-4 each way, y down); one point is a dot. */
type Stroke = readonly (readonly [number, number])[]

const box: Stroke = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]]

/**
 * Vector approximations of the runes, traced from their 5x5 glyphs in the
 * interface font (graphic #557, characters 96-119), so they read the same
 * at the original size and scale cleanly when drawn larger.
 */
const RUNE_STROKES: readonly (readonly Stroke[])[] = [
  /* LO   */ [[[2, 0], [0, 2], [2, 4]], [[4, 1], [3, 2], [4, 3]]],
  /* UM   */ [box],
  /* ON   */ [[[0, 1], [4, 1]], [[0, 3], [4, 3]]],
  /* EE   */ [[[2, 0], [4, 2], [2, 4], [0, 2], [2, 0]]],
  /* PAL  */ [[[0, 0], [1, 0], [2, 1], [2, 3], [1, 4], [0, 4]], [[2, 2], [4, 2]]],
  /* MON  */ [[[4, 0], [4, 4], [0, 4], [4, 0]]],
  /* YA   */ [box, [[2, 0], [2, 4]], [[0, 2], [4, 2]]],
  /* VI   */ [[[0, 1], [1, 0], [2, 0], [3, 1], [4, 0]], [[0, 4], [1, 3], [2, 3], [3, 4], [4, 3]]],
  /* OH   */ [[[2, 0]], [[0, 2]], [[4, 2]], [[2, 4]]],
  /* FUL  */ [[[1, 0], [0, 1], [0, 4]], [[0, 3], [1, 3], [4, 0]], [[4, 0], [4, 3], [3, 4]]],
  /* DES  */ [[[1, 0], [2, 1], [1, 2], [0, 1], [1, 0]], [[0, 4], [4, 4]]],
  /* ZO   */ [[[1, 0], [3, 0], [4, 1], [3, 2], [1, 2], [0, 1], [1, 0]], [[2, 0], [2, 2]], [[1, 2], [2, 4], [3, 2]]],
  /* VEN  */ [[[0, 0], [4, 0], [0, 4], [4, 4], [0, 0]]],
  /* EW   */ [[[0, 1], [0, 0], [2, 0], [2, 4], [4, 4], [4, 2], [2, 2]]],
  /* KATH */ [[[0, 0], [4, 0], [4, 4]], [[0, 2], [2, 2], [2, 4]], [[0, 4]]],
  /* IR   */ [[[4, 0], [2, 0], [1, 1], [1, 2], [3, 2]], [[1, 2], [0, 3], [1, 4], [2, 4]]],
  /* BRO  */ [[[0, 0], [3, 0], [4, 1], [4, 2]], [[0, 2], [0, 3], [1, 4], [4, 4]]],
  /* GOR  */ [[[2, 0], [4, 2], [0, 2], [2, 4]]],
  /* KU   */ [[[4, 0], [0, 4]], [[0, 2], [2, 4]]],
  /* ROS  */ [[[2, 0]], [[0, 2], [0, 3], [1, 4], [3, 4], [4, 3], [4, 2]]],
  /* DAIN */ [[[1, 0], [2, 1], [2, 2], [1, 3], [1, 4]], [[2, 2], [3, 2], [4, 3]], [[4, 0]]],
  /* NETA */ [[[2, 0], [2, 4]], [[0, 1], [4, 1]], [[1, 4], [3, 4]]],
  /* RA   */ [[[0, 0], [4, 4]], [[4, 0], [0, 4]], [[2, 0], [2, 4]], [[0, 2], [4, 2]]],
  /* SAR  */ [[[0, 0], [0, 1], [1, 2], [3, 2], [4, 1], [4, 0]], [[0, 3], [1, 4], [3, 4], [4, 3]]],
]

/** Bresenham line, one fillRect per pixel so the result stays crisp. */
function plotLine(ctx: Ctx2D, x0: number, y0: number, x1: number, y1: number): void {
  const dx = Math.abs(x1 - x0)
  const dy = -Math.abs(y1 - y0)
  const sx = x0 < x1 ? 1 : -1
  const sy = y0 < y1 ? 1 : -1
  let err = dx + dy
  for (;;) {
    ctx.fillRect(x0, y0, 1, 1)
    if (x0 === x1 && y0 === y1) return
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      x0 += sx
    }
    if (e2 <= dx) {
      err += dx
      y0 += sy
    }
  }
}

/** Placeholder art: RUNE_STROKES rasterised at any size (5 reproduces the font). */
export const VECTOR_RUNE_GLYPHS: RuneGlyphRenderer = {
  name: 'vector',
  draw(ctx, rune, centerX, centerY, size, color) {
    const left = centerX - (size >> 1)
    const top = centerY - (size >> 1)
    const at = (g: number) => Math.round((g * (size - 1)) / 4)
    ctx.fillStyle = paletteColor(color)
    for (const stroke of RUNE_STROKES[rune]) {
      for (let i = 0; i < stroke.length; i++) {
        const [x0, y0] = stroke[i]
        const [x1, y1] = stroke[Math.min(i + 1, stroke.length - 1)]
        plotLine(ctx, left + at(x0), top + at(y0), left + at(x1), top + at(y1))
      }
    }
  },
}

/**
 * DM's own glyphs: the rune characters of the interface font, printed as
 * text on black like F392/F397/F398 do. Always 5x5; `size` is ignored.
 */
export const FONT_RUNE_GLYPHS: RuneGlyphRenderer = {
  name: 'font',
  draw(ctx, rune, centerX, centerY, _size, color) {
    // drawText takes the baseline, 4 rows below the glyph's top.
    drawText(ctx, centerX - 2, centerY - 2 + 4, color, 0, String.fromCharCode(FIRST_SYMBOL_CHARACTER + rune))
  },
}
