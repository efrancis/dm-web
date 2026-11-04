/**
 * Inspect the Amiga DM 3.6 (A36M) data files, for porting work:
 *
 *   node tools/dump-a36m.ts [data directory] [output directory]
 *
 * Defaults: ../data-a36m and ../data-a36m/dump. Writes:
 *
 *   graphics/NNN.png      every graphic that expands as a bitmap, with the
 *                         interface palette (G021 palette 0, Amiga 12-bit)
 *   graphics.json         index, size and kind of every graphic
 *   texts-{en,fr,de}.txt  #694 object names, #699 action names, #700 texts
 *                         (NUL-separated strings, F757/F758) per language
 *   layout.json           #696 layout records (COORD.C F639)
 *   Dungeon.decompressed.DAT and a summary of it via parseDungeonDat
 *
 * Nothing in public/ is touched.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'
import { decompressDungeonDat, parseDungeonDat } from '../src/dungeon/DungeonLoader.ts'
import { type Rgb, encodePng } from './png.ts'

const dataDir = process.argv[2] ?? fileURLToPath(new URL('../../data-a36m/', import.meta.url))
const outDir = process.argv[3] ?? join(dataDir, 'dump')
mkdirSync(join(outDir, 'graphics'), { recursive: true })

const dat = new GraphicsDat(new Uint8Array(readFileSync(join(dataDir, 'Graphics.DAT'))))
if (dat.format !== 1) throw new Error('Not a 3.x GRAPHICS.DAT')

/** G021_aaui_Graphic562_Palette_DungeonView[0] from A36M DATA.C, Amiga $0RGB with 4-bit channels. */
const INTERFACE_PALETTE = [0x000, 0x666, 0x888, 0x620, 0x0cc, 0x840, 0x080, 0x0c0, 0xf00, 0xfa0, 0xc86, 0xff0, 0x444, 0xaaa, 0x00f, 0xfff]
const amigaRgb = (palette: readonly number[]) => palette.map((c): Rgb => [((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17])

/** A36M DEFS.H / MEMORY.C G2004: non-bitmap graphics and the per-language variants. */
const FIRST_SOUND = 671
const OBJECT_NAMES = 694
const FONT = 695
const LAYOUT = 696
const ACTION_NAMES = 699
const TEXTS = 700
const LOCALIZED: Record<number, [number, number, number]> = {
  4: [4, 728, 738], 6: [6, 729, 739], 27: [27, 730, 740], 30: [30, 731, 741], 31: [31, 732, 742],
  32: [32, 733, 743], 40: [40, 734, 744], [OBJECT_NAMES]: [694, 735, 745], [ACTION_NAMES]: [699, 736, 746], [TEXTS]: [700, 737, 747],
}
const textGraphics = new Set([OBJECT_NAMES, ACTION_NAMES, TEXTS, 735, 736, 737, 745, 746, 747])

interface Entry { graphic: number; bytes: number; kind: string; width?: number; height?: number; skips?: boolean }
const entries: Entry[] = []
const rgb = amigaRgb(INTERFACE_PALETTE)
let bitmaps = 0
for (let i = 0; i < dat.count; i++) {
  const raw = dat.raw(i)
  const entry: Entry = { graphic: i, bytes: raw.length, kind: 'other' }
  entries.push(entry)
  if (!raw.length) { entry.kind = 'empty'; continue }
  if (textGraphics.has(i)) { entry.kind = 'text'; continue }
  if (i === LAYOUT) { entry.kind = 'layout'; continue }
  if (i === FONT) { entry.kind = 'font'; continue }
  if (i >= FIRST_SOUND && i < OBJECT_NAMES) { entry.kind = 'sound'; continue }
  try {
    const bmp = dat.bitmap(i)
    if (!bmp.width || !bmp.height) continue // #701-726: zero-sized, not images
    Object.assign(entry, { kind: 'bitmap', width: bmp.width, height: bmp.height })
    // Mark graphics using the 3.x "skip pixels" command: their skipped pixels are left as colour 0 here.
    if (expandsDifferently(raw)) entry.skips = true
    writeFileSync(join(outDir, 'graphics', `${String(i).padStart(3, '0')}.png`), encodePng(bmp, rgb))
    bitmaps++
  } catch {
    // Not a bitmap (or not one in this format): left as 'other'.
  }
}
writeFileSync(join(outDir, 'graphics.json'), JSON.stringify(entries, null, 1) + '\n')

/** True if the graphic contains a 1x10 command, i.e. differs between the ST and 3.x interpretations. */
function expandsDifferently(g: Uint8Array): boolean {
  const width = (g[0] << 8) | g[1]
  const height = (g[2] << 8) | g[3]
  let pixels = 0
  let i = 4
  while (pixels < width * height && i < g.length) {
    const cmd = g[i++]
    if (cmd < 0x80) { pixels += cmd >> 4 === 0 ? 1 : (cmd >> 4) + 1; continue }
    if ((cmd & 0x30) === 0x20) return true
    let count = g[i++]
    if (cmd & 0x40) count = (count << 8) | g[i++]
    count++
    if (!(cmd & 0x10)) pixels += count
    else if (cmd & 0x20) pixels += count + 1
    else { pixels += count; i += count >> 1 }
  }
  return false
}

// Texts: F757 loads the graphic, F758 returns the n-th NUL-terminated string.
const strings = (index: number) => new TextDecoder('latin1').decode(dat.raw(index)).split('\0')
for (const [language, column] of [['en', 0], ['fr', 1], ['de', 2]] as const) {
  const out: string[] = []
  for (const base of [OBJECT_NAMES, ACTION_NAMES, TEXTS]) {
    out.push(`=== #${LOCALIZED[base][column]} (${base === OBJECT_NAMES ? 'object names' : base === ACTION_NAMES ? 'action names' : 'texts'})`)
    strings(LOCALIZED[base][column]).forEach((s, n) => out.push(`${n}\t${JSON.stringify(s)}`))
  }
  writeFileSync(join(outDir, `texts-${language}.txt`), out.join('\n') + '\n')
}

// Layout (F639): word 0xFC0D, word range count, (first, last) per range, then 8-byte records per range.
const layout = dat.raw(LAYOUT)
const lv = new DataView(layout.buffer, layout.byteOffset, layout.byteLength)
if (lv.getUint16(0) !== 0xfc0d) throw new Error('Layout signature mismatch')
const rangeCount = lv.getUint16(2)
let pos = 4 + rangeCount * 4
const records: { zone: number; type: number; parent: number; data1: number; data2: number }[] = []
const ranges: [number, number][] = []
for (let r = 0; r < rangeCount; r++) {
  const first = lv.getInt16(4 + r * 4)
  const last = lv.getInt16(6 + r * 4)
  ranges.push([first, last])
  for (let zone = first; zone <= last; zone++, pos += 8) {
    records.push({ zone, type: lv.getUint16(pos), parent: lv.getInt16(pos + 2), data1: lv.getInt16(pos + 4), data2: lv.getInt16(pos + 6) })
  }
}
if (pos !== layout.length) console.warn(`Layout: ${layout.length - pos} bytes left after the records`)
writeFileSync(join(outDir, 'layout.json'), JSON.stringify({ ranges, records }, null, 0).replace(/\},\{/g, '},\n{') + '\n')

// Dungeon: decompress, then decode with the regular loader.
const dungeonFile = readFileSync(join(dataDir, 'Dungeon.DAT'))
const dungeon = decompressDungeonDat(dungeonFile.buffer.slice(dungeonFile.byteOffset, dungeonFile.byteOffset + dungeonFile.byteLength))
writeFileSync(join(outDir, 'Dungeon.decompressed.DAT'), new Uint8Array(dungeon))
const parsed = parseDungeonDat(dungeon)

console.log(`Graphics.DAT: ${dat.count} graphics, ${bitmaps} bitmaps written, ${entries.filter((e) => e.skips).length} use the skip command`)
console.log(`Layout: ${rangeCount} ranges, ${records.length} records`)
console.log(`Dungeon.DAT: ${dungeonFile.length} -> ${dungeon.byteLength} bytes, ${parsed.maps.length} maps, checksum ${parsed.checksumValid}`)
console.log(`Output in ${outDir}`)
