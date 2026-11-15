/**
 * Export every Amiga DM 3.6 (A36M) image as an indexed PNG, for reuse
 * outside the game (upscaling, a modern version):
 *
 *   node tools/export-png.ts [data directory] [output directory]
 *
 * Defaults: ../data-a36m and ../data-a36m/png. Writes:
 *
 *   graphics/NNN.png  every bitmap graphic, 8-bit indexed: pixel values are
 *                     the game's palette indices 0-15, PLTE holds the colours
 *                     the game shows it with (in full light for the dungeon
 *                     view), tRNS makes the colour the game always draws as
 *                     transparent invisible. Swapping PLTE (palettes.json)
 *                     gives the darker light levels.
 *   font.png          #695, the interface and scroll font: 1024 x 6, one
 *                     pixel per bit, 128 glyphs of 8 x 6 (5 x 6 used, from
 *                     pixel 3)
 *   palettes.json     every palette as #rrggbb (Amiga 4-bit channels x 17)
 *   graphics.json     per graphic: kind, size in the game, palette,
 *                     transparent colour, language, creature replacement
 *                     colours (src/data/graphicsManifest.ts)
 *
 * Graphics.DAT has no names; graphic numbers are the A36M ones (DEFS.H).
 * Derived art (D2/D3 shrinks, mirrored walls) is made at runtime and not
 * exported.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'
import type { GraphicEntry as Entry, PaletteName } from '../src/data/graphicsManifest.ts'
import { CREATURE_ASPECTS, INTERFACE_PALETTE, POINTER_PALETTE } from '../src/data/tables.ts'
import { DUNGEON_VIEW_PALETTES, REPLACEMENT_COLOR_SETS } from '../src/render/a36m/viewport.ts'
import { type Rgb, encodePng } from './png.ts'

/** A36M DATA.C: G0020 (entrance screen and its doors), G0019 (credits). */
const ENTRANCE_PALETTE = [0x000, 0x666, 0x888, 0x840, 0xca8, 0x0c0, 0x080, 0x0a0, 0x864, 0xf00, 0xa86, 0x642, 0x444, 0xaaa, 0x620, 0xfff]
const CREDITS_PALETTE = [0x006, 0x0aa, 0xff6, 0x840, 0xff8, 0x000, 0x080, 0xa00, 0xc84, 0xffa, 0xf84, 0xfc0, 0xfa0, 0x000, 0x620, 0xffc]

/** C09_COLOR_GOLD, C10_COLOR_FLESH. */
const COLOR_GOLD = 9
const COLOR_FLESH = 10

/**
 * F0096: the dungeon view palettes with colours 9 and 10 set to
 * replacement colour sets 8 and 12 (before any creature replaces them), and
 * with a creature's own sets (F0093, CREATURE_ASPECTS replacement indices).
 */
function dungeonPalettes(replacements: { 9?: number; 10?: number } = {}): number[][] {
  const sets: Record<number, number> = { [COLOR_GOLD]: replacements[9] ?? 8, [COLOR_FLESH]: replacements[10] ?? 12 }
  return DUNGEON_VIEW_PALETTES.map((p, level) => p.map((c, i) => (i in sets ? REPLACEMENT_COLOR_SETS[sets[i]].rgb[level] : c)))
}

const toRgb = (c: number): Rgb => [((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17]
const hex = (c: number) => '#' + toRgb(c).map((v) => v.toString(16).padStart(2, '0')).join('')

/** A36M DEFS.H graphic numbers. */
const G = {
  ENTRANCE_LEFT_DOOR: 2, ENTRANCE_RIGHT_DOOR: 3, ENTRANCE: 4, CREDITS: 5, HOLE_IN_WALL: 41,
  FIRST_PIT: 49, FIRST_FIELD_MASK: 70, FIRST_FIELD: 76, FLOOR: 78, CEILING: 79, FIRST_WALL_SET: 86, FIRST_WALL: 93, FIRST_STAIRS: 108,
  FIRST_UNUSED_WALL_SET_SLOT: 126, FIRST_DOOR_SET: 246, INSCRIPTION_FONT: 258, FIRST_WALL_ORNAMENT: 259, DOOR_MASK_DESTROYED: 439,
  FIRST_DOOR_ORNAMENT: 441, DOOR_BUTTON: 453, FIRST_PROJECTILE: 454, FIRST_EXPLOSION: 486, FIRST_EXPLOSION_PATTERN: 489,
  FIRST_OBJECT: 498, FIRST_CREATURE: 584, FIRST_SOUND: 671, FONT: 695,
} as const
/** The centre walls (D3C, D2C, D1C), drawn without transparency (F0765). */
const CENTRE_WALLS = new Set([G.FIRST_WALL + 14, G.FIRST_WALL + 9, G.FIRST_WALL + 4])
/** MEMORY.C G2004: the French and German variants of language-dependent bitmaps. */
const LANGUAGE_VARIANTS: Record<number, number> = {
  728: 4, 729: 6, 730: 27, 731: 30, 732: 31, 733: 32, 734: 40,
  738: 4, 739: 6, 740: 27, 741: 30, 742: 31, 743: 32, 744: 40,
}

/** Creature graphics: the aspect each one belongs to (G0219 first native bitmap indices). */
const creatureAspectOf = new Map<number, number>()
{
  const firsts = [...new Set(CREATURE_ASPECTS.map((a) => a.firstNativeBitmapRelativeIndex))].sort((a, b) => a - b)
  CREATURE_ASPECTS.forEach((aspect, index) => {
    const first = aspect.firstNativeBitmapRelativeIndex
    const end = firsts.find((f) => f > first) ?? G.FIRST_SOUND - G.FIRST_CREATURE
    for (let g = first; g < end; g++) if (!creatureAspectOf.has(G.FIRST_CREATURE + g)) creatureAspectOf.set(G.FIRST_CREATURE + g, index)
  })
}

/** What the game uses graphic `g` for, and how it draws it. */
function describe(g: number): Omit<Entry, 'graphic' | 'width' | 'height'> {
  const variantOf = LANGUAGE_VARIANTS[g]
  if (variantOf !== undefined) return { ...describe(variantOf), language: g < 738 ? 'fr' : 'de', variantOf }
  const dungeon = (kind: string, transparent?: number) => ({ kind, palette: 'dungeonView' as const, transparent })
  if (g === G.ENTRANCE_LEFT_DOOR || g === G.ENTRANCE_RIGHT_DOOR || g === G.ENTRANCE) return { kind: 'entrance', palette: 'entrance' }
  if (g === G.CREDITS) return { kind: 'credits', palette: 'credits' }
  if (g === G.HOLE_IN_WALL) return dungeon('hole in wall')
  if (g < G.FIRST_PIT) return { kind: 'interface', palette: 'interface' }
  if (g < G.FIRST_FIELD_MASK) return dungeon('pit', COLOR_FLESH)
  if (g < G.FIRST_FIELD) return dungeon('field mask')
  if (g < G.FLOOR) return dungeon('field', COLOR_FLESH)
  if (g === G.FLOOR || g === G.CEILING) return dungeon(g === G.FLOOR ? 'floor' : 'ceiling') // opaque, or flesh-transparent when mirrored
  if (g < G.FIRST_WALL_SET) return dungeon('unused')
  if (g < G.FIRST_WALL) return dungeon('door frame', COLOR_FLESH)
  if (g < G.FIRST_STAIRS) return dungeon('wall', CENTRE_WALLS.has(g) ? undefined : COLOR_FLESH)
  if (g < G.FIRST_UNUSED_WALL_SET_SLOT) return dungeon('stairs', COLOR_FLESH)
  if (g < G.FIRST_DOOR_SET) return dungeon('unused')
  if (g < G.INSCRIPTION_FONT) return dungeon('door', COLOR_FLESH)
  if (g === G.INSCRIPTION_FONT) return dungeon('inscription font')
  if (g < G.DOOR_MASK_DESTROYED) return dungeon('ornament', COLOR_FLESH)
  if (g < G.FIRST_DOOR_ORNAMENT) return dungeon('door mask')
  if (g < G.DOOR_BUTTON) return dungeon('door ornament', COLOR_GOLD)
  if (g === G.DOOR_BUTTON) return dungeon('door button', COLOR_FLESH)
  if (g < G.FIRST_EXPLOSION) return dungeon('projectile', COLOR_FLESH)
  if (g < G.FIRST_EXPLOSION_PATTERN) return dungeon('explosion', COLOR_FLESH)
  if (g < G.FIRST_OBJECT) return dungeon('explosion pattern')
  if (g < G.FIRST_CREATURE) return dungeon('object', COLOR_FLESH)
  const aspectIndex = creatureAspectOf.get(g)
  if (aspectIndex !== undefined) {
    const aspect = CREATURE_ASPECTS[aspectIndex]
    const indices = aspect.replacementColorSetIndices
    return {
      ...dungeon('creature', aspect.transparentColor),
      creatureAspect: aspectIndex,
      replacementColorSets: { 9: (indices & 0x0f ? (indices & 0x0f) : 9) - 1, 10: (indices >> 4 ? indices >> 4 : 13) - 1 },
    }
  }
  return { kind: 'other', palette: 'interface' }
}

const fixedPalettes: Record<Exclude<PaletteName, 'dungeonView'>, readonly number[]> = {
  interface: INTERFACE_PALETTE, entrance: ENTRANCE_PALETTE, credits: CREDITS_PALETTE,
}

/** Whether the PNG at `path` is wider than `width` (IHDR width): a higher-resolution replacement. */
function isLarger(path: string, width: number): boolean {
  return existsSync(path) && readFileSync(path).readUInt32BE(16) > width
}

/**
 * Write graphics/, font.png, palettes.json and graphics.json for `dat` to
 * `outDir`. With `keepLarger`, a graphic's PNG that is already larger than
 * the original (a higher-resolution replacement) is left as it is.
 */
export function exportPngs(dat: GraphicsDat, outDir: string, keepLarger = false): void {
  mkdirSync(join(outDir, 'graphics'), { recursive: true })
  const kept: number[] = []
  const entries: Entry[] = []
  for (let g = 0; g < dat.count; g++) {
    const { width, height } = dat.size(g)
    if (!width || !height || g >= G.FIRST_SOUND && !(g in LANGUAGE_VARIANTS)) continue // sounds, texts, layout, font, zero-sized
    const bmp = dat.bitmap(g)
    const entry: Entry = { graphic: g, ...describe(g), width: bmp.width, height: bmp.height }
    const palette = entry.palette === 'dungeonView'
      ? dungeonPalettes(entry.replacementColorSets)[0]
      : fixedPalettes[entry.palette]
    const file = join(outDir, 'graphics', `${String(g).padStart(3, '0')}.png`)
    if (keepLarger && isLarger(file, bmp.width)) kept.push(g)
    else writeFileSync(file, encodePng(bmp, palette.map(toRgb), entry.transparent === undefined ? [] : [entry.transparent]))
    entries.push(Object.fromEntries(Object.entries(entry).filter(([, v]) => v !== undefined)) as unknown as Entry)
  }

  // The font: 6 rows of 128 bytes, bit 7 leftmost; colour 1 = ink, 0 transparent.
  const font = dat.raw(G.FONT)
  const fontPixels = new Uint8Array(128 * 8 * 6)
  for (let i = 0; i < fontPixels.length; i++) fontPixels[i] = (font[i >> 3] >> (7 - (i & 7))) & 1
  if (keepLarger && isLarger(join(outDir, 'font.png'), 1024)) kept.push(G.FONT)
  else writeFileSync(join(outDir, 'font.png'), encodePng({ width: 1024, height: 6, pixels: fontPixels }, [[0, 0, 0], [255, 255, 255]], [0]))

  const palettes = {
    note: 'Colours as #rrggbb from Amiga 12-bit $0RGB (channel x 17). Index = the pixel value in the PNGs.',
    interface: INTERFACE_PALETTE.map(hex),
    pointer: POINTER_PALETTE.map(hex),
    entrance: ENTRANCE_PALETTE.map(hex),
    credits: CREDITS_PALETTE.map(hex),
    dungeonViewNote: 'G0021: light levels 0 (full light) to 5 (darkest), with colours 9 and 10 set to replacement sets 8 and 12. On a map, each creature type allowed there may replace 9 and/or 10 with its own sets (graphics.json replacementColorSets), for every graphic of the view.',
    dungeonView: dungeonPalettes().map((p) => p.map(hex)),
    lightAmountByLevel: [99, 75, 50, 25, 1, 0],
    replacementColorSetsNote: 'G0220: colour per light level 0-5.',
    replacementColorSets: REPLACEMENT_COLOR_SETS.map((s) => s.rgb.map(hex)),
  }
  writeFileSync(join(outDir, 'palettes.json'), JSON.stringify(palettes, null, 1).replace(/\[\s+("#[^\]]+?)\s+\]/g, (_, colors: string) => `[${colors.replace(/\s+/g, ' ')}]`) + '\n')
  writeFileSync(join(outDir, 'graphics.json'), JSON.stringify(entries).replace(/\},\{/g, '},\n{') + '\n')

  const kinds = new Map<string, number>()
  for (const e of entries) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1)
  console.log(`${entries.length} graphics written: ${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ')}`)
  console.log(`Output in ${outDir}`)
  if (kept.length) console.log(`Kept ${kept.length} higher-resolution PNGs: ${kept.join(', ')}`)
}

if (import.meta.main) {
  const dataDir = process.argv[2] ?? fileURLToPath(new URL('../../data-a36m/', import.meta.url))
  exportPngs(new GraphicsDat(new Uint8Array(readFileSync(join(dataDir, 'Graphics.DAT')))), process.argv[3] ?? join(dataDir, 'png'))
}
