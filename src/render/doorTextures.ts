import type { DoorStyle } from '../dungeon/doors.ts'

/** Atari ST palette entry: 3 bits per channel (0-7). */
function st(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round((v * 255) / 7)
  return `rgb(${c(r)},${c(g)},${c(b)})`
}

/** Indexed by depth 1-3 (index 0 unused: there is no door slab at depth 0). */
const WOOD = ['', st(5, 3, 1), st(4, 2, 1), st(3, 2, 1)]
const WOOD_SEAM = ['', st(3, 2, 0), st(2, 1, 0), st(2, 1, 0)]
const IRON = ['', st(2, 2, 2), st(2, 2, 2), st(1, 1, 1)]
const BARS = ['', st(4, 4, 4), st(3, 3, 3), st(2, 2, 2)]
const OUTLINE = st(0, 0, 0)
const WIRE = ['', st(6, 6, 6), st(5, 5, 5), st(4, 4, 4)]

export type DoorTextureMode = 'solid' | 'wire'

const cache = new Map<string, OffscreenCanvas>()

/**
 * A closed door drawn at full size for one depth (96x88, 64x61 or 48x41, the
 * sizes of DM's door bitmaps). Partially closed doors are crops of this
 * image, as DM crops its door bitmaps through the DOOR_FRAMES boxes.
 *
 * Wood: vertical planks, two iron bands, dark outline. Portcullis: a
 * see-through grid of bars. Wire mode draws the same lines over black
 * (wood) or nothing (portcullis) in the wireframe colour.
 */
export function doorTexture(style: DoorStyle, depth: number, width: number, height: number, mode: DoorTextureMode): OffscreenCanvas {
  const key = `${style}|${depth}|${width}x${height}|${mode}`
  let tex = cache.get(key)
  if (tex) return tex
  tex = new OffscreenCanvas(width, height)
  const ctx = tex.getContext('2d')
  if (!ctx) throw new Error('Offscreen 2D canvas context unavailable')
  const line = mode === 'wire' ? WIRE[depth] : null

  if (style === 'wood') {
    ctx.fillStyle = mode === 'wire' ? OUTLINE : WOOD[depth]
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = line ?? WOOD_SEAM[depth]
    const planks = 6
    for (let i = 1; i < planks; i++) ctx.fillRect(Math.round((i * width) / planks), 0, 1, height)
    const band = Math.max(1, Math.round(height / 22))
    ctx.fillStyle = line ?? IRON[depth]
    for (const at of [0.22, 0.72]) ctx.fillRect(0, Math.round(at * height), width, band)
    ctx.fillStyle = line ?? OUTLINE
    ctx.fillRect(0, 0, width, 1)
    ctx.fillRect(0, height - 1, width, 1)
    ctx.fillRect(0, 0, 1, height)
    ctx.fillRect(width - 1, 0, 1, height)
  } else {
    const bar = Math.max(1, Math.round(width / 40))
    ctx.fillStyle = line ?? BARS[depth]
    const columns = 7
    for (let i = 0; i <= columns; i++) {
      const x = Math.min(width - bar, Math.round((i * (width - bar)) / columns))
      ctx.fillRect(x, 0, bar, height)
    }
    const rows = 5
    for (let i = 1; i <= rows; i++) ctx.fillRect(0, Math.round((i * height) / (rows + 1)), width, bar)
    ctx.fillRect(0, height - bar, width, bar)
  }
  cache.set(key, tex)
  return tex
}
