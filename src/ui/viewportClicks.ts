import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { type Box, boxContains } from '../core/geometry.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { isDoorFacing } from '../dungeon/doors.ts'
import { type Dungeon, Element, getDoor, getSquareAspectType, isClosedFakeWall, isSolidFakeWall } from '../dungeon/mockMap.ts'
import type { Mover } from '../dungeon/move.ts'
import { NO_CHAMPION, type Party, normalizeDirection, relativeSquare } from '../dungeon/party.ts'
import { Effect, type Sensors } from '../dungeon/sensors.ts'
import { ICON_WATER, PotionType, iconIndex, isChampionBones, itemWeight } from '../items/items.ts'
import { putObjectInLeaderHand, removeObjectFromLeaderHand } from '../items/leaderHand.ts'
import { type ThrowContext, throwLeaderHandObject } from '../items/throwing.ts'
import type { ZoneLayout } from '../data/zoneLayout.ts'
import { ALCOVE_ORNAMENT_INDICES, FOUNTAIN_ORNAMENT_INDICES } from '../data/tables.ts'
import { MouseButton, type PointerInput } from './input.ts'

/** Wall ornament #2 is the Vi altar (F0096: G0266_i_CurrentMapViAltarWallOrnamentIndex). */
const VI_ALTAR_ORNAMENT = 2
/** C04_VIEW_CELL_ALCOVE. */
const VIEW_CELL_ALCOVE = 4
/** A full waterskin's charges; C195_ICON_POTION_EMPTY_FLASK. */
const FULL_WATERSKIN = 3
const ICON_EMPTY_FLASK = 195
/** What drinking at a fountain sets CHAMPION.Water to. */
const FULL_WATER = 2048
/** C007_ZONE_VIEWPORT. */
const ZONE_VIEWPORT = 7
/** M642_ZONE_OBJECT_PILES: view cells 0-3 (viewport-relative, like the zones below). */
const ZONE_OBJECT_PILES = 740
/** M641_ZONE / C746_ZONE: the left / right halves of the view where an object in hand is thrown. */
const ZONE_THROW = 745
/** M640_ZONE: the same, narrower, between the frame of a door ahead. */
const ZONE_THROW_DOOR = 748

export type ViewportClickResult = 'doorButton' | 'wallOrnament' | 'grabbed' | 'dropped' | 'thrown' | 'knocked' | null

/** What clicking in the view needs besides the map and party. */
export interface ViewportClickContext extends ThrowContext {
  /** Objects are grabbed and dropped through it (F0267), so floor sensors notice and pits swallow them. */
  readonly mover: Mover
  readonly sensors: Sensors
  /** The 3.6 layout: the viewport and its click zones. */
  readonly layout: ZoneLayout
  /** G2210 for view cells 0-3 and the alcove ahead (4), as recorded by the last draw (viewport-local). */
  readonly objectGrabBoxes: readonly (Box | null)[]
  /** G0291's C05_VIEW_CELL_DOOR_BUTTON_OR_WALL_ORNAMENT for the wall ahead, as recorded by the last draw: its ornament's box, if it has one. */
  readonly frontOrnamentBox: () => Box | null
  /** The global index of that ornament (G0286_B_FacingAlcove, G0288_B_FacingFountain), if any. */
  readonly frontOrnament: () => number | null
  /** Whether a creature stands in a cell of a square (it blocks grabbing objects there). */
  readonly creatureInCell: (x: number, y: number, cell: number) => boolean
  readonly engine: TickEngine
}

/**
 * Port of F0377_COMMAND_ProcessType80_ClickInDungeonView (Amiga 3.6 CLIKVIEW.C). View cells 0 and 1
 * are the front cells of the party's square, 2 and 3 the near cells of the
 * square ahead. With an empty hand the leader:
 *
 *   - presses the button of a door seen face-on (F0377: the door toggles
 *     next tick);
 *   - grabs the top object of a pile they click on (F0373; not from under
 *     a creature), or from the alcove ahead;
 *   - touches the wall ahead by clicking its ornament (F0372): its sensors
 *     react (F0275), e.g. a lever or button works a door; at a fountain the
 *     whole party drinks its fill (3.6: only the leader);
 *   - knocks on the wall ahead elsewhere in the middle of the view (F0664).
 *
 * With an object in hand, the leader throws it by clicking the middle rows
 * of the view (F0375, left or right half), or drops it on the pile area
 * clicked (F0374): at their feet, or just ahead unless a wall is there, or
 * into the alcove ahead by clicking it. Or they click the wall's ornament
 * with it (a key in a keyhole).
 * Nothing happens without a leader.
 */
export class ViewportClicks {
  private readonly dungeon: Dungeon
  private readonly party: Party
  private readonly ctx: ViewportClickContext
  private readonly onResult: (result: ViewportClickResult) => void
  /** G2152_B_PressingClosedImaginaryFakeWall: the hand is in a wall that isn't there; the pointer hides. */
  private pressingImaginaryWall = false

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
    const v = ctx.layout.zone(ZONE_VIEWPORT)!
    input.addRegion({
      box: { x1: v.x, x2: v.x + v.width - 1, y1: v.y, y2: v.y + v.height - 1 },
      buttons: MouseButton.Left,
      enabled,
      onPress: (p) => this.onResult(this.click(p.x - v.x, p.y - v.y)),
    })
    // C254_COMMAND_STOP_PRESSING_EYE_MOUTH_WALL.
    input.onRelease(() => (this.pressingImaginaryWall = false))
  }

  /**
   * Whether the leader's hand is pressing a closed imaginary fake wall (the
   * pointer is hidden meanwhile). It stops when the button is released,
   * when the square ahead is no longer one (F0002, after turning or
   * moving, or the wall opening), and when the leader dies (F0319).
   */
  get isPressingImaginaryWall(): boolean {
    if (!this.pressingImaginaryWall) return false
    const { party } = this
    const map = this.dungeon.maps[party.mapIndex]
    const ahead = relativeSquare(party.direction, 1, 0, party.x, party.y)
    if (!isClosedFakeWall(map, ahead.x, ahead.y) || isSolidFakeWall(map, ahead.x, ahead.y) || !party.champions[party.leaderIndex]?.currentHealth) {
      this.pressingImaginaryWall = false
    }
    return this.pressingImaginaryWall
  }

  private onFrontOrnament(x: number, y: number): boolean {
    const box = this.ctx.frontOrnamentBox()
    return box !== null && boxContains(box, x, y)
  }

  /** Handle a click at viewport-local (x, y). */
  click(x: number, y: number): ViewportClickResult {
    const { party, ctx } = this
    const map = this.dungeon.maps[party.mapIndex]
    const ahead = relativeSquare(party.direction, 1, 0, party.x, party.y)
    // G0285_i_SquareAheadElement: what the square ahead looks like (a closed fake wall is a wall).
    const type = getSquareAspectType(map, ahead.x, ahead.y)
    // An object in hand goes through a closed imaginary fake wall: it can be thrown or dropped as if there were no wall.
    const closedImaginaryFakeWall = isClosedFakeWall(map, ahead.x, ahead.y) && !isSolidFakeWall(map, ahead.x, ahead.y)
    if (party.leaderIndex === NO_CHAMPION) {
      // Without a leader (no champions yet) only a wall's sensors respond: a champion mirror (F0275).
      if (type !== Element.Wall || !this.onFrontOrnament(x, y)) return null
      const ornament = ctx.frontOrnament()
      return ornament === null || !ALCOVE_ORNAMENT_INDICES.includes(ornament) ? this.touchFrontWall(ahead.x, ahead.y) : null
    }
    const door = type === Element.Door ? getDoor(map, ahead.x, ahead.y)! : null
    const doorFront = door !== null && isDoorFacing(door, party.direction)
    const holding = party.leaderHandObject !== null

    if (doorFront) {
      if (!holding && door.button && this.onFrontOrnament(x, y)) {
        requestPlaySound(Sound.Switch, party.mapIndex, party.x, party.y, SoundMode.PlayIfPrioritized)
        ctx.engine.schedule(1, EventType.Door, { mapIndex: party.mapIndex, x: ahead.x, y: ahead.y, cell: 0, effect: Effect.Toggle })
        ctx.engine.stopWaitingForInput()
        return 'doorButton'
      }
      if (holding && this.throwIfInThrowArea(x, y, true)) return 'thrown'
    }

    if (!holding) {
      for (let viewCell = 0; viewCell <= VIEW_CELL_ALCOVE; viewCell++) {
        const box = ctx.objectGrabBoxes[viewCell]
        if (box && boxContains(box, x, y)) return this.grab(viewCell)
      }
      if (type === Element.Wall && this.onFrontOrnament(x, y)) {
        const ornament = ctx.frontOrnament()
        // An empty hand at a fountain fills every living champion's water (3.6 fills only the leader's).
        if (ornament !== null && FOUNTAIN_ORNAMENT_INDICES.includes(ornament)) {
          for (const champion of party.champions) if (champion.currentHealth) champion.water = FULL_WATER
          requestPlaySound(Sound.Swallow, party.mapIndex, party.x, party.y, SoundMode.PlayImmediately)
        }
        if (ornament === null || !ALCOVE_ORNAMENT_INDICES.includes(ornament)) return this.touchFrontWall(ahead.x, ahead.y)
      }
      // F0664 takes the same two halves of the view as throwing.
      if (type === Element.Wall && (ctx.layout.contains(ZONE_THROW, x, y) || ctx.layout.contains(ZONE_THROW + 1, x, y))) {
        return this.knockOnFrontWall(closedImaginaryFakeWall, ahead.x, ahead.y)
      }
      return null
    }

    if (type === Element.Wall && !closedImaginaryFakeWall) {
      for (let viewCell = 0; viewCell < 2; viewCell++) {
        if (this.inPile(viewCell, x, y)) return this.drop(viewCell)
      }
      if (this.onFrontOrnament(x, y)) {
        const ornament = ctx.frontOrnament()
        if (ornament !== null && ALCOVE_ORNAMENT_INDICES.includes(ornament)) return this.drop(VIEW_CELL_ALCOVE)
        if (ornament !== null && FOUNTAIN_ORNAMENT_INDICES.includes(ornament)) this.fillAtFountain()
        return this.touchFrontWall(ahead.x, ahead.y)
      }
      return null
    }
    if (this.throwIfInThrowArea(x, y, doorFront)) return 'thrown'
    for (let viewCell = 0; viewCell < 4; viewCell++) {
      if (this.inPile(viewCell, x, y)) return this.drop(viewCell)
    }
    return null
  }

  private inPile(viewCell: number, x: number, y: number): boolean {
    return this.ctx.layout.contains(ZONE_OBJECT_PILES + viewCell, x, y)
  }

  /**
   * Port of F0375: the left or right half of the view's middle throws, from
   * that side (narrower halves when a door frame is ahead). A throw ends the
   * tick early (CHANGE8_11).
   */
  private throwIfInThrowArea(x: number, y: number, doorFront: boolean): boolean {
    const zone = doorFront ? ZONE_THROW_DOOR : ZONE_THROW
    const side = this.ctx.layout.contains(zone, x, y) ? 0 : this.ctx.layout.contains(zone + 1, x, y) ? 1 : -1
    if (side === -1 || !throwLeaderHandObject(this.ctx, side)) return false
    this.ctx.engine.stopWaitingForInput()
    return true
  }

  /** The square and absolute cell of a view cell (0-1: party's square, 2-3: the square ahead, 4: the side of the wall ahead facing the party, as view cell 2). */
  private cellAt(viewCell: number): { x: number; y: number; cell: number } {
    const { party } = this
    const square = viewCell >= 2 ? relativeSquare(party.direction, 1, 0, party.x, party.y) : { x: party.x, y: party.y }
    return { ...square, cell: normalizeDirection(party.direction + (viewCell === VIEW_CELL_ALCOVE ? 2 : viewCell)) }
  }

  /** Port of F0373_COMMAND_ProcessType80_ClickInDungeonView_GrabLeaderHandObject. */
  private grab(viewCell: number): ViewportClickResult {
    const { x, y, cell } = this.cellAt(viewCell)
    if (viewCell >= 2 && this.ctx.creatureInCell(x, y, cell)) return null
    const item = this.ctx.mover.removeObject(this.party.mapIndex, x, y, cell)
    if (item) putObjectInLeaderHand(this.party, item)
    this.ctx.engine.stopWaitingForInput()
    return item ? 'grabbed' : null
  }

  /**
   * Port of F0374_COMMAND_ProcessType80_ClickInDungeonView_DropLeaderHandObject.
   * A champion's bones dropped into a Vi altar start their rebirth next tick
   * (C13_EVENT_VI_ALTAR_REBIRTH, step 2).
   */
  private drop(viewCell: number): ViewportClickResult {
    const { party, ctx } = this
    const { x, y, cell } = this.cellAt(viewCell)
    const item = removeObjectFromLeaderHand(party)
    if (!item) return null
    ctx.mover.placeObject(item, party.mapIndex, x, y, cell)
    if (viewCell === VIEW_CELL_ALCOVE && ctx.frontOrnament() === VI_ALTAR_ORNAMENT && isChampionBones(item)) {
      const championIndex = item.chargeCount ?? 0
      ctx.engine.schedule(1, EventType.ViAltarRebirth, { mapIndex: party.mapIndex, x, y, cell, championIndex, step: 2 }, championIndex)
    }
    ctx.engine.stopWaitingForInput()
    return 'dropped'
  }

  /**
   * F0377 at a fountain with an object in hand: a waterskin fills up (3
   * charges), an empty flask becomes a water flask; the leader carries the
   * extra weight.
   */
  private fillAtFountain(): void {
    const { party } = this
    const held = party.leaderHandObject
    if (!held) return
    const icon = iconIndex(held)
    const weight = itemWeight(held)
    if (icon === ICON_WATER || icon === ICON_WATER + 1) held.chargeCount = FULL_WATERSKIN
    else if (icon === ICON_EMPTY_FLASK) held.type = PotionType.WaterFlask
    else return
    party.champions[party.leaderIndex].load += itemWeight(held) - weight
  }

  /** F0372_COMMAND_ProcessType80_ClickInDungeonView_TouchFrontWallSensor: the sensors on the wall side facing the party. */
  /**
   * Port of F0664_COMMAND_ProcessType80_ClickInDungeonView_KnockOnFrontWall:
   * a wooden thud from the wall; a closed imaginary fake wall makes no
   * sound, the hand goes into it and the pointer hides while the button is
   * held.
   */
  private knockOnFrontWall(closedImaginaryFakeWall: boolean, x: number, y: number): ViewportClickResult {
    const { party, ctx } = this
    if (closedImaginaryFakeWall) {
      if (this.pressingImaginaryWall) return null
      this.pressingImaginaryWall = true
    } else {
      requestPlaySound(Sound.WoodenThud, party.mapIndex, x, y, SoundMode.PlayImmediately)
    }
    ctx.engine.stopWaitingForInput()
    return 'knocked'
  }

  private touchFrontWall(x: number, y: number): ViewportClickResult {
    const { party } = this
    if (!this.ctx.sensors.isTriggeredByClickOnWall(party.mapIndex, x, y, normalizeDirection(party.direction + 2))) return null
    this.ctx.engine.stopWaitingForInput()
    return 'wallOrnament'
  }
}
