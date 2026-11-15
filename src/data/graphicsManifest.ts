/**
 * graphics.json and palettes.json, written by tools/export-png.ts beside the
 * PNGs: what each graphic is, its size in the game, and the colours its
 * PNG was written with.
 */

export type PaletteName = 'interface' | 'dungeonView' | 'entrance' | 'credits'

export interface GraphicEntry {
  graphic: number
  kind: string
  /**
   * The graphic's size in the game, in Amiga pixels. The PNG may be larger
   * (a higher-resolution replacement with the same aspect): see A36MData.
   */
  width: number
  height: number
  /** The palettes.json palette the graphic is shown with ('dungeonView': the 6 light levels, PLTE has level 0). */
  palette: PaletteName
  /** The colour the game always draws as transparent (written to tRNS). */
  transparent?: number
  /** 'fr' / 'de' variant of the English graphic `variantOf`. */
  language?: string
  variantOf?: number
  creatureAspect?: number
  /** Replacement colour sets (palettes.json) for colours 9 and 10 in this creature's dungeon view palettes. */
  replacementColorSets?: { 9: number; 10: number }
}

/** palettes.json: colours as '#rrggbb'. */
export interface PalettesJson {
  interface: string[]
  pointer: string[]
  entrance: string[]
  credits: string[]
  dungeonView: string[][]
  replacementColorSets: string[][]
}

/** C09_COLOR_GOLD, C10_COLOR_FLESH. */
const COLOR_GOLD = 9
const COLOR_FLESH = 10
/** F0096: replacement colour sets 8 and 12 for colours 9 and 10 when no creature replaces them. */
export const DEFAULT_REPLACEMENT_COLOR_SETS = { [COLOR_GOLD]: 8, [COLOR_FLESH]: 12 } as const

/** The 16 '#rrggbb' colours the PNG of `entry` was written with (full light for the dungeon view). */
export function entryColors(entry: GraphicEntry, palettes: PalettesJson): string[] {
  if (entry.palette !== 'dungeonView') return palettes[entry.palette]
  const sets = { ...DEFAULT_REPLACEMENT_COLOR_SETS, ...entry.replacementColorSets }
  return palettes.dungeonView[0].map((c, i) => (i === COLOR_GOLD || i === COLOR_FLESH ? palettes.replacementColorSets[sets[i]][0] : c))
}
