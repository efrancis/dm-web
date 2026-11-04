import { CREATURE_ASPECTS, CREATURE_INFO, CREATURE_PALETTE_D2, CREATURE_PALETTE_D3, CREATURE_REPLACEMENT_COLOR_SETS, DUNGEON_VIEW_PALETTES } from '../ui/graphicsData.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Expand a 3-bit ST channel (0-7) to 8 bits, as bitmap.ts does. */
const channel = (v: number) => Math.round((v * 255) / 7)
const toRgb24 = (st: number) => (channel((st >> 8) & 7) << 16) | (channel((st >> 4) & 7) << 8) | channel(st & 7)

/** The dungeon view colours of one map: G021 with the map's creature replacement colours, and the matching G222 / G221. */
export interface MapPalette {
  /** The 6 dungeon view palettes, brightest first (ST $0RGB values). */
  readonly viewPalettes: readonly (readonly number[])[]
  /** Palette changes for creatures shrunk to D2 / D3. */
  readonly creatureD2: readonly number[]
  readonly creatureD3: readonly number[]
  /** Identifies the palette, for caching derived bitmaps. */
  readonly key: string
}

/**
 * F096_DUNGEONVIEW_LoadCurrentMapGraphics' colour part: start from the
 * default colours 9 (gold) and 10 (flesh) (replacement sets 8 and 12),
 * then let each creature type allowed on the map replace them with its own
 * (F093_DUNGEONVIEW_ApplyCreatureReplacementColors), in all six dungeon view
 * palettes and in the D2 / D3 creature palette changes. A Trolin, for
 * instance, needs blues; on its maps every gold and flesh pixel of the
 * dungeon view is blue too, as in the original.
 */
export function mapPalette(creatureTypes: readonly number[]): MapPalette {
  const viewPalettes = DUNGEON_VIEW_PALETTES.map((p) => [...p])
  const creatureD2 = [...CREATURE_PALETTE_D2]
  const creatureD3 = [...CREATURE_PALETTE_D3]
  const apply = (color: number, setIndex: number) => {
    const set = CREATURE_REPLACEMENT_COLOR_SETS[setIndex]
    viewPalettes.forEach((palette, i) => (palette[color] = set.rgb[i]))
    creatureD2[color] = set.d2
    creatureD3[color] = set.d3
  }
  apply(9, 8)
  apply(10, 12)
  for (const type of creatureTypes) {
    const indices = CREATURE_ASPECTS[CREATURE_INFO[type].aspectIndex].replacementColorSetIndices
    // M73 / M74: ordinals, 0 = no replacement.
    if (indices & 0x0f) apply(9, (indices & 0x0f) - 1)
    if (indices >> 4) apply(10, (indices >> 4) - 1)
  }
  return { viewPalettes, creatureD2, creatureD3, key: `${viewPalettes[0][9]}-${viewPalettes[0][10]}` }
}

/**
 * Colours outside the 16-colour palette (the flat-shaded walls use extra
 * greys) darken the way G021's greys do: one step per channel per palette.
 */
function darken(rgb: number, paletteIndex: number): number {
  const step = (c: number) => channel(Math.max(0, Math.round((c * 7) / 255) - paletteIndex))
  return (step(rgb >> 16) << 16) | (step((rgb >> 8) & 0xff) << 8) | step(rgb & 0xff)
}

/** Per map palette and palette index: drawn RGB (interface palette) to displayed RGB. Filled lazily. */
const remapTables = new WeakMap<MapPalette, Map<number, number>[]>()

function tablesFor(palette: MapPalette): Map<number, number>[] {
  let tables = remapTables.get(palette)
  if (!tables) {
    tables = palette.viewPalettes.map((p) => {
      const table = new Map<number, number>()
      p.forEach((st, i) => table.set(toRgb24(DUNGEON_VIEW_PALETTES[0][i]), toRgb24(st)))
      return table
    })
    remapTables.set(palette, tables)
  }
  return tables
}

/**
 * Show what was drawn in the box through the map's dungeon view palette
 * `paletteIndex` (G021_aaui_Graphic562_Palette_DungeonView). Everything is
 * drawn with the interface palette; DM switches the hardware palette for
 * the middle of the screen, here the pixels are remapped.
 */
export function applyDungeonViewPalette(ctx: Ctx2D, x: number, y: number, width: number, height: number, paletteIndex: number, palette: MapPalette): void {
  const unchanged = paletteIndex === 0 && palette.viewPalettes[0].every((c, i) => c === DUNGEON_VIEW_PALETTES[0][i])
  if (unchanged) return
  const table = tablesFor(palette)[paletteIndex]
  const image = ctx.getImageData(x, y, width, height)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
    let mapped = table.get(rgb)
    if (mapped === undefined) {
      mapped = darken(rgb, paletteIndex)
      table.set(rgb, mapped)
    }
    data[i] = mapped >> 16
    data[i + 1] = (mapped >> 8) & 0xff
    data[i + 2] = mapped & 0xff
  }
  ctx.putImageData(image, x, y)
}
