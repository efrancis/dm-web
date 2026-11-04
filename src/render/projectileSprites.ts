import { CENTERED_CELL, type Explosion, ExplosionType, type Projectile } from '../dungeon/projectiles.ts'
import type { Direction } from '../dungeon/party.ts'
import { paletteColor } from './bitmap.ts'
import { objectFloorSprite } from './objectSprites.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * Perspective fitted to the centre wall faces in viewFrames.ts: the front
 * face of D1C, D2C and D3C (planes z = 1, 2, 3, where depth d spans
 * z = d..d+1) is 297 / (z + 0.857) pixels wide, centred on x = 111.5.
 * DM blits projectile bitmaps at fixed per-cell positions instead
 * (G210-G218); this stands in until those bitmaps are used.
 */
const EYE_OFFSET = 0.857
const PLANE_WIDTH = 297
const CENTER_X = 111.5
/** Mid-height between the fitted ceiling (40.4 - 58.3s) and floor (36.1 + 154s) edges. */
const centerY = (s: number) => (40.4 - 58.3 * s + 36.1 + 154 * s) / 2

/** Colours by explosion type: [outer, inner, core]. */
const COLORS: Record<ExplosionType, readonly [number, number, number]> = {
  [ExplosionType.Fireball]: [8, 9, 11],
  [ExplosionType.Slime]: [6, 7, 7],
  [ExplosionType.LightningBolt]: [14, 13, 15],
  [ExplosionType.HarmNonMaterial]: [1, 13, 15],
  [ExplosionType.OpenDoor]: [4, 4, 15],
  [ExplosionType.PoisonBolt]: [6, 7, 11],
  [ExplosionType.PoisonCloud]: [6, 7, 7],
  [ExplosionType.Smoke]: [12, 1, 2],
}

/**
 * Which things to draw on a square. 'far' (drawn before a door) is the
 * projectiles beyond the door; 'doorNear' (after it) is the nearer
 * projectiles plus every explosion, so a blast on a closed door isn't hidden
 * behind it. DM orders explosions by cell like everything else, but its
 * explosion bitmaps aren't these placeholder discs. 'all' is everything.
 */
/** The perspective scale of the party's own front cells (z = 0.75). */
const NATIVE_SIZE_SCALE = 1 / (0.75 + EYE_OFFSET)

export type CellHalf = 'far' | 'doorNear' | 'all'

/** View-relative cell: 0 front-left, 1 front-right, 2 back-right, 3 back-left; centred stays centred. */
const relativeCell = (cell: number, direction: Direction) => (cell === CENTERED_CELL ? cell : (cell - direction + 4) & 3)
const isFar = (relCell: number) => relCell < 2

/** Screen position and scale of cell `relCell` of the view square at `depth`, `lateral`. */
function project(depth: number, lateral: number, relCell: number) {
  const centered = relCell === CENTERED_CELL
  const z = depth + (centered ? 0.5 : isFar(relCell) ? 0.75 : 0.25)
  const s = 1 / (z + EYE_OFFSET)
  const side = centered ? 0 : relCell === 0 || relCell === 3 ? -0.25 : 0.25
  return { x: CENTER_X + (lateral + side) * PLANE_WIDTH * s, y: centerY(s), s }
}

/** A pixel-crisp filled disc (no anti-aliasing). */
function disc(ctx: Ctx2D, cx: number, cy: number, r: number, color: number): void {
  if (r < 0.5) return
  ctx.fillStyle = paletteColor(color)
  const top = Math.round(cy - r)
  const bottom = Math.round(cy + r)
  for (let y = top; y <= bottom; y++) {
    const dy = y - cy
    const half = Math.sqrt(Math.max(0, r * r - dy * dy))
    const x1 = Math.round(cx - half)
    const x2 = Math.round(cx + half)
    if (x2 >= x1) ctx.fillRect(x1, y, x2 - x1 + 1, 1)
  }
}

/** Projectiles and explosions on one view square, in viewport-local coordinates. */
export function drawSquareThings(
  ctx: Ctx2D,
  depth: number,
  lateral: number,
  direction: Direction,
  projectiles: readonly Projectile[],
  explosions: readonly Explosion[],
  half: CellHalf,
): void {
  // Farther cells first, so nearer ones overlap them.
  const byDistance = <T extends { cell: number }>(things: readonly T[], include: (rel: number) => boolean) =>
    things
      .map((thing) => ({ thing, rel: relativeCell(thing.cell, direction) }))
      .filter(({ rel }) => include(rel))
      .sort((a, b) => Number(!isFar(a.rel)) - Number(!isFar(b.rel)))
  const inHalf = (rel: number) => half === 'all' || (half === 'far') === isFar(rel)

  for (const { thing, rel } of byDistance(explosions, () => half !== 'far')) {
    const { x, y, s } = project(depth, lateral, rel)
    const [outer, inner, core] = COLORS[thing.type]
    // Bigger blasts for stronger attacks, as F115 scales explosion bitmaps by attack.
    const r = PLANE_WIDTH * s * (0.12 + Math.min(thing.attack, 255) / 1500)
    disc(ctx, x, y, r, outer)
    disc(ctx, x, y, r * 0.7, inner)
    disc(ctx, x, y, r * 0.35, core)
  }
  for (const { thing, rel } of byDistance(projectiles, inHalf)) {
    const { x, y, s } = project(depth, lateral, rel)
    if (thing.item) {
      // A thrown object: its floor bitmap (DM has dedicated projectile bitmaps,
      // not extracted yet), native size in the party's own front cells.
      const image = objectFloorSprite(thing.item)
      const w = Math.max(2, Math.round((image.width * s) / NATIVE_SIZE_SCALE))
      const h = Math.max(1, Math.round((image.height * s) / NATIVE_SIZE_SCALE))
      ctx.drawImage(image, Math.round(x - w / 2), Math.round(y - h / 2), w, h)
      continue
    }
    if (thing.type === null) continue
    const [outer, inner, core] = COLORS[thing.type]
    const r = PLANE_WIDTH * s * 0.06
    disc(ctx, x, y, r, outer)
    disc(ctx, x, y, r * 0.65, inner)
    disc(ctx, x, y, r * 0.3, core)
  }
}
