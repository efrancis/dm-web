/**
 * An indexed bitmap the game draws into the Amiga 3.6 way: the screen
 * (G0348_Bitmap_Screen, 320 x 200) or the viewport (G0296_puc_Bitmap_Viewport,
 * 224 x 136, where the inventory is drawn too). Positions come from the
 * zones of the layout graphic; zones of graphics drawn in the viewport are
 * viewport-relative. Colours are palette indices until present().
 */

import type { Box } from '../core/geometry.ts'
import type { IndexedBitmap } from '../data/graphicsDat.ts'
import type { ZoneLayout } from '../data/zoneLayout.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** CM1_COLOR_NO_TRANSPARENCY. */
export const NO_TRANSPARENCY = -1

/** A zone as ReDMCSB's XYZ arrays hold it: left, top, width, height. */
export interface Area {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** G2087_C6_TextCharacterWidth: each character is a 5-pixel glyph and a pixel of spacing. */
export const CHARACTER_WIDTH = 6
/** The 5 x 6 glyph of character c is in column c of the font's 6 rows of 128 bytes, from bit 4 (pixel 3). */
const GLYPH_WIDTH = 5
const GLYPH_HEIGHT = 6
const GLYPH_FIRST_PIXEL = 3

export const areaToBox = (a: Area): Box => ({ x1: a.x, x2: a.x + a.width - 1, y1: a.y, y2: a.y + a.height - 1 })

export class Surface {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8Array
  readonly layout: ZoneLayout
  private readonly font: Uint8Array

  constructor(layout: ZoneLayout, font: Uint8Array, width: number, height: number, pixels: Uint8Array = new Uint8Array(width * height)) {
    this.layout = layout
    this.font = font
    this.width = width
    this.height = height
    this.pixels = pixels
  }

  /** F0638_GetZone: the zone sized like the box it sits in (mouse boxes, fills, text areas). */
  zone(zoneIndex: number): Area | null {
    return this.layout.zone(zoneIndex)
  }

  /** F0135_VIDEO_FillBox / F0732_FillScreenArea. */
  fill(area: Area | null, color: number): void {
    if (!area) return
    const x1 = Math.max(0, area.x)
    const x2 = Math.min(this.width, area.x + area.width)
    for (let y = Math.max(0, area.y); y < Math.min(this.height, area.y + area.height); y++) this.pixels.fill(color, y * this.width + x1, y * this.width + x2)
  }

  /** F0733_FillZoneByIndex. */
  fillZone(zoneIndex: number, color: number): void {
    this.fill(this.zone(zoneIndex), color)
  }

  /**
   * F0132_VIDEO_Blit: the `area.width` x `area.height` of `bitmap` from
   * (sourceX, sourceY) to `area`, skipping the transparent colour.
   */
  blit(bitmap: IndexedBitmap, area: Area, sourceX = 0, sourceY = 0, transparent = NO_TRANSPARENCY): void {
    for (let dy = 0; dy < area.height; dy++) {
      const y = area.y + dy
      const sy = sourceY + dy
      if (y < 0 || y >= this.height || sy < 0 || sy >= bitmap.height) continue
      for (let dx = 0; dx < area.width; dx++) {
        const x = area.x + dx
        const sx = sourceX + dx
        if (x < 0 || x >= this.width || sx < 0 || sx >= bitmap.width) continue
        const color = bitmap.pixels[sy * bitmap.width + sx]
        if (color !== transparent) this.pixels[y * this.width + x] = color
      }
    }
  }

  /**
   * F0021_MAIN_BlitToScreen / F0660: `bitmap` (or its `width` x `height`
   * part at `sourceX`, `sourceY`) placed in a zone by F0635. Returns where
   * it went.
   */
  blitZone(bitmap: IndexedBitmap, zoneIndex: number, transparent = NO_TRANSPARENCY, sourceX = 0, sourceY = 0, width = 0, height = 0): Area | null {
    const z = this.layout.resolve(zoneIndex, bitmap.width, bitmap.height, width, height)
    if (!z) return null
    this.blit(bitmap, z, sourceX + z.sourceX, sourceY + z.sourceY, transparent)
    return z
  }

  /**
   * F0644_PrintTextAlt: `text` with the glyph tops 4 rows above `y`, each
   * 5 x 6 glyph cell filled with `background` first (the spacing column is
   * left alone).
   */
  print(x: number, y: number, color: number, background: number, text: string): void {
    const top = y - 4
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i) & 0x7f
      const left = x + i * CHARACTER_WIDTH
      for (let row = 0; row < GLYPH_HEIGHT; row++) {
        const py = top + row
        if (py < 0 || py >= this.height) continue
        const bits = this.font[row * 128 + code]
        for (let col = 0; col < GLYPH_WIDTH; col++) {
          const px = left + col
          if (px < 0 || px >= this.width) continue
          this.pixels[py * this.width + px] = (bits >> (7 - GLYPH_FIRST_PIXEL - col)) & 1 ? color : background
        }
      }
    }
  }

  /**
   * F0040_TEXT_Print / F0650 / F0648: `text` placed in a zone by F0635 as a
   * box of its size (F0645: 6 pixels per character less the last spacing,
   * 5 rows), printed from the box's bottom left.
   */
  printZone(zoneIndex: number, color: number, background: number, text: string): Area | null {
    if (!text) return null
    const z = this.layout.resolve(zoneIndex, 0, 0, text.length * CHARACTER_WIDTH - 1, GLYPH_HEIGHT - 1)
    if (!z) return null
    this.print(z.x, z.y + z.height - 1, color, background, text)
    return z
  }

  /** F0006_MAIN_HighlightScreenBox: XOR the colours in an area (4 swaps black and cyan). */
  xor(area: Area | null, mask: number): void {
    if (!area) return
    for (let y = Math.max(0, area.y); y < Math.min(this.height, area.y + area.height); y++) {
      for (let x = Math.max(0, area.x); x < Math.min(this.width, area.x + area.width); x++) this.pixels[y * this.width + x] ^= mask
    }
  }

  /** F0662_ApplyPaletteChanges on an area: each pixel's colour becomes `changes[colour]`. */
  remap(area: Area | null, changes: readonly number[]): void {
    if (!area) return
    for (let y = Math.max(0, area.y); y < Math.min(this.height, area.y + area.height); y++) {
      for (let x = Math.max(0, area.x); x < Math.min(this.width, area.x + area.width); x++) this.pixels[y * this.width + x] = changes[this.pixels[y * this.width + x]]
    }
  }

  /** F0136_VIDEO_HatchScreenBox: every other pixel (x + y even) set to `color`. */
  shade(area: Area | null, color: number): void {
    if (!area) return
    for (let y = Math.max(0, area.y); y < Math.min(this.height, area.y + area.height); y++) {
      for (let x = Math.max(0, area.x); x < Math.min(this.width, area.x + area.width); x++) if (!((x + y) & 1)) this.pixels[y * this.width + x] = color
    }
  }

  /**
   * Show rows [y1, y2) on the canvas with a palette of 24-bit colours (the
   * Amiga screen has a palette for its top and bottom and one for its
   * middle, the copper switching between them).
   */
  present(ctx: Ctx2D, palette: Uint32Array, y1 = 0, y2 = this.height, image = ctx.createImageData(this.width, y2 - y1)): void {
    const out = image.data
    for (let i = 0, p = y1 * this.width; p < y2 * this.width; i += 4, p++) {
      const rgb = palette[this.pixels[p]]
      out[i] = rgb >> 16
      out[i + 1] = (rgb >> 8) & 0xff
      out[i + 2] = rgb & 0xff
      out[i + 3] = 255
    }
    ctx.putImageData(image, 0, y1)
  }
}

/** Amiga $0RGB (4 bits per channel) to 24-bit RGB. */
export const amigaRgb = (palette: readonly number[]) => Uint32Array.from(palette, (c) => ((((c >> 8) & 15) * 17) << 16) | ((((c >> 4) & 15) * 17) << 8) | ((c & 15) * 17))
