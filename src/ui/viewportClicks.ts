import { type Box, boxContains } from '../core/geometry.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { isDoorFacing } from '../dungeon/doors.ts'
import { type Dungeon, Element, getDoor, getSquareType } from '../dungeon/mockMap.ts'
import type { Mover } from '../dungeon/move.ts'
import { NO_CHAMPION, type Party, normalizeDirection, relativeSquare } from '../dungeon/party.ts'
import { Effect, type Sensors } from '../dungeon/sensors.ts'
import { putObjectInLeaderHand, removeObjectFromLeaderHand } from '../items/leaderHand.ts'
import { type ThrowContext, throwLeaderHandObject } from '../items/throwing.ts'
import { DOOR_BUTTON_BOXES, ViewSquare } from '../render/viewFrames.ts'
import { OBJECT_PILE_BOXES } from './graphicsData.ts'
import { MouseButton, type PointerInput } from './input.ts'
import { ZONES } from './layout.ts'

const FRONT_DOOR_BUTTON_BOX: Box = DOOR_BUTTON_BOXES[ViewSquare.D1C]!
/** DM's viewport starts at screen row 33; its click tables are in screen coordinates. */
const DM_VIEWPORT_Y = 33
/** G462 pile boxes, viewport-local. */
const PILE_BOXES: readonly Box[] = OBJECT_PILE_BOXES.map((b) => ({ ...b, y1: b.y1 - DM_VIEWPORT_Y, y2: b.y2 - DM_VIEWPORT_Y }))
/** F375: rows (screen 47-102) where clicking with an object in hand throws it. */
const THROW_ROWS = { first: 47 - DM_VIEWPORT_Y, last: 102 - DM_VIEWPORT_Y }

export type ViewportClickResult = 'doorButton' | 'wallOrnament' | 'grabbed' | 'dropped' | 'thrown' | null

/** What clicking in the view needs besides the map and party. */
export interface ViewportClickContext extends ThrowContext {
  /** Objects are grabbed and dropped through it (F267), so floor sensors notice and pits swallow them. */
  readonly mover: Mover
  readonly sensors: Sensors
  /** G291 for view cells 0-3, as recorded by the last draw (viewport-local). */
  readonly objectGrabBoxes: readonly (Box | null)[]
  /** G291's C05_VIEW_CELL_DOOR_BUTTON_OR_WALL_ORNAMENT for the wall ahead, as recorded by the last draw: its ornament's box, if it has one. */
  readonly frontOrnamentBox: () => Box | null
  /** Whether a creature stands in a cell of a square (it blocks grabbing objects there). */
  readonly creatureInCell: (x: number, y: number, cell: number) => boolean
  readonly engine: TickEngine
}

/**
 * Port of F377_COMMAND_ProcessType80_ClickInDungeonView. View cells 0 and 1
 * are the front cells of the party's square, 2 and 3 the near cells of the
 * square ahead. With an empty hand the leader:
 *
 *   - presses the button of a door seen face-on (F377: the door toggles
 *     next tick);
 *   - grabs the top object of a pile they click on (F373; not from under
 *     a creature);
 *   - touches the wall ahead by clicking its ornament (F372): its sensors
 *     react (F275), e.g. a lever or button works a door.
 *
 * With an object in hand, the leader throws it by clicking the middle rows
 * of the view (F375, left or right half), or drops it on the pile area
 * clicked (F374): at their feet, or just ahead unless a wall is there. Or
 * they click the wall's ornament with it (a key in a keyhole).
 * Nothing happens without a leader.
 */
export class ViewportClicks {
  private readonly dungeon: Dungeon
  private readonly party: Party
  private readonly ctx: ViewportClickContext
  private readonly onResult: (result: ViewportClickResult) => void

  constructor(
    input: PointerInput,
    dungeon: Dungeon,
    party: Party,
    ctx: ViewportClickContext,
    enabled: () => boolean,
    onResult: (result: ViewportClickResult) => void = () => {},
  ) {
    this.dungeon = dungeon
    this.party = party
    this.ctx = ctx
    this.onResult = onResult
    const v = ZONES.viewport
    input.addRegion({
      box: { x1: v.x, x2: v.x + v.width - 1, y1: v.y, y2: v.y + v.height - 1 },
      buttons: MouseButton.Left,
      enabled,
      onPress: (p) => this.onResult(this.click(p.x - v.x, p.y - v.y)),
    })
  }

  private onFrontOrnament(x: number, y: number): boolean {
    const box = this.ctx.frontOrnamentBox()
    return box !== null && boxContains(box, x, y)
  }

  /** Handle a click at viewport-local (x, y). */
  click(x: number, y: number): ViewportClickResult {
    const { party, ctx } = this
    const map = this.dungeon.maps[party.mapIndex]
    if (party.leaderIndex === NO_CHAMPION) return null
    const ahead = relativeSquare(party.direction, 1, 0, party.x, party.y)
    const type = getSquareType(map, ahead.x, ahead.y)
    const door = type === Element.Door ? getDoor(map, ahead.x, ahead.y)! : null
    const doorFront = door !== null && isDoorFacing(door, party.direction)
    const holding = party.leaderHandObject !== null

    if (doorFront) {
      if (!holding && door.button && boxContains(FRONT_DOOR_BUTTON_BOX, x, y)) {
        ctx.engine.schedule(1, EventType.Door, { mapIndex: party.mapIndex, x: ahead.x, y: ahead.y, cell: 0, effect: Effect.Toggle })
        ctx.engine.stopWaitingForInput()
        return 'doorButton'
      }
      if (holding && this.throwIfInThrowArea(x, y, true)) return 'thrown'
    }

    if (!holding) {
      for (let viewCell = 0; viewCell < 4; viewCell++) {
        const box = ctx.objectGrabBoxes[viewCell]
        if (box && boxContains(box, x, y)) return this.grab(viewCell)
      }
      if (type === Element.Wall && this.onFrontOrnament(x, y)) return this.touchFrontWall(ahead.x, ahead.y)
      return null
    }

    if (type === Element.Wall) {
      for (let viewCell = 0; viewCell < 2; viewCell++) {
        if (boxContains(PILE_BOXES[viewCell], x, y)) return this.drop(viewCell)
      }
      if (this.onFrontOrnament(x, y)) return this.touchFrontWall(ahead.x, ahead.y)
      return null
    }
    if (this.throwIfInThrowArea(x, y, doorFront)) return 'thrown'
    for (let viewCell = 0; viewCell < 4; viewCell++) {
      if (boxContains(PILE_BOXES[viewCell], x, y)) return this.drop(viewCell)
    }
    return null
  }

  /**
   * Port of F375: the middle rows of the view throw, from the left or right
   * side, except at its edges (wider edges when a door frame is ahead).
   * (BUG0_51: throwing doesn't end the tick early, unlike other actions.)
   */
  private throwIfInThrowArea(x: number, y: number, doorFront: boolean): boolean {
    if (y < THROW_ROWS.first || y > THROW_ROWS.last) return false
    if (x <= 111) {
      if (x < (doorFront ? 64 : 32)) return false
      return throwLeaderHandObject(this.ctx, 0)
    }
    if (x > (doorFront ? 163 : 191)) return false
    return throwLeaderHandObject(this.ctx, 1)
  }

  /** The square and absolute cell of a view cell (0-1: party's square, 2-3: the square ahead). */
  private cellAt(viewCell: number): { x: number; y: number; cell: number } {
    const { party } = this
    const square = viewCell >= 2 ? relativeSquare(party.direction, 1, 0, party.x, party.y) : { x: party.x, y: party.y }
    return { ...square, cell: normalizeDirection(party.direction + viewCell) }
  }

  /** Port of F373_COMMAND_ProcessType80_ClickInDungeonView_GrabLeaderHandObject. */
  private grab(viewCell: number): ViewportClickResult {
    const { x, y, cell } = this.cellAt(viewCell)
    if (viewCell >= 2 && this.ctx.creatureInCell(x, y, cell)) return null
    const item = this.ctx.mover.removeObject(this.party.mapIndex, x, y, cell)
    if (item) putObjectInLeaderHand(this.party, item)
    this.ctx.engine.stopWaitingForInput()
    return item ? 'grabbed' : null
  }

  /** Port of F374_COMMAND_ProcessType80_ClickInDungeonView_DropLeaderHandObject (no alcoves yet). */
  private drop(viewCell: number): ViewportClickResult {
    const { x, y, cell } = this.cellAt(viewCell)
    const item = removeObjectFromLeaderHand(this.party)
    if (!item) return null
    this.ctx.mover.placeObject(item, this.party.mapIndex, x, y, cell)
    this.ctx.engine.stopWaitingForInput()
    return 'dropped'
  }

  /** F372_COMMAND_ProcessType80_ClickInDungeonView_TouchFrontWall: the sensors on the wall side facing the party. */
  private touchFrontWall(x: number, y: number): ViewportClickResult {
    const { party } = this
    if (!this.ctx.sensors.isTriggeredByClickOnWall(party.mapIndex, x, y, normalizeDirection(party.direction + 2))) return null
    this.ctx.engine.stopWaitingForInput()
    return 'wallOrnament'
  }
}
