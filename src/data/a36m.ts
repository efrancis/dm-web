/**
 * The Amiga DM 3.6 (A36M) data the 3.6 renderer works from, loaded from
 * public/a36m/ (tools/export-a36m.ts): Graphics.DAT itself, decoded in the
 * browser with GraphicsDat, and its layout graphic #696.
 */

import { GraphicsDat, type IndexedBitmap, flipHorizontal } from './graphicsDat.ts'
import { ZoneLayout } from './zoneLayout.ts'

/** C696_GRAPHIC_LAYOUT. */
const LAYOUT_GRAPHIC = 696

export class A36MData {
  readonly dat: GraphicsDat
  readonly layout: ZoneLayout
  private readonly bitmaps = new Map<number, IndexedBitmap>()
  private readonly flipped = new Map<number, IndexedBitmap>()

  constructor(bytes: Uint8Array) {
    this.dat = new GraphicsDat(bytes)
    if (this.dat.format !== 1) throw new Error('Not an Amiga 3.x GRAPHICS.DAT')
    this.layout = new ZoneLayout(this.dat.raw(LAYOUT_GRAPHIC))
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

  /** Bitmap graphic `index`, decoded once (F489_MEMORY_GetNativeBitmapOrGraphic). */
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
   * bitmap and then shifts it by 16 - (width & 15) (F1000, F105, F791), which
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
