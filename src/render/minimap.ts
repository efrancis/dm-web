import { isDoorPassable } from '../dungeon/doors.ts'
import { type DungeonMap, Element, SquareMask, getDoor, getSquareAttributes, getSquareType } from '../dungeon/mockMap.ts'
import { type Party, relativeSquare } from '../dungeon/party.ts'
import type { Group } from '../creatures/groups.ts'
import type { Explosion, Projectile } from '../dungeon/projectiles.ts'
import { VIEWED_SQUARES, VIEWPORT_HEIGHT, VIEWPORT_WIDTH } from './a36m/viewport.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

const CELL = 4
/** Top-right corner of the dungeon view, inside a 1-pixel black margin. */
const ORIGIN_X = VIEWPORT_WIDTH - 42
/** C007_ZONE_VIEWPORT's position on the screen. */
const VIEWPORT_X = 0
const VIEWPORT_Y = 33
const ORIGIN_Y = 2

/**
 * Debug top-down map, overlaid on the top-right corner of the dungeon view
 * (the right-hand panel belongs to the spell and action areas): walls, open
 * squares, the squares the viewport is currently drawing, projectiles, and
 * the party with a nose pointing in its facing direction.
 */
export function drawMinimap(
  ctx: Ctx2D,
  map: DungeonMap,
  party: Party,
  projectiles: readonly Projectile[],
  explosions: readonly Explosion[],
  groups: readonly Group[],
): void {
  const c = ctx
  c.save()
  c.beginPath()
  c.rect(VIEWPORT_X, VIEWPORT_Y, VIEWPORT_WIDTH, VIEWPORT_HEIGHT)
  c.clip()
  c.translate(VIEWPORT_X, VIEWPORT_Y)
  {
    c.fillStyle = '#000'
    c.fillRect(ORIGIN_X - 2, ORIGIN_Y - 2, map.width * CELL + 3, map.height * CELL + 3)

    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        c.fillStyle = squareColor(map, x, y)
        c.fillRect(ORIGIN_X + x * CELL, ORIGIN_Y + y * CELL, CELL - 1, CELL - 1)
      }
    }

    // View cone: every square F0128 would look at.
    c.fillStyle = 'rgba(255, 255, 0, 0.25)'
    for (const square of VIEWED_SQUARES) {
      const sq = relativeSquare(party.direction, square.forward, square.right, party.x, party.y)
      if (sq.x < 0 || sq.y < 0 || sq.x >= map.width || sq.y >= map.height) continue
      c.fillRect(ORIGIN_X + sq.x * CELL, ORIGIN_Y + sq.y * CELL, CELL - 1, CELL - 1)
    }

    // Things sit in one of the square's four 2x2 quarter cells (0 NW, 1 NE, 2 SE, 3 SW).
    const quarter = (x: number, y: number, cell: number) => [ORIGIN_X + x * CELL + (cell === 1 || cell === 2 ? 2 : 0), ORIGIN_Y + y * CELL + (cell >= 2 ? 2 : 0)]
    c.fillStyle = '#ff2400'
    for (const e of explosions) c.fillRect(ORIGIN_X + e.x * CELL, ORIGIN_Y + e.y * CELL, CELL - 1, CELL - 1)
    // Creatures: red in their cells (a whole square when centred), brighter while attacking.
    for (const g of groups) {
      c.fillStyle = g.behavior === 6 ? '#ff4949' : '#b62424'
      if (g.centered) c.fillRect(ORIGIN_X + g.x * CELL, ORIGIN_Y + g.y * CELL, CELL - 1, CELL - 1)
      else
        for (const creature of g.creatures) {
          const [qx, qy] = quarter(g.x, g.y, creature.cell)
          c.fillRect(qx, qy, 1, 1)
        }
    }
    c.fillStyle = '#ffb600'
    for (const p of projectiles) {
      const [qx, qy] = quarter(p.x, p.y, p.cell)
      c.fillRect(qx, qy, 1, 1)
    }

    const px = ORIGIN_X + party.x * CELL
    const py = ORIGIN_Y + party.y * CELL
    c.fillStyle = '#ffdb00'
    c.fillRect(px + 1, py + 1, 1, 1)
    const nose = [
      [px + 1, py, 1, 1], // North
      [px + 2, py + 1, 1, 1], // East
      [px + 1, py + 2, 1, 1], // South
      [px, py + 1, 1, 1], // West
    ][party.direction]
    c.fillRect(nose[0], nose[1], nose[2], nose[3])
  }
  c.restore()
}

/** Walls grey, floor dark, doors brown (bright while they block the way), closed fake walls purple-grey (lighter if imaginary). */
function squareColor(map: DungeonMap, x: number, y: number): string {
  const type = getSquareType(map, x, y)
  if (type === Element.Wall) return '#6d6d6d'
  if (type === Element.Stairs) return '#b0b040'
  if (type === Element.Door) return isDoorPassable(getDoor(map, x, y)!) ? '#6d4924' : '#db6d24'
  const attributes = getSquareAttributes(map, x, y)
  if (type === Element.FakeWall && !(attributes & SquareMask.FakeWallOpen)) return attributes & SquareMask.FakeWallImaginary ? '#8a7a9a' : '#6d5d7d'
  if (type === Element.Pit) return attributes & SquareMask.PitOpen ? '#000000' : '#3a2a3a'
  if (type === Element.Teleporter) return attributes & SquareMask.TeleporterOpen ? '#2449db' : '#24306d'
  return '#242424'
}
