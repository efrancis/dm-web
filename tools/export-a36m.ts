/**
 * Export the Amiga DM 3.6 data the game loads at runtime (the dungeon, the
 * graphics and sounds, the intro and the layout debug overlay) to public/a36m/:
 *
 *   node tools/export-a36m.ts [Graphics.DAT] [A36M DEFS.H] [output directory]
 *
 * Defaults: ../data-a36m/Graphics.DAT, ../ReDMCSB_pp/A36M/DEFS.H and
 * public/a36m/. Writes:
 *
 *   Dungeon.DAT  the English dungeon (compressed) from beside Graphics.DAT, as is
 *   graphics/, font.png, graphics.json, palettes.json
 *                every graphic as a PNG (tools/export-png.ts), read by
 *                src/data/a36m.ts; PNGs already replaced by larger ones
 *                (higher resolution) are kept
 *   sounds/NNN.wav every sound of SOUNDS (graphic NNN), 8-bit mono at the
 *                rate F0709 plays it
 *   SWSH.FTL     the FTL logo program, copied as is (src/ui/intro.ts reads its logo and sound)
 *   TITL.DAT     the title animation, copied as is
 *   layout.bin   graphic #696 as is (read by src/data/zoneLayout.ts)
 *   zones.json   { names: zone index -> DEFS.H C<nnn>_ZONE_* names,
 *                  sizes: graphic index -> [width, height] from the header }
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'
import { SOUNDS } from '../src/data/tables.ts'
import { exportPngs } from './export-png.ts'

const datPath = process.argv[2] ?? fileURLToPath(new URL('../../data-a36m/Graphics.DAT', import.meta.url))
const defsPath = process.argv[3] ?? fileURLToPath(new URL('../../ReDMCSB_pp/A36M/DEFS.H', import.meta.url))
const outDir = process.argv[4] ?? fileURLToPath(new URL('../public/a36m/', import.meta.url))

const dat = new GraphicsDat(new Uint8Array(readFileSync(datPath)))
const LAYOUT = 696

// Several names can share a number (DEFS.H reuses some for different views).
const names: Record<number, string[]> = {}
for (const m of readFileSync(defsPath, 'latin1').matchAll(/^#define [CM]\d+_ZONE_(\w+)\s+(\d+)\s*$/gm)) {
  const list = (names[Number(m[2])] ??= [])
  if (!list.includes(m[1])) list.push(m[1])
}
const sizes = Array.from({ length: dat.count }, (_, i) => {
  const s = dat.size(i)
  return [s.width, s.height]
})

/** PAL Amiga colour clock; F0709: ioa_Period = 72800 / SOUND_DATA.Period. */
const PAL_CLOCK_HZ = 3546895
const PERIOD_DIVIDEND = 72800

/**
 * A sound (a big-endian word sample count, then signed 8-bit samples; F0709
 * skips the word) as a WAV file: unsigned 8-bit mono at the Amiga's rate.
 */
function wav(raw: Uint8Array, period: number): Buffer {
  const samples = raw.subarray(2)
  const rate = Math.round(PAL_CLOCK_HZ / Math.floor(PERIOD_DIVIDEND / period))
  const out = Buffer.alloc(44 + samples.length)
  out.write('RIFF', 0, 'latin1')
  out.writeUInt32LE(36 + samples.length, 4)
  out.write('WAVEfmt ', 8, 'latin1')
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20) // PCM
  out.writeUInt16LE(1, 22) // mono
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate, 28) // bytes per second
  out.writeUInt16LE(1, 32) // block align
  out.writeUInt16LE(8, 34)
  out.write('data', 36, 'latin1')
  out.writeUInt32LE(samples.length, 40)
  samples.forEach((s, i) => (out[44 + i] = s ^ 0x80))
  return out
}

mkdirSync(outDir, { recursive: true })
rmSync(join(outDir, 'Graphics.DAT'), { force: true }) // loaded by older versions
exportPngs(dat, outDir, true)
mkdirSync(join(outDir, 'sounds'), { recursive: true })
for (const { graphicIndex, period } of SOUNDS) writeFileSync(join(outDir, 'sounds', `${graphicIndex}.wav`), wav(dat.raw(graphicIndex), period))
for (const name of ['Dungeon.DAT', 'SWSH.FTL', 'TITL.DAT']) writeFileSync(join(outDir, name), readFileSync(join(dirname(datPath), name)))
writeFileSync(join(outDir, 'layout.bin'), dat.raw(LAYOUT))
writeFileSync(join(outDir, 'zones.json'), JSON.stringify({ names: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v.join(' / ')])), sizes }) + '\n')
console.log(`Wrote Dungeon.DAT, ${SOUNDS.length} sounds, SWSH.FTL, TITL.DAT, layout.bin (${dat.raw(LAYOUT).length} bytes) and zones.json (${Object.keys(names).length} zone names) to ${outDir}`)
