/**
 * GRAPHICS.DAT bitmaps, loaded at startup from the PNGs that
 * tools/dump-sprites.ts writes to public/assets/ (see its manifest.json).
 *
 * The game draws with palette indices (transparency, D2/D3 palette changes,
 * the map's replacement colours and the light level all work on them), so
 * each PNG's colours are turned back into indices with the palette the
 * manifest gives for it. A colour that isn't in that palette is an error:
 * edited PNGs must stick to the 16 colours.
 */

import type { IndexedBitmap } from './graphicsDat.ts'
import { crop } from './graphicsDat.ts'

/** DEFS.H C<nnn>_GRAPHIC_* numbers of the graphics used by name. */
export const Graphic = {
  StatusBoxDeadChampion: 8,
  MenuSpellAreaBackground: 9,
  MenuActionArea: 10,
  MenuSpellAreaLines: 11,
  MovementArrows: 13,
  DamageToCreature: 14,
  Inventory: 17,
  PanelEmpty: 20,
  ChampionPortraits: 26,
  ChampionIcons: 28,
  ObjectDescriptionCircle: 29,
  FoodLabel: 30,
  WaterLabel: 31,
  SlotBoxNormal: 33,
  SlotBoxWounded: 34,
  SlotBoxActingHand: 35,
  FirstObjectIcons: 42,
  FirstPit: 49,
  FirstFieldMask: 69,
  FirstField: 73,
  FirstFloorSet: 75,
  FirstWallSet: 77,
  FirstWallOrnament: 121,
  FirstDoorButton: 315,
  FirstObject: 360,
  FirstCreature: 446,
} as const

/** Bitmaps dumped from outside the numbered bitmap range. */
export type ExtraGraphic = 'font' | 'hand_pointer' | 'arrow_pointer'

interface Manifest {
  readonly palettes: Record<string, readonly number[]>
  readonly graphics: readonly { graphic: number; name: string; file: string; palette: string }[]
}

const bitmaps = new Map<number, IndexedBitmap>()
const extras = new Map<string, IndexedBitmap>()

/** Expand a 3-bit ST channel (0-7) to 8 bits, as dump-sprites.ts writes it. */
const channel = (v: number) => Math.round((v * 255) / 7)
const rgb24 = (st: number) => (channel((st >> 8) & 7) << 16) | (channel((st >> 4) & 7) << 8) | channel(st & 7)

async function decodePng(url: string, palette: readonly number[]): Promise<IndexedBitmap> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Can't load ${url}: ${response.status} ${response.statusText}`)
  // No colour management: the pixels must come back exactly as written.
  const image = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  const canvas = new OffscreenCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Offscreen 2D canvas context unavailable')
  ctx.drawImage(image, 0, 0)
  const data = ctx.getImageData(0, 0, image.width, image.height).data
  const indexOf = new Map(palette.map((st, i) => [rgb24(st), i]))
  const pixels = new Uint8Array(image.width * image.height)
  for (let p = 0; p < pixels.length; p++) {
    const rgb = (data[p * 4] << 16) | (data[p * 4 + 1] << 8) | data[p * 4 + 2]
    const index = indexOf.get(rgb)
    if (index === undefined) throw new Error(`${url}: pixel ${p % image.width},${Math.floor(p / image.width)} is #${rgb.toString(16).padStart(6, '0')}, not a palette colour`)
    pixels[p] = index
  }
  return { width: image.width, height: image.height, pixels }
}

/** Load every bitmap listed in `${baseUrl}manifest.json`. Call once, before anything draws. */
export async function loadGraphics(baseUrl: string): Promise<void> {
  const response = await fetch(`${baseUrl}manifest.json`)
  if (!response.ok) throw new Error(`Can't load ${baseUrl}manifest.json: ${response.status} (run npm run dump-sprites)`)
  const manifest = (await response.json()) as Manifest
  await Promise.all(
    manifest.graphics.map(async (entry) => {
      const bitmap = await decodePng(baseUrl + entry.file, manifest.palettes[entry.palette])
      if (entry.name === 'font' || entry.name === 'hand_pointer' || entry.name === 'arrow_pointer') extras.set(entry.name, bitmap)
      else bitmaps.set(entry.graphic, bitmap)
    }),
  )
}

/** Bitmap graphic `index` (F489_MEMORY_GetNativeBitmapOrGraphic). */
export function graphic(index: number): IndexedBitmap {
  const bitmap = bitmaps.get(index)
  if (!bitmap) throw new Error(`Graphic #${index} isn't loaded`)
  return bitmap
}

export function extraGraphic(name: ExtraGraphic): IndexedBitmap {
  const bitmap = extras.get(name)
  if (!bitmap) throw new Error(`Graphic ${name} isn't loaded`)
  return bitmap
}

const crops = new Map<string, IndexedBitmap>()

/** The top-left `width` x `height` of graphic `index` (graphics wider than what DM blits from them). */
export function croppedGraphic(index: number, width: number, height: number): IndexedBitmap {
  const key = `${index}|${width}x${height}`
  let bitmap = crops.get(key)
  if (!bitmap) {
    bitmap = crop(graphic(index), 0, 0, width, height)
    crops.set(key, bitmap)
  }
  return bitmap
}
