import { type Door, isDoorFacing } from '../dungeon/doors.ts'
import {
  type DungeonMap,
  Element,
  SquareMask,
  getChampionPortrait,
  getDoor,
  getFloorOrnament,
  getInscription,
  getSquareAttributes,
  getSquareType,
  getStairs,
  getWallOrnament,
} from '../dungeon/mockMap.ts'
import { type Direction, type Party, normalizeDirection, relativeSquare } from '../dungeon/party.ts'
import type { Group } from '../creatures/groups.ts'
import type { Explosion, Projectile } from '../dungeon/projectiles.ts'
import type { FloorItem } from '../items/items.ts'
import { ZONES } from '../ui/layout.ts'
import { drawSquareCreatures } from './creatureSprites.ts'
import { doorSprite, drawDoorFrame, drawDoorFrameD0C } from './doorSprites.ts'
import { doorTexture } from './doorTextures.ts'
import { drawAlcoveObjects, drawSquareObjects } from './objectSprites.ts'
import { type MapPalette, applyDungeonViewPalette } from './dungeonPalette.ts'
import { drawCeilingPit, drawFloorPit, drawTeleporterField } from './pitSprites.ts'
import { type CellHalf, drawSquareThings } from './projectileSprites.ts'
import { VIEW_FLOORS, VIEW_WALLS, type ViewFace, ViewWall, doorButtonSprite, drawFloorOrnament, drawWallFace } from './sprites.ts'
import { drawStairs } from './stairsSprites.ts'
import { drawFloorAndCeilingBitmaps, drawWallBitmap, drawWallPatchBehindInscription, isViewFlipped } from './wallSprites.ts'
import {
  type Box,
  CEILING_BANDS,
  DOOR_BUTTON_BOXES,
  DOOR_FRAME_D0C,
  DOOR_FRAME_PIECES,
  DOOR_SLABS,
  DRAW_ORDER,
  type DoorSlab,
  FLOOR_BANDS,
  type Face,
  VIEWPORT_HEIGHT,
  VIEWPORT_WIDTH,
  type ViewSlot,
  ViewSquare,
  WALL_FRAME_BOXES,
  WALL_SHAPES,
} from './viewFrames.ts'
import { drawInZone } from './zone.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

export interface RendererOptions {
  /** Walls, floor and ceiling from the original wall set and floor set bitmaps; off: flat-shaded polygons. */
  wallBitmaps: boolean
  /** Outlined polygon walls over a black void (overrides wallBitmaps). */
  wireframe: boolean
  /** Flat-shaded floor/ceiling: alternate each depth's band shade by map-square parity, so steps are visible. */
  stripedFloor: boolean
  /**
   * Doors move one state per game tick. 'dm' shows DM's five states (open,
   * 1/4, 1/2, 3/4, closed) as they are; 'smooth' slides between them.
   */
  doorMotion: 'smooth' | 'dm'
}

/** Atari ST palette entry: 3 bits per channel (0-7). */
function st(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round((v * 255) / 7)
  return `rgb(${c(r)},${c(g)},${c(b)})`
}

/** Front faces, indexed by depth (depth 0 has no visible front face). */
const FRONT_COLORS = [st(6, 6, 6), st(5, 5, 5), st(4, 4, 4), st(3, 3, 3)]
/** Side faces, indexed by the depth of their near edge. */
const SIDE_COLORS = [st(4, 4, 4), st(3, 3, 3), st(2, 2, 2), st(1, 1, 1)]
const WIRE_COLORS = [st(7, 7, 7), st(6, 6, 6), st(5, 5, 5), st(4, 4, 4)]
const EDGE_COLOR = st(0, 0, 0)
const FLOOR_COLORS = [st(3, 3, 2), st(2, 2, 2)]
const CEILING_COLORS = [st(2, 2, 2), st(1, 1, 1)]
const VOID_COLOR = st(0, 0, 0)

/** What else is in the dungeon view besides the map. */
export interface ViewContents {
  readonly projectiles: readonly Projectile[]
  readonly explosions: readonly Explosion[]
  /** G304_i_DungeonViewPaletteIndex: 0 brightest .. 5 darkest (F337). */
  readonly paletteIndex: number
  /** How far through the current game tick we are (0-1), for smooth door motion. */
  readonly tickProgress: number
  /** F175_GROUP_GetThing: the creature group on a square, if any. */
  readonly groupAt: (x: number, y: number) => Group | undefined
  /** The objects lying on a square. */
  readonly floorItemsAt: (x: number, y: number) => readonly FloorItem[]
  /** The map's dungeon view colours (with its creatures' replacement colours). */
  readonly palette: MapPalette
  /** Whether the square on the level above is an open pit (F112 draws the hole in the ceiling). */
  readonly ceilingPitAt: (x: number, y: number) => boolean
  /** The game tick: teleporter fields shimmer each time it changes. */
  readonly gameTime: number
}

/**
 * DM's 2.5D viewport: the wall set and floor set bitmaps blitted through
 * their fixed frames (wallSprites.ts), or flat-shaded polygons in their place
 * (options.wallBitmaps off, or wireframe). All geometry is the fixed
 * screen-space tables in viewFrames.ts; nothing is projected at runtime.
 *
 * Mirrors F128_rzzz_DUNGEONVIEW_Draw: floor and ceiling first (F098), then
 * every view square from depth 3 to depth 0 in painter's order, each wall
 * clipped to its G163 frame box.
 */
export class Renderer {
  readonly options: RendererOptions
  /**
   * G291_aauc_DungeonViewClickableBoxes for view cells 0-3, from the last
   * draw: where the top object of each reachable pile is (viewport-local).
   */
  readonly objectGrabBoxes: (Box | null)[] = [null, null, null, null]
  /**
   * G291's C05_VIEW_CELL_DOOR_BUTTON_OR_WALL_ORNAMENT for a wall, from the
   * last draw: the box of the ornament on the wall ahead (null if it has none).
   */
  frontOrnamentBox: Box | null = null

  constructor(options: Partial<RendererOptions> = {}) {
    this.options = { wallBitmaps: true, wireframe: false, stripedFloor: true, doorMotion: 'smooth', ...options }
  }

  /** Draw the party's view into the viewport zone. */
  draw(ctx: Ctx2D, map: DungeonMap, party: Party, contents: ViewContents): void {
    this.objectGrabBoxes.fill(null)
    this.frontOrnamentBox = null
    const { direction } = party
    const flipped = isViewFlipped(party.x, party.y, direction)
    const bitmaps = this.options.wallBitmaps && !this.options.wireframe
    drawInZone(ctx, ZONES.viewport, (c) => {
      if (bitmaps) drawFloorAndCeilingBitmaps(c, flipped)
      else this.drawFloorAndCeiling(c, party)
      for (const slot of DRAW_ORDER) {
        const sq = relativeSquare(direction, slot.depth, slot.lateral, party.x, party.y)
        const type = getSquareType(map, sq.x, sq.y)
        const stairs = getStairs(map, sq.x, sq.y)
        if (stairs && bitmaps) {
          // F172: stairs are seen from the front when the party faces along them.
          drawStairs(c, slot.square, stairs.up, stairs.northSouth === (direction % 2 === 0))
          if (slot.square !== ViewSquare.D0L && slot.square !== ViewSquare.D0R) this.drawThings(c, slot, sq, direction, contents, 'all')
        } else if (type === Element.Wall) {
          if (bitmaps) drawWallBitmap(c, slot.square, flipped)
          else this.drawWall(c, slot)
          if (!stairs) this.drawWallOrnaments(c, slot, map, sq.x, sq.y, direction, contents, () => bitmaps && drawWallPatchBehindInscription(c, flipped))
        } else if (type === Element.Door) {
          // The door stands across the middle of its square. F112 draws ceiling pits on door squares seen side-on only.
          if (!isDoorFacing(getDoor(map, sq.x, sq.y)!, direction) && contents.ceilingPitAt(sq.x, sq.y)) drawCeilingPit(c, slot.square)
          this.drawThings(c, slot, sq, direction, contents, 'far')
          this.drawDoorSquare(c, slot, sq, getDoor(map, sq.x, sq.y)!, direction, contents, bitmaps)
          this.drawThings(c, slot, sq, direction, contents, 'doorNear')
        } else {
          // F172: a closed pit looks like corridor; an open one is a hole (faint if invisible).
          const attributes = getSquareAttributes(map, sq.x, sq.y)
          if (type === Element.Pit && attributes & SquareMask.PitOpen) drawFloorPit(c, slot.square, (attributes & SquareMask.PitInvisible) !== 0)
          // F108, drawn over open pits too (BUG0_64).
          const viewFloor = VIEW_FLOORS[slot.square]
          const floorOrnament = viewFloor === undefined ? null : getFloorOrnament(map, sq.x, sq.y)
          if (floorOrnament !== null) drawFloorOrnament(c, floorOrnament, viewFloor!)
          if (contents.ceilingPitAt(sq.x, sq.y)) drawCeilingPit(c, slot.square)
          this.drawThings(c, slot, sq, direction, contents, 'all')
          // An open, visible teleporter's field covers everything on its square.
          const fieldMask = SquareMask.TeleporterOpen | SquareMask.TeleporterVisible
          if (type === Element.Teleporter && (attributes & fieldMask) === fieldMask) drawTeleporterField(c, slot.square, contents.gameTime)
        }
      }
    })
    const { x, y, width, height } = ZONES.viewport
    applyDungeonViewPalette(ctx, x, y, width, height, contents.paletteIndex, contents.palette)
  }

  /** Objects, creatures, projectiles and explosions on a view square (F115_DUNGEONVIEW_DrawObjectsCreaturesProjectilesExplosions, in part). */
  private drawThings(ctx: Ctx2D, slot: ViewSlot, sq: { x: number; y: number }, direction: Direction, contents: ViewContents, half: CellHalf): void {
    drawSquareObjects(ctx, contents.floorItemsAt(sq.x, sq.y), slot.square, direction, half, this.objectGrabBoxes)
    const group = contents.groupAt(sq.x, sq.y)
    if (group) drawSquareCreatures(ctx, group, slot.square, slot.depth, direction, half, contents.palette)
    const here = <T extends { x: number; y: number }>(things: readonly T[]) => things.filter((t) => t.x === sq.x && t.y === sq.y)
    const projectiles = here(contents.projectiles)
    const explosions = here(contents.explosions)
    if (projectiles.length || explosions.length) {
      drawSquareThings(ctx, slot.depth, slot.lateral, direction, projectiles, explosions, half)
    }
  }

  /**
   * F098 equivalent: fixed ceiling rows 0-28, black void 29-65, floor rows
   * 66-135, each split into one horizontal band per depth.
   */
  private drawFloorAndCeiling(ctx: Ctx2D, party: Party): void {
    ctx.fillStyle = VOID_COLOR
    ctx.fillRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT)
    if (this.options.wireframe) return

    for (let depth = 0; depth < FLOOR_BANDS.length; depth++) {
      const sq = relativeSquare(party.direction, depth, 0, party.x, party.y)
      const parity = this.options.stripedFloor ? (sq.x + sq.y) & 1 : 0
      fillRows(ctx, FLOOR_BANDS[depth], FLOOR_COLORS[parity])
      fillRows(ctx, CEILING_BANDS[depth], CEILING_COLORS[parity])
    }
  }

  private drawWall(ctx: Ctx2D, slot: ViewSlot): void {
    const { front, side } = WALL_SHAPES[slot.square]
    if (!front && !side) return // D0C: the party is standing in it.

    ctx.save()
    clipToBox(ctx, WALL_FRAME_BOXES[slot.square])
    if (side) this.drawFace(ctx, side, SIDE_COLORS[slot.depth], WIRE_COLORS[slot.depth])
    if (front) this.drawFace(ctx, front, FRONT_COLORS[slot.depth], WIRE_COLORS[slot.depth])
    ctx.restore()
  }

  /**
   * F116-F124's walls: the ornament, inscription or mirror on each wall face
   * visible in this view square (side face first, then front), and the
   * objects in an alcove seen face-on.
   */
  private drawWallOrnaments(ctx: Ctx2D, slot: ViewSlot, map: DungeonMap, x: number, y: number, direction: Direction, contents: ViewContents, patchWall: () => void): void {
    for (const { face, viewWall } of VIEW_WALLS[slot.square] ?? []) {
      const side = faceDirection(face, direction)
      const portrait = viewWall === ViewWall.D1CFront ? getChampionPortrait(map, x, y) : null
      const wallFace = { ornament: getWallOrnament(map, x, y, side), inscription: getInscription(map, x, y, side), portrait }
      const { alcove, clickBox } = drawWallFace(ctx, wallFace, viewWall, patchWall)
      if (clickBox) this.frontOrnamentBox = clickBox
      if (alcove && face === 'front') drawAlcoveObjects(ctx, contents.floorItemsAt(x, y), slot.square, direction)
    }
  }

  /**
   * A door square (F116-F127, C17_ELEMENT_DOOR_FRONT case): frame, then the
   * door button, then the door on top. Doors seen side-on are not drawn,
   * except the frame edge straight ahead when standing in the doorway.
   */
  private drawDoorSquare(ctx: Ctx2D, slot: ViewSlot, sq: { x: number; y: number }, door: Door, direction: Direction, contents: ViewContents, bitmaps: boolean): void {
    const facing = isDoorFacing(door, direction)
    if (slot.square === ViewSquare.D0C) {
      if (facing) return
      if (bitmaps) drawDoorFrameD0C(ctx)
      else for (const face of DOOR_FRAME_D0C) this.drawFace(ctx, face, FRONT_COLORS[0], WIRE_COLORS[0])
      return
    }
    if (!facing) return

    if (bitmaps) drawDoorFrame(ctx, slot.square)
    else {
      for (const face of DOOR_FRAME_PIECES[slot.square] ?? []) {
        const isBevel = face.top1 !== face.top2 || face.bottom1 !== face.bottom2
        this.drawFace(ctx, face, isBevel ? SIDE_COLORS[slot.depth] : FRONT_COLORS[slot.depth], WIRE_COLORS[slot.depth])
      }
    }
    const buttonBox = DOOR_BUTTON_BOXES[slot.square]
    if (door.button && buttonBox) ctx.drawImage(doorButtonSprite(slot.square), buttonBox.x1, buttonBox.y1)
    const slab = DOOR_SLABS[slot.square]
    if (!slab) return
    // F111 flips animated doors with M05_RANDOM each draw; here they change once per game tick.
    const random = (contents.gameTime * 31 + sq.x * 7 + sq.y * 13) & 3
    const texture = bitmaps ? doorSprite(door, slot.depth, random) : doorTexture(door.style, slot.depth, slab.width, slab.height, this.options.wireframe ? 'wire' : 'solid')
    this.drawDoorSlab(ctx, slab, door, texture, contents.tickProgress)
  }

  /**
   * F111_DUNGEONVIEW_DrawDoor: crop the closed-door image to the door's
   * state. A vertical door hangs from the top showing its bottom rows; a
   * split door shows the inner edges of its two halves. A destroyed door is
   * drawn closed (its image has the hole).
   */
  private drawDoorSlab(ctx: Ctx2D, slab: DoorSlab, door: Door, tex: OffscreenCanvas, tickProgress: number): void {
    // Doors move one state per tick; 'smooth' slides between the last two states.
    const closed = door.destroyed ? 1 : this.options.doorMotion === 'dm' ? door.closed : door.previousClosed + (door.closed - door.previousClosed) * tickProgress
    if (closed <= 0) return
    const { x, width: w, top, height: h } = slab

    ctx.save()
    clipToBox(ctx, slab.clip)
    if (door.mechanism === 'vertical' || door.destroyed) {
      const rows = h - Math.floor((1 - closed) * h)
      if (rows > 0) ctx.drawImage(tex, 0, h - rows, w, rows, x, top, w, rows)
    } else {
      const half = w / 2
      const cols = Math.round(closed * half)
      if (cols > 0) {
        ctx.drawImage(tex, half - cols, 0, cols, h, x, top, cols, h)
        ctx.drawImage(tex, half, 0, cols, h, x + w - cols, top, cols, h)
      }
    }
    ctx.restore()
  }

  /**
   * Rasterise a face column by column, interpolating its straight top and
   * bottom edges between the two end columns. Drawn with fillRect only, so
   * the result stays pixel-crisp (no anti-aliasing).
   */
  private drawFace(ctx: Ctx2D, face: Face, fill: string, wire: string): void {
    const { x1, x2, top1, top2, bottom1, bottom2 } = face
    const { wireframe } = this.options
    const span = x2 - x1

    for (let x = Math.max(0, x1); x <= Math.min(VIEWPORT_WIDTH - 1, x2); x++) {
      const t = span === 0 ? 0 : (x - x1) / span
      const top = Math.round(top1 + (top2 - top1) * t)
      const bottom = Math.round(bottom1 + (bottom2 - bottom1) * t)
      const h = bottom - top + 1
      if (h <= 0) continue

      // Wireframe still fills (with the void colour) so nearer faces hide
      // farther edges: the painter's algorithm is the hidden-line removal.
      ctx.fillStyle = wireframe ? VOID_COLOR : fill
      ctx.fillRect(x, top, 1, h)
      ctx.fillStyle = wireframe ? wire : EDGE_COLOR
      if (x === x1 || x === x2) {
        ctx.fillRect(x, top, 1, h)
      } else {
        ctx.fillRect(x, top, 1, 1)
        ctx.fillRect(x, bottom, 1, 1)
      }
    }
  }
}

/** Absolute side (0 N .. 3 W) of a wall square that a view face shows. */
function faceDirection(face: ViewFace, direction: Direction): Direction {
  const offset = face === 'front' ? 2 : face === 'right' ? 1 : 3
  return normalizeDirection(direction + offset)
}

function fillRows(ctx: Ctx2D, [y1, y2]: readonly [number, number], color: string): void {
  ctx.fillStyle = color
  ctx.fillRect(0, y1, VIEWPORT_WIDTH, y2 - y1 + 1)
}

function clipToBox(ctx: Ctx2D, box: Box): void {
  ctx.beginPath()
  ctx.rect(box.x1, box.y1, box.x2 - box.x1 + 1, box.y2 - box.y1 + 1)
  ctx.clip()
}

