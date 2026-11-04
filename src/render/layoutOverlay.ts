/**
 * Debug overlay for the Amiga 3.6 zone layout (src/data/zoneLayout.ts),
 * drawn over the running game to compare it with what dm-web draws now.
 * Loads public/a36m/layout.bin and zones.json (tools/export-a36m.ts).
 *
 * Modes:
 *   ui      every zone that resolves as a box (F0638 GetZone): UI areas and
 *           mouse boxes, plus boxes inside the viewport
 *   walls   the 16 wall zones (C702-C717) with the size of wall set 0's
 *           bitmaps, i.e. where 3.6 draws each visible wall
 *   points  the anchor point of every other zone inside the viewport
 *           (ornaments, objects, creatures, projectiles...), one dot each
 *
 * Viewport zones are relative to the viewport box (record 4, inside the
 * 224 x 136 box 3), which zone 7 places at 0, 33 on screen.
 */

import { type ResolvedZone, ZoneLayout } from '../data/zoneLayout.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

export type LayoutOverlayMode = 'off' | 'ui' | 'walls' | 'points'
const MODES: readonly LayoutOverlayMode[] = ['off', 'ui', 'walls', 'points']

/** A36M G2067_i_ViewportScreenX / G2068_i_ViewportScreenY. */
const VIEWPORT_X = 0
const VIEWPORT_Y = 33
/** Layout record every viewport-relative zone descends from. */
const VIEWPORT_ORIGIN_RECORD = 4

/** C702..C717 wall zones, and the wall set slot (G2107 order D0R..D3C) drawn in each. */
const WALL_ZONES: readonly [zone: number, slot: number][] = [
  [702, 11], [703, 10], [704, 14], [705, 13], [706, 12], [707, 6], [708, 5], [709, 9],
  [710, 8], [711, 7], [712, 4], [713, 3], [714, 2], [715, 4], [716, 1], [717, 0],
]
/** M646_GRAPHIC_FIRST_WALL_SET + 7 door frame graphics: wall set 0's 15 wall bitmaps. */
const FIRST_WALL_BITMAP = 86 + 7

interface Shape {
  readonly zone: number
  readonly box: ResolvedZone
}

export class LayoutOverlay {
  mode: LayoutOverlayMode = 'off'
  private readonly shapes = new Map<LayoutOverlayMode, Shape[]>()
  private readonly layout: ZoneLayout
  private readonly names: Record<string, string>

  private constructor(layout: ZoneLayout, names: Record<string, string>, sizes: readonly (readonly [number, number])[]) {
    this.layout = layout
    this.names = names
    const ui: Shape[] = []
    const points: Shape[] = []
    const wallZones = new Set(WALL_ZONES.map(([z]) => z))
    for (const zone of layout.indices()) {
      const record = layout.record(zone)
      if (!record || record.type === 9 || wallZones.has(zone)) continue
      const box = layout.zone(zone)
      if (box) ui.push({ zone, box: this.toScreen(zone, box) })
      else if (this.inViewport(zone)) {
        const point = layout.resolve(zone, 1, 1)
        if (point) points.push({ zone, box: this.toScreen(zone, point) })
      }
    }
    const walls: Shape[] = []
    for (const [zone, slot] of WALL_ZONES) {
      const [width, height] = sizes[FIRST_WALL_BITMAP + slot]
      const box = layout.resolve(zone, width, height)
      if (box) walls.push({ zone, box: this.toScreen(zone, box) })
    }
    this.shapes.set('ui', ui)
    this.shapes.set('walls', walls)
    this.shapes.set('points', points)
  }

  /** Load the exported layout, or null if public/a36m/ has not been generated. */
  static async load(baseUrl = './a36m/'): Promise<LayoutOverlay | null> {
    try {
      const [bin, json] = await Promise.all([fetch(`${baseUrl}layout.bin`), fetch(`${baseUrl}zones.json`)])
      if (!bin.ok || !json.ok) return null
      const { names, sizes } = (await json.json()) as { names: Record<string, string>; sizes: [number, number][] }
      return new LayoutOverlay(new ZoneLayout(new Uint8Array(await bin.arrayBuffer())), names, sizes)
    } catch {
      return null
    }
  }

  cycle(): void {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]
  }

  /** Number and DEFS.H name of the zones under (x, y) in the current mode, smallest first. */
  zonesAt(x: number, y: number): string[] {
    const hits = (this.shapes.get(this.mode) ?? []).filter(({ box }) => this.mode === 'points'
      ? Math.abs(box.x - x) <= 1 && Math.abs(box.y - y) <= 1
      : x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)
    hits.sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height)
    return hits.map(({ zone, box }) => `${zone} ${this.names[zone] ?? '?'} ${box.x},${box.y} ${box.width}x${box.height}`)
  }

  draw(ctx: Ctx2D): void {
    const shapes = this.shapes.get(this.mode)
    if (!shapes) return
    ctx.save()
    for (const { zone, box } of shapes) {
      ctx.fillStyle = colorFor(zone)
      if (this.mode === 'points') {
        ctx.fillRect(box.x - 1, box.y, 3, 1)
        ctx.fillRect(box.x, box.y - 1, 1, 3)
        continue
      }
      ctx.fillRect(box.x, box.y, box.width, 1)
      ctx.fillRect(box.x, box.y + box.height - 1, box.width, 1)
      ctx.fillRect(box.x, box.y, 1, box.height)
      ctx.fillRect(box.x + box.width - 1, box.y, 1, box.height)
    }
    ctx.restore()
  }

  private inViewport(zone: number): boolean {
    for (let r = this.layout.record(zone), index = zone; r; index = r.parent, r = this.layout.record(r.parent)) {
      if (index === VIEWPORT_ORIGIN_RECORD) return true
    }
    return false
  }

  private toScreen(zone: number, box: ResolvedZone): ResolvedZone {
    return this.inViewport(zone) ? { ...box, x: box.x + VIEWPORT_X, y: box.y + VIEWPORT_Y } : box
  }
}

/** A stable colour per hundred of zone numbers, so related zones share one. */
function colorFor(zone: number): string {
  const hue = (Math.floor(zone / 100) * 47) % 360
  return `hsl(${hue} 100% 60%)`
}
