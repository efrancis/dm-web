import type { IndexedBitmap } from '../data/graphicsDat.ts'
import { ST_PALETTE } from '../ui/graphicsData.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Expand a 3-bit ST channel (0-7) to 8 bits. */
const channel = (v: number) => Math.round((v * 255) / 7)

/** CSS colour for a palette index. */
export function paletteColor(index: number): string {
  const rgb = ST_PALETTE[index]
  return `rgb(${channel((rgb >> 8) & 7)},${channel((rgb >> 4) & 7)},${channel(rgb & 7)})`
}

export interface BitmapRenderOptions {
  /** Palette index drawn as fully transparent. */
  transparent?: number
  /**
   * Bitmap-local inclusive box whose palette indices are XORed with `mask`.
   * Mirrors F006_MAIN_HighlightScreenBox, which inverts one bitplane.
   */
  xor?: { x1: number; x2: number; y1: number; y2: number; mask: number }
  /**
   * Overwrite every other pixel (checkerboard, where x + y is even) with this
   * palette index: F136_VIDEO_ShadeScreenBox's MASK0x8000_SHADE fill.
   */
  shade?: number
}

/** Rasterise an indexed bitmap with the ST palette into a reusable canvas. */
export function bitmapToCanvas(bmp: IndexedBitmap, opts: BitmapRenderOptions = {}): OffscreenCanvas {
  const canvas = new OffscreenCanvas(bmp.width, bmp.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Offscreen 2D canvas context unavailable')
  const image = ctx.createImageData(bmp.width, bmp.height)
  const { transparent, xor, shade } = opts

  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) {
      let index = bmp.pixels[y * bmp.width + x]
      if (xor && x >= xor.x1 && x <= xor.x2 && y >= xor.y1 && y <= xor.y2) index ^= xor.mask
      if (shade !== undefined && ((x + y) & 1) === 0) index = shade
      if (index === transparent) continue // ImageData starts fully transparent.
      const rgb = ST_PALETTE[index]
      const i = (y * bmp.width + x) * 4
      image.data[i] = channel((rgb >> 8) & 7)
      image.data[i + 1] = channel((rgb >> 4) & 7)
      image.data[i + 2] = channel(rgb & 7)
      image.data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}

/** Fill an inclusive box with a palette colour (F135_VIDEO_FillBox). */
export function fillBox(ctx: Ctx2D, x1: number, x2: number, y1: number, y2: number, color: number): void {
  ctx.fillStyle = paletteColor(color)
  ctx.fillRect(x1, y1, x2 - x1 + 1, y2 - y1 + 1)
}

/** 24-bit RGB of each palette index as bitmapToCanvas writes it, for reading pixels back. */
const PALETTE_RGB = ST_PALETTE.map((rgb) => (channel((rgb >> 8) & 7) << 16) | (channel((rgb >> 4) & 7) << 8) | channel(rgb & 7))

/**
 * F006_MAIN_HighlightScreenBox on what is already drawn: XOR the palette
 * index of every pixel in the inclusive box with `mask` (4 = bitplane 2,
 * which swaps black and cyan). Pixels that aren't palette colours are left
 * alone.
 */
export function highlightScreenBox(ctx: Ctx2D, x1: number, x2: number, y1: number, y2: number, mask = 4): void {
  const image = ctx.getImageData(x1, y1, x2 - x1 + 1, y2 - y1 + 1)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    const index = PALETTE_RGB.indexOf((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
    if (index === -1) continue
    const rgb = PALETTE_RGB[index ^ mask]
    data[i] = rgb >> 16
    data[i + 1] = (rgb >> 8) & 0xff
    data[i + 2] = rgb & 0xff
  }
  ctx.putImageData(image, x1, y1)
}
