import type { Zone } from '../ui/layout.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * Run `draw` with the context translated to the zone's origin and clipped to
 * its bounds, so each UI subsystem can draw in zone-local coordinates without
 * bleeding into its neighbours.
 */
export function drawInZone(ctx: Ctx2D, zone: Zone, draw: (ctx: Ctx2D) => void): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(zone.x, zone.y, zone.width, zone.height)
  ctx.clip()
  ctx.translate(zone.x, zone.y)
  draw(ctx)
  ctx.restore()
}
