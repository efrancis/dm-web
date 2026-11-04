import { ZONE_LIST } from '../ui/layout.ts'
import { drawInZone } from './zone.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * Outline each layout zone with a 1px border drawn on its outermost pixels,
 * plus a faint fill and a label with its origin and size.
 */
export function drawZoneOutlines(ctx: Ctx2D): void {
  for (const zone of ZONE_LIST) {
    drawInZone(ctx, zone, (c) => {
      c.globalAlpha = 0.15
      c.fillStyle = zone.debugColor
      c.fillRect(0, 0, zone.width, zone.height)
      c.globalAlpha = 1

      // fillRect strips rather than strokeRect: pixel-exact with no AA.
      c.fillRect(0, 0, zone.width, 1)
      c.fillRect(0, zone.height - 1, zone.width, 1)
      c.fillRect(0, 0, 1, zone.height)
      c.fillRect(zone.width - 1, 0, 1, zone.height)

      c.font = '8px monospace'
      c.textBaseline = 'top'
      c.fillText(zone.label, 3, 3)
      c.fillText(`${zone.x},${zone.y} ${zone.width}x${zone.height}`, 3, 12)
    })
  }
}
