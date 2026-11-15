/**
 * The Amiga DM 3.6 (A36M) graphics and sounds the game uses, loaded from
 * public/a36m/ (tools/export-a36m.ts): every graphic of Graphics.DAT as a
 * PNG (graphics/NNN.png, described by graphics.json), the font (font.png),
 * the layout graphic #696 (layout.bin) and the sounds (sounds/NNN.wav).
 *
 * Higher-resolution graphics: a PNG may be replaced by a larger one with
 * the same aspect (an upscale, or redrawn art), indexed or truecolour. Its
 * colours are matched to the graphic's palette (graphics.json, palettes.json),
 * so the light levels and colour changes keep working. The game still draws
 * at the Amiga's 320 x 200, so bitmap() gives a copy shrunk to the size in
 * graphics.json; fullResolution() keeps the PNG's own pixels for drawing
 * at a higher resolution.
 */

import { Surface } from '../render/surface.ts'
import { SOUNDS } from './tables.ts'
import { type IndexedBitmap, crop, flipHorizontal, shrinkBitmap } from './graphicsDat.ts'
import { type GraphicEntry, type PalettesJson, entryColors } from './graphicsManifest.ts'
import { decodePng } from './png.ts'
import { ZoneLayout } from './zoneLayout.ts'

/** C042_GRAPHIC_OBJECT_ICONS_000_TO_031: 7 graphics of 32 icons, 16 per row (G0026). */
const FIRST_OBJECT_ICONS_GRAPHIC = 42
const OBJECT_ICON_SIZE = 16

/** M653_GRAPHIC_FONT as font.png: 128 glyph cells of 8 x 6 pixels side by side, ink 1 on 0. */
const FONT_ROWS = 6
const FONT_ROW_BYTES = 128
const FONT_ENTRY: GraphicEntry = { graphic: 695, kind: 'font', width: FONT_ROW_BYTES * 8, height: FONT_ROWS, palette: 'interface', transparent: 0 }
const FONT_COLORS = ['#000000', '#ffffff']
const EXCLAMATION_MARK = '!'.charCodeAt(0)
const EXCLAMATION_MARK_ESCAPE = 'y'.charCodeAt(0)

/** A graphic as its PNG has it, `scale` PNG pixels per game pixel (1 for the exported PNGs). */
export interface FullResolutionBitmap {
  readonly bitmap: IndexedBitmap
  readonly scale: number
}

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

/** The font as G0357 holds it: 6 rows of 128 bytes, a byte per character, bit 7 leftmost. */
function packFont(font: IndexedBitmap): Uint8Array {
  const bytes = new Uint8Array(FONT_ROWS * FONT_ROW_BYTES)
  font.pixels.forEach((c, i) => {
    if (c) bytes[i >> 3] |= 0x80 >> (i & 7)
  })
  return bytes
}

const rgbOf = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)] as const

/**
 * The PNG's pixels as indices of the graphic's 16 colours: an index whose
 * PLTE colour is the expected one stays as it is (several indices can have
 * the same colour); any other colour becomes the nearest of the 16, and
 * pixels less than half opaque the graphic's transparent colour.
 */
async function toIndexed(bytes: Uint8Array, entry: GraphicEntry, colors: readonly string[]): Promise<IndexedBitmap> {
  const png = await decodePng(bytes)
  const expected = colors.map(rgbOf)
  const cache = new Map<number, number>()
  const nearest = (r: number, g: number, b: number, a: number): number => {
    if (a < 128 && entry.transparent !== undefined) return entry.transparent
    const key = (r << 16) | (g << 8) | b
    let best = cache.get(key)
    if (best === undefined) {
      let bestDistance = Infinity
      expected.forEach(([er, eg, eb], i) => {
        const d = (r - er) ** 2 + (g - eg) ** 2 + (b - eb) ** 2
        if (d < bestDistance) [best, bestDistance] = [i, d]
      })
      cache.set(key, best!)
    }
    return best!
  }
  let pixels: Uint8Array
  if (png.kind === 'indexed') {
    const table = Array.from({ length: 256 }, (_, i) => {
      const [r, g, b] = png.palette.subarray(i * 3, i * 3 + 3)
      const e = expected[i]
      if (e && e[0] === r && e[1] === g && e[2] === b && (png.alpha[i] >= 128 || i === entry.transparent)) return i
      return nearest(r ?? 0, g ?? 0, b ?? 0, png.alpha[i])
    })
    pixels = png.indices.map((i) => table[i])
  } else {
    pixels = new Uint8Array(png.width * png.height)
    for (let i = 0; i < pixels.length; i++) pixels[i] = nearest(png.rgba[i * 4], png.rgba[i * 4 + 1], png.rgba[i * 4 + 2], png.rgba[i * 4 + 3])
  }
  return { width: png.width, height: png.height, pixels }
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return new Uint8Array(await response.arrayBuffer())
}

export class A36MData {
  readonly layout: ZoneLayout
  /** G0357_puc_InterfaceAndScrollsFont. */
  readonly font: Uint8Array
  /** The WAV files of SOUNDS, by sound index (null where there is none). */
  readonly sounds: readonly (ArrayBuffer | null)[]
  private readonly graphics: ReadonlyMap<number, FullResolutionBitmap>
  private readonly icons = new Map<number, IndexedBitmap>()
  private readonly bitmaps = new Map<number, IndexedBitmap>()
  private readonly flipped = new Map<number, IndexedBitmap>()

  constructor(graphics: ReadonlyMap<number, FullResolutionBitmap>, layout: Uint8Array, font: Uint8Array, sounds: readonly (ArrayBuffer | null)[]) {
    this.graphics = graphics
    this.layout = new ZoneLayout(layout)
    this.font = withExclamationMark(font)
    this.sounds = sounds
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

  /** Load everything from public/a36m/ (throws if a file is missing: run npm run export-a36m). */
  static async load(baseUrl = './a36m/'): Promise<A36MData> {
    const json = async <T>(name: string): Promise<T> => JSON.parse(new TextDecoder().decode(await fetchBytes(`${baseUrl}${name}`))) as T
    const [entries, palettes] = await Promise.all([json<GraphicEntry[]>('graphics.json'), json<PalettesJson>('palettes.json')])
    const load = async (entry: GraphicEntry, file: string, colors: readonly string[]): Promise<[number, FullResolutionBitmap]> => {
      const bitmap = await toIndexed(await fetchBytes(`${baseUrl}${file}`), entry, colors)
      const scale = bitmap.width / entry.width
      if (Math.abs(bitmap.height / entry.height - scale) > 0.02 * scale) console.warn(`${file} is ${bitmap.width} x ${bitmap.height}, not the aspect of ${entry.width} x ${entry.height}`)
      return [entry.graphic, { bitmap, scale }]
    }
    const [graphics, font, layout, sounds] = await Promise.all([
      Promise.all(entries.map((e) => load(e, `graphics/${String(e.graphic).padStart(3, '0')}.png`, entryColors(e, palettes)))),
      load(FONT_ENTRY, 'font.png', FONT_COLORS),
      fetchBytes(`${baseUrl}layout.bin`),
      Promise.all(SOUNDS.map(async ({ graphicIndex }) => {
        const response = await fetch(`${baseUrl}sounds/${graphicIndex}.wav`)
        return response.ok ? response.arrayBuffer() : null
      })),
    ])
    const data = new A36MData(new Map(graphics), layout, packFont(A36MData.native(FONT_ENTRY, font[1])), sounds)
    for (const entry of entries) data.bitmaps.set(entry.graphic, A36MData.native(entry, data.graphics.get(entry.graphic)!))
    return data
  }

  /** The graphic at its size in the game. */
  private static native(entry: GraphicEntry, { bitmap, scale }: FullResolutionBitmap): IndexedBitmap {
    return scale === 1 && bitmap.height === entry.height ? bitmap : shrinkBitmap(bitmap, entry.width, entry.height)
  }

  /** Bitmap graphic `index` at its size in the game (F0489_MEMORY_GetNativeBitmapOrGraphic). */
  bitmap(index: number): IndexedBitmap {
    const bitmap = this.bitmaps.get(index)
    if (!bitmap) throw new Error(`No graphic #${index} in graphics.json`)
    return bitmap
  }

  /** Graphic `index` as its PNG has it, for drawing at more than the Amiga's resolution. */
  fullResolution(index: number): FullResolutionBitmap {
    const graphic = this.graphics.get(index)
    if (!graphic) throw new Error(`No graphic #${index} in graphics.json`)
    return graphic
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
