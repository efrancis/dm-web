/**
 * The Amiga DM 3.6 (A36M) graphics the game draws with, loaded from
 * public/a36m/ (tools/export-a36m.ts): Graphics.DAT itself, decoded in the
 * browser with GraphicsDat, its layout graphic #696 and its font.
 */

import { Surface } from '../render/surface.ts'
import { GraphicsDat, type IndexedBitmap, crop, flipHorizontal } from './graphicsDat.ts'
import { ZoneLayout } from './zoneLayout.ts'

/** C696_GRAPHIC_LAYOUT. */
const LAYOUT_GRAPHIC = 696
/** M653_GRAPHIC_FONT: 1 bit per pixel, 6 rows of 128 bytes. */
const FONT_GRAPHIC = 695
/** C042_GRAPHIC_OBJECT_ICONS_000_TO_031: 7 graphics of 32 icons, 16 per row (G0026). */
const FIRST_OBJECT_ICONS_GRAPHIC = 42
const OBJECT_ICON_SIZE = 16

/** Font rows, 1 byte per character each; G0255 turns '!' and '?' in messages and scrolls into 'y' and 'x'. */
const FONT_ROWS = 6
const FONT_ROW_BYTES = 128
const EXCLAMATION_MARK = '!'.charCodeAt(0)
const EXCLAMATION_MARK_ESCAPE = 'y'.charCodeAt(0)

/**
 * The font with an exclamation mark at 'y'. 3.6's messages and scrolls
 * write '!' as 'y' (G0255, where the font has '?' at 'x'), but in this
 * Graphics.DAT the 'y' glyph is blank, so 3.6 shows nothing there. A
 * deliberate fix (not 3.6): when 'y' is blank it gets the font's own '!'.
 */
function withExclamationMark(font: Uint8Array): Uint8Array {
  const rows = Array.from({ length: FONT_ROWS }, (_, row) => row * FONT_ROW_BYTES)
  if (rows.some((row) => font[row + EXCLAMATION_MARK_ESCAPE])) return font
  const fixed = font.slice()
  for (const row of rows) fixed[row + EXCLAMATION_MARK_ESCAPE] = font[row + EXCLAMATION_MARK]
  return fixed
}

export class A36MData {
  readonly dat: GraphicsDat
  readonly layout: ZoneLayout
  /** G0357_puc_InterfaceAndScrollsFont. */
  readonly font: Uint8Array
  private readonly icons = new Map<number, IndexedBitmap>()
  private readonly bitmaps = new Map<number, IndexedBitmap>()
  private readonly flipped = new Map<number, IndexedBitmap>()

  constructor(bytes: Uint8Array) {
    this.dat = new GraphicsDat(bytes)
    this.layout = new ZoneLayout(this.dat.raw(LAYOUT_GRAPHIC))
    this.font = withExclamationMark(this.dat.raw(FONT_GRAPHIC))
  }

  /** A surface to draw on with this layout and font (the screen, the viewport). */
  surface(width: number, height: number, pixels?: Uint8Array): Surface {
    return new Surface(this.layout, this.font, width, height, pixels)
  }

  /** F0036_OBJECT_ExtractIconFromBitmap: the 16 x 16 icon `icon`. */
  objectIcon(icon: number): IndexedBitmap {
    let bitmap = this.icons.get(icon)
    if (!bitmap) {
      const local = icon & 31
      bitmap = crop(this.bitmap(FIRST_OBJECT_ICONS_GRAPHIC + (icon >> 5)), (local & 15) * OBJECT_ICON_SIZE, (local >> 4) * OBJECT_ICON_SIZE, OBJECT_ICON_SIZE, OBJECT_ICON_SIZE)
      this.icons.set(icon, bitmap)
    }
    return bitmap
  }

  /** Load public/a36m/Graphics.DAT, or null if it hasn't been exported. */
  static async load(baseUrl = './a36m/'): Promise<A36MData | null> {
    try {
      const response = await fetch(`${baseUrl}Graphics.DAT`)
      if (!response.ok) return null
      return new A36MData(new Uint8Array(await response.arrayBuffer()))
    } catch {
      return null
    }
  }

  /** Bitmap graphic `index`, decoded once (F0489_MEMORY_GetNativeBitmapOrGraphic). */
  bitmap(index: number): IndexedBitmap {
    let bitmap = this.bitmaps.get(index)
    if (!bitmap) {
      bitmap = this.dat.bitmap(index)
      this.bitmaps.set(index, bitmap)
    }
    return bitmap
  }

  /**
   * Graphic `index` mirrored left to right. 3.x flips the 16-pixel padded
   * bitmap and then shifts it by 16 - (width & 15) (F1000, F0105, F0791), which
   * comes to the plain mirror image of the unpadded bitmap used here.
   */
  flippedBitmap(index: number): IndexedBitmap {
    let bitmap = this.flipped.get(index)
    if (!bitmap) {
      bitmap = flipHorizontal(this.bitmap(index))
      this.flipped.set(index, bitmap)
    }
    return bitmap
  }
}
