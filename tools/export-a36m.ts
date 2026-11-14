/**
 * Export the Amiga DM 3.6 data the game loads at runtime (the dungeon, the
 * dungeon view's graphics, the intro and the layout debug overlay) to public/a36m/:
 *
 *   node tools/export-a36m.ts [Graphics.DAT] [A36M DEFS.H] [output directory]
 *
 * Defaults: ../data-a36m/Graphics.DAT, ../ReDMCSB_pp/A36M/DEFS.H and
 * public/a36m/. Writes:
 *
 *   Dungeon.DAT  the English dungeon (compressed) from beside Graphics.DAT, as is
 *   Graphics.DAT copied as is (src/data/a36m.ts decodes it in the browser)
 *   SWSH.FTL     the FTL logo program, copied as is (src/ui/intro.ts reads its logo and sound)
 *   TITL.DAT     the title animation, copied as is
 *   layout.bin   graphic #696 as is (read by src/data/zoneLayout.ts)
 *   zones.json   { names: zone index -> DEFS.H C<nnn>_ZONE_* names,
 *                  sizes: graphic index -> [width, height] from the header }
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'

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

mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'Graphics.DAT'), readFileSync(datPath))
for (const name of ['Dungeon.DAT', 'SWSH.FTL', 'TITL.DAT']) writeFileSync(join(outDir, name), readFileSync(join(dirname(datPath), name)))
writeFileSync(join(outDir, 'layout.bin'), dat.raw(LAYOUT))
writeFileSync(join(outDir, 'zones.json'), JSON.stringify({ names: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, v.join(' / ')])), sizes }) + '\n')
console.log(`Wrote Dungeon.DAT, Graphics.DAT, SWSH.FTL, TITL.DAT, layout.bin (${dat.raw(LAYOUT).length} bytes) and zones.json (${Object.keys(names).length} zone names) to ${outDir}`)
