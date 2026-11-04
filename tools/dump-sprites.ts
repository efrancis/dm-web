/**
 * Dump every bitmap of the Atari ST GRAPHICS.DAT to PNG files, plus a
 * manifest.json describing them:
 *
 *   node tools/dump-sprites.ts [GRAPHICS.DAT] [output directory]
 *
 * Defaults: ../data/GRAPHICS.DAT and public/assets/. No dependencies
 * beyond Node 22.2+ (zlib.crc32).
 *
 * Graphics #0-532 are bitmaps in F466_EXPAND_GraphicToBitmap's format
 * (MEMORY.C F489 / F490). #533-555 are sounds (#538 is the copy protection's
 * sector 7 check), #556 object names, #558-562 data tables: none are
 * images. Also dumped: the 1-bit font (#557) and the two mouse pointers
 * stored as planar bitmaps in #562.
 *
 * The PNGs are indexed (colour type 3), so each pixel keeps its DM palette
 * index (0-15) and the PLTE chunk gives the colours. Most graphics are
 * drawn with the interface palette (G021 palette 0); the title, entrance,
 * credits and end screens have their own. Nothing is made transparent:
 * DM picks the transparent colour when it blits (10 for wall ornaments,
 * pits and floor objects, a per-creature colour for creatures), and the
 * game recolours palette entries 9 and 10 per map (F093) and the whole
 * dungeon view per light level (G021 palettes 1-5), which only works on
 * indices, not baked colours.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GraphicsDat, type IndexedBitmap, decodePlanar } from '../src/data/graphicsDat.ts'
import { type Rgb, encodePng } from './png.ts'

const input = process.argv[2] ?? fileURLToPath(new URL('../../data/GRAPHICS.DAT', import.meta.url))
const outDir = process.argv[3] ?? fileURLToPath(new URL('../public/assets/', import.meta.url))
const dat = new GraphicsDat(new Uint8Array(readFileSync(input)))

const LAST_BITMAP = 532
const FONT_GRAPHIC = 557
const G562 = dat.raw(562)
/** G043 hand / G042 arrow pointer bitmaps in #562 (16x16, 4 bitplanes). */
const HAND_POINTER_OFFSET = 480
const ARROW_POINTER_OFFSET = 608

// Palettes, as 12-bit ST $0RGB words.
const words = (bytes: Uint8Array, offset: number, count: number) => Array.from({ length: count }, (_, i) => (bytes[offset + i * 2] << 8) | bytes[offset + i * 2 + 1])
/** G021_aaui_Graphic562_Palette_DungeonView[0], also the interface palette. #562 stores its globals in reverse declaration order: G021, G020, G019. */
const INTERFACE_PALETTE = words(G562, 1278, 16)
const ENTRANCE_PALETTE = words(G562, 1470, 16) // G020_aui_Graphic562_Palette_Entrance
const CREDITS_PALETTE = words(G562, 1502, 16) // G019_aui_Graphic562_Palette_Credits
/** The title's final palette, built in code by F437_xxxx_STARTEND_DrawTitle: dark blue except 3-6, 8 and 15. */
const TITLE_PALETTE = [0x002, 0x002, 0x002, 0x541, 0x421, 0x651, 0x531, 0x002, 0x772, 0x002, 0x002, 0x002, 0x002, 0x002, 0x002, 0x700]

const PALETTES: Record<string, readonly number[]> = { interface: INTERFACE_PALETTE, title: TITLE_PALETTE, entrance: ENTRANCE_PALETTE, credits: CREDITS_PALETTE }

/** Which palette DM shows each graphic with (STARTND2.C: F437 builds the title's, F441 fades to G020 for the entrance and G019 for the credits). */
function paletteName(index: number): string {
  if (index === 1) return 'title'
  if (index >= 2 && index <= 4) return 'entrance'
  if (index === 5) return 'credits'
  return 'interface'
}

/** DEFS.H C<nnn>_GRAPHIC_* names; a FIRST_ entry names the run of graphics up to the next one. */
const GRAPHIC_NAMES: readonly [number, string][] = [
  [0, 'dialog_box'], [1, 'title'], [2, 'entrance_left_door'], [3, 'entrance_right_door'], [4, 'entrance'], [5, 'credits'],
  [6, 'the_end'], [7, 'status_box'], [8, 'status_box_dead_champion'], [9, 'menu_spell_area_background'], [10, 'menu_action_area'],
  [11, 'menu_spell_area_lines'], [12, 'font'], [13, 'movement_arrows'], [14, 'damage_to_creature'], [15, 'damage_to_champion_small'],
  [16, 'damage_to_champion_big'], [17, 'inventory'], [18, 'arrow_for_chest_content'], [19, 'eye_for_object_description'],
  [20, 'panel_empty'], [21, 'check_fuzzy_bits_sector_7'], [22, 'empty'], [23, 'panel_open_scroll'], [24, 'empty'],
  [25, 'panel_open_chest'], [26, 'champion_portraits'], [27, 'panel_rename_champion'], [28, 'champion_icons'],
  [29, 'object_description_circle'], [30, 'food_label'], [31, 'water_label'], [32, 'poisoned_label'], [33, 'slot_box_normal'],
  [34, 'slot_box_wounded'], [35, 'slot_box_acting_hand'], [36, 'slot_box_unknown'], [37, 'border_party_shield'],
  [38, 'border_party_fireshield'], [39, 'border_party_spellshield'], [40, 'panel_resurrect_reincarnate'], [41, 'hole_in_wall'],
  [42, 'object_icons_000_to_031'], [43, 'object_icons_032_to_063'], [44, 'object_icons_064_to_095'], [45, 'object_icons_096_to_127'],
  [46, 'object_icons_128_to_159'], [47, 'object_icons_160_to_191'], [48, 'object_icons_192_to_223'],
  [49, 'floor_pit_d3l'], [50, 'floor_pit_d3c'], [51, 'floor_pit_d2l'], [52, 'floor_pit_d2c'], [53, 'floor_pit_d1l'], [54, 'floor_pit_d1c'],
  [55, 'floor_pit_d0l'], [56, 'floor_pit_d0c'], [57, 'floor_pit_invisible_d2l'], [58, 'floor_pit_invisible_d2c'],
  [59, 'floor_pit_invisible_d1l'], [60, 'floor_pit_invisible_d1c'], [61, 'floor_pit_invisible_d0l'], [62, 'floor_pit_invisible_d0c'],
  [63, 'ceiling_pit_d2l'], [64, 'ceiling_pit_d2c'], [65, 'ceiling_pit_d1l'], [66, 'ceiling_pit_d1c'], [67, 'ceiling_pit_d0l'], [68, 'ceiling_pit_d0c'],
  [69, 'FIRST_field_mask'], [73, 'FIRST_field'], [75, 'FIRST_floor_set'], [77, 'FIRST_wall_set'], [90, 'FIRST_stairs'],
  [108, 'FIRST_door_set'], [120, 'inscription_font'], [121, 'FIRST_wall_ornament'], [241, 'FIRST_floor_ornament_15_footprints'],
  [247, 'FIRST_floor_ornament'], [301, 'FIRST_door_mask'], [303, 'FIRST_door_ornament'], [315, 'FIRST_door_button'],
  [316, 'FIRST_projectile'], [348, 'FIRST_explosion'], [351, 'FIRST_explosion_pattern'], [360, 'FIRST_object'], [446, 'FIRST_creature'],
]

const pad = (n: number, width: number) => String(n).padStart(width, '0')

/** File-friendly name of graphic `index`: its DEFS.H name, numbered within its run. */
function graphicName(index: number): string {
  let [start, name] = GRAPHIC_NAMES[0]
  for (const entry of GRAPHIC_NAMES) if (entry[0] <= index) [start, name] = entry
  if (!name.startsWith('FIRST_')) return name
  const run = name.slice('FIRST_'.length)
  const offset = index - start
  // Wall ornaments have a side and a front view (graphics 121 + 2i, 122 + 2i); floor ornaments six views (247 + 6i).
  if (run === 'wall_ornament') return `wall_ornament_${pad(offset >> 1, 2)}_${offset & 1 ? 'front' : 'side'}${offset >> 1 === 43 ? '_champion_mirror' : ''}`
  if (run === 'floor_ornament') return `floor_ornament_${pad(Math.floor(offset / 6), 2)}_view${offset % 6}`
  if (run === 'floor_ornament_15_footprints') return `${run}_view${offset}`
  return `${run}_${pad(offset, 2)}`
}

/** Expand a 3-bit ST channel (0-7) to 8 bits, as the game's bitmap.ts does. */
const channel = (v: number) => Math.round((v * 255) / 7)
const stRgb = (palette: readonly number[]) => palette.map((st): Rgb => [channel((st >> 8) & 7), channel((st >> 4) & 7), channel(st & 7)])

/** C557_GRAPHIC_FONT: 1 bit per pixel, 6 rows of 128 bytes (character c is column c of 8 pixels). Ink as colour 15. */
function fontBitmap(bytes: Uint8Array): IndexedBitmap {
  const width = 128 * 8
  const height = bytes.length / 128
  const pixels = new Uint8Array(width * height)
  for (let i = 0; i < width * height; i++) pixels[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1 ? 15 : 0
  return { width, height, pixels }
}

interface ManifestEntry {
  graphic: number
  name: string
  file: string
  width: number
  height: number
  palette: string
}

mkdirSync(outDir, { recursive: true })
const manifest: ManifestEntry[] = []
const write = (graphic: number, name: string, bmp: IndexedBitmap, palette: string) => {
  const file = `${pad(graphic, 3)}_${name}.png`
  writeFileSync(join(outDir, file), encodePng(bmp, stRgb(PALETTES[palette])))
  manifest.push({ graphic, name, file, width: bmp.width, height: bmp.height, palette })
}

for (let index = 0; index <= LAST_BITMAP; index++) {
  write(index, graphicName(index), dat.bitmap(index), paletteName(index))
}
write(FONT_GRAPHIC, 'font', fontBitmap(dat.raw(FONT_GRAPHIC)), 'interface')
write(562, 'hand_pointer', decodePlanar(G562.subarray(HAND_POINTER_OFFSET), 16, 16), 'interface')
write(562, 'arrow_pointer', decodePlanar(G562.subarray(ARROW_POINTER_OFFSET), 16, 16), 'interface')

writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({ source: 'GRAPHICS.DAT (Atari ST, DM)', palettes: PALETTES, graphics: manifest }, null, 1) + '\n')
console.log(`Wrote ${manifest.length} PNGs and manifest.json to ${outDir}`)
