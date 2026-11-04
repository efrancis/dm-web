/**
 * Check the zone layout port (src/data/zoneLayout.ts) against the A36M
 * source:
 *
 *   node tools/check-layout.ts [Graphics.DAT] [A36M COMMAND.C]
 *
 * Defaults: ../data-a36m/Graphics.DAT and ../ReDMCSB_pp/A36M/COMMAND.C (the
 * preprocessed source). Every MOUSE_INPUT table entry in COMMAND.C that
 * names a zone is resolved the way F0673_SetMouseInputBoxFromZone does
 * (F0638 GetZone, plus the viewport / centring offset for CM2 / CM3), and
 * printed with the box it gives. Only the tables F0672_InitializeAllMouseInput passes to F0673 are
 * checked. Zones missing from #696 are reported as unresolved: F0673 then
 * leaves the entry's box as it was (X1 negative, so it never matches).
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'
import { ZoneLayout } from '../src/data/zoneLayout.ts'

const datPath = process.argv[2] ?? fileURLToPath(new URL('../../data-a36m/Graphics.DAT', import.meta.url))
const commandPath = process.argv[3] ?? fileURLToPath(new URL('../../ReDMCSB_pp/A36M/COMMAND.C', import.meta.url))
const dat = new GraphicsDat(new Uint8Array(readFileSync(datPath)))
const layout = new ZoneLayout(dat.raw(696))
const source = readFileSync(commandPath, 'latin1')

/** G2067_i_ViewportScreenX / G2068_i_ViewportScreenY. */
const VIEWPORT_X = 0
const VIEWPORT_Y = 33

/** Tables F0672_InitializeAllMouseInput resolves. */
const initialized = new Set([...(/F0672_InitializeAllMouseInput[^{]*\{([^}]*)\}/.exec(source)?.[1] ?? '').matchAll(/F0673_SetMouseInputBoxFromZone\((\w+)\)/g)].map((m) => m[1]))
if (!initialized.size) throw new Error('F0672 not found in ' + commandPath)

let table = ''
let resolved = 0
let unresolved = 0
for (const line of source.split('\n')) {
  const t = /^MOUSE_INPUT (G\w+)\[/.exec(line)
  if (t) table = t[1]
  const m = /\{\s*C(\d+)_COMMAND_(\w+),\s*CM(\d)_\w+,\s*[CM](\d+)_ZONE_(\w+)/.exec(line)
  if (!m || !initialized.has(table)) continue
  const zoneIndex = Number(m[4])
  const z = layout.zone(zoneIndex)
  // F0673: CM1 screen relative, CM2 viewport relative (viewport at 0, 33), CM3 centred in the screen.
  const [dx, dy] = m[3] === '2' ? [VIEWPORT_X, VIEWPORT_Y] : m[3] === '3' ? [(320 - 224) >> 1, (200 - 136) >> 1] : [0, 0]
  const box = z && { x1: z.x + dx, x2: z.x + dx + z.width - 1, y1: z.y + dy, y2: z.y + dy + z.height - 1 }
  if (box) resolved++
  else unresolved++
  const note = box ? '' : 'UNRESOLVED'
  const where = box ? `x ${box.x1}..${box.x2} y ${box.y1}..${box.y2}` : '-'
  console.log(`${table.padEnd(52)} C${m[1]} ${m[2].padEnd(42)} CM${m[3]} zone ${String(zoneIndex).padStart(4)}  ${where.padEnd(24)} ${note}`)
}
console.log(`\n${resolved} zones resolved, ${unresolved} unresolved`)
