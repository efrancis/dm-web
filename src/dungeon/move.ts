import { Sound, SoundMode, creatureMovementSound, requestPlaySound } from '../audio/sound.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType, type TimelineEvent } from '../core/timeline.ts'
import { CreatureAttribute, CreatureType, creatureInfo, hasAttribute } from '../creatures/creatureInfo.ts'
import { Behavior, type Group } from '../creatures/groups.ts'
import { random } from '../core/random.ts'
import { type Scent, addPartyScent } from '../party/scents.ts'
import type { Item } from '../items/items.ts'
import { AttackType, damageAllChampions, decrementStamina } from '../party/championTime.ts'
import { getMaximumLoad } from '../party/championStats.ts'
import {
  type Dungeon,
  type DungeonMap,
  Element,
  SquareMask,
  type Teleporter,
  TeleporterScope,
  getLocationAfterLevelChange,
  getSquareAttributes,
  getSquareType,
  getStairs,
  getTeleporter,
  isLordChaosAllowed,
  isOpenPit,
  setSquareAttribute,
  turn,
} from './mockMap.ts'
import { Direction, type Party, normalizeDirection, relativeSquare } from './party.ts'
import type { Projectile, Projectiles } from './projectiles.ts'
import { Effect, type Sensors, type SquareThing } from './sensors.ts'

/** What moving things needs from the creature system. */
export interface MoveCreatures {
  /** F0175_GROUP_GetThing on a map (same argument order as Creatures.groupAt). */
  groupAt(x: number, y: number, mapIndex: number): Group | undefined
  /** MASK0x0020_LEVITATION: levitating creatures float over pits and don't press plates. */
  isLevitating(group: Group): boolean
  /** F0139_DUNGEON_IsCreatureAllowedOnMap. */
  isAllowedOnMap(group: Group, mapIndex: number): boolean
  /** F0191 for a fall: 20 damage to each creature (their possessions drop at `landing`). Returns whether all died (the group is then gone). */
  fallDamage(group: Group, landing: { mapIndex: number; x: number; y: number }): boolean
  /** F0262_MOVE_GetTeleporterRotatedGroupResult: turn the group's creatures (and their cells) as the teleporter says. */
  rotate(group: Group, teleporter: Teleporter): void
  /** Take the group off its square (F0164); it is somewhere else, or nowhere, until placed. */
  unlinkGroup(group: Group): void
  /** Put the group on a square of a map (F0163). */
  linkGroup(group: Group, mapIndex: number, x: number, y: number): void
  /** F0181_GROUP_DeleteEvents for a square of a map. */
  deleteEvents(x: number, y: number, mapIndex: number): void
  /** F0182_GROUP_StopAttacking: no attack poses, no events. */
  stopAttacking(group: Group, x: number, y: number, mapIndex: number): void
  /** F0180_GROUP_StartWandering for the group on a square of a map. */
  startWandering(x: number, y: number, mapIndex: number): void
  /** F0183_GROUP_AddActiveGroup: the group is now where the party is. */
  activate(group: Group): void
  /** F0184_GROUP_RemoveActiveGroup: the group is no longer where the party is. */
  deactivate(group: Group): void
  /** F0188 + F0189: the group is removed from the dungeon (when the party lands on it, or it can't live on its new map). */
  deleteGroup(group: Group, dropFixedPossessionsAt: { mapIndex: number; x: number; y: number } | null, soundMode?: SoundMode): void
  /** F0003_MAIN_ProcessNewPartyMap_CPSE: the groups of the old map are deactivated, those of the new one activated. */
  partyChangedMap(oldMapIndex: number): void
  /** F0176_GROUP_GetCreatureOrdinalInCell: the creature in a cell of the group's square (1-based), or 0. */
  creatureOrdinalInCell(group: Group, cell: number): number
}

export interface MoveContext {
  readonly dungeon: Dungeon
  readonly party: Party
  readonly engine: TickEngine
  readonly sensors: Sensors
  readonly creatures: MoveCreatures
  readonly projectiles: Projectiles
}

/** F0267's chain limit: no more than 100 chained moves at once (teleporters and pits in a loop). */
const MAXIMUM_CHAINED_MOVES = 100
/** MASK0x0010_LEGS | MASK0x0020_FEET: where a fall wounds. */
const FALL_WOUNDS = (1 << 4) | (1 << 5)
/** F0265: a group that can't arrive yet tries again 5 ticks later. */
const MOVE_GROUP_RETRY_TICKS = 5

/** Where a move chain ended (G0397-G0401_*_MoveResult*). */
interface ChainResult {
  mapIndex: number
  x: number
  y: number
  /** The thing's cell after teleporter rotations (objects and projectiles). */
  cell: number
  /** A projectile's direction after teleporter rotations. */
  direction: Direction
  teleported: boolean
  /** L0726_B_Audible: the last teleporter taken was audible. */
  audible: boolean
  /** A group that died falling. */
  killed: boolean
}

type ChainThing =
  /** `useRope` (G0402_B_UseRopeToClimbDownPit): the first pit is climbed down, not fallen into. */
  | { readonly kind: 'party'; readonly useRope?: boolean }
  | { readonly kind: 'group'; readonly group: Group }
  | { readonly kind: 'object'; readonly cell: number; readonly ignoreTeleporterRotation: boolean }
  | { readonly kind: 'projectile'; readonly cell: number; readonly direction: Direction }

/**
 * Things moving between squares (MOVESENS.C F0267_MOVE_GetMoveResult_CPSCE and its
 * callers). Every move of the party, a creature group, an object or a
 * projectile goes through here, so that:
 *
 *   - an open teleporter sends what enters it (if its scope allows) to
 *     its target square, possibly on another map, turning it; teleporters
 *     can chain into other teleporters and pits;
 *   - an open pit drops what isn't levitating to the same spot one level
 *     down: champions and creatures take about 20 damage (champions in
 *     the legs and feet), objects just fall;
 *   - floor sensors notice what leaves the old square and arrives on the
 *     new one (F0276), except for levitating things and projectiles.
 */
export class Mover {
  private readonly ctx: MoveContext

  constructor(ctx: MoveContext) {
    this.ctx = ctx
    const { engine } = ctx
    engine.timeline.on(EventType.Pit, ({ payload }) => this.processPitEvent(payload.mapIndex, payload.x, payload.y, payload.effect))
    engine.timeline.on(EventType.Teleporter, ({ payload }) => this.processTeleporterEvent(payload.mapIndex, payload.x, payload.y, payload.effect))
    engine.timeline.on(EventType.FakeWall, (event) => this.processFakeWallEvent(event))
    engine.timeline.on(EventType.MoveGroup, ({ payload }) => this.processMoveGroupEvent(payload.group, payload.mapIndex, payload.x, payload.y, payload.audible))
  }

  private isPartySquare(mapIndex: number, x: number, y: number): boolean {
    const { party } = this.ctx
    return mapIndex === party.mapIndex && x === party.x && y === party.y
  }

  /**
   * F0267's loop: follow teleporters and pits from the destination square
   * until the thing comes to rest. Side effects as in DM: the party turns
   * and takes fall damage, groups turn and take fall damage (on their old
   * square), and the party's coordinates follow along.
   */
  private followChain(thing: ChainThing, mapIndex: number, x: number, y: number): ChainResult {
    const { dungeon, party, creatures } = this.ctx
    let useRope = thing.kind === 'party' && thing.useRope === true
    const result: ChainResult = {
      mapIndex,
      x,
      y,
      cell: thing.kind === 'object' || thing.kind === 'projectile' ? thing.cell : 0,
      direction: thing.kind === 'projectile' ? thing.direction : party.direction,
      teleported: false,
      audible: false,
      killed: false,
    }
    const requiredScope =
      thing.kind === 'party' ? TeleporterScope.ObjectsOrParty : thing.kind === 'group' ? TeleporterScope.Creatures : TeleporterScope.Creatures | TeleporterScope.ObjectsOrParty
    // Projectiles always levitate (F0264); levitating creatures too.
    const levitates = thing.kind === 'projectile' || (thing.kind === 'group' && creatures.isLevitating(thing.group))
    for (let moves = MAXIMUM_CHAINED_MOVES; --moves; ) {
      const map = dungeon.maps[result.mapIndex]
      const type = getSquareType(map, result.x, result.y)
      if (type === Element.Teleporter) {
        if (!(getSquareAttributes(map, result.x, result.y) & SquareMask.TeleporterOpen)) break
        const teleporter = getTeleporter(map, result.x, result.y)!
        if (teleporter.scope === TeleporterScope.Creatures && thing.kind !== 'group') break
        if (requiredScope !== (TeleporterScope.Creatures | TeleporterScope.ObjectsOrParty) && !(teleporter.scope & requiredScope)) break
        const isTarget = result.x === teleporter.targetX && result.y === teleporter.targetY && result.mapIndex === teleporter.targetMapIndex
        result.x = teleporter.targetX
        result.y = teleporter.targetY
        result.mapIndex = teleporter.targetMapIndex
        result.teleported = true
        result.audible = teleporter.audible
        if (thing.kind === 'party') {
          party.x = result.x
          party.y = result.y
          if (teleporter.audible) requestPlaySound(Sound.Buzz, result.mapIndex, party.x, party.y, SoundMode.PlayImmediately)
          const direction = teleporter.absoluteRotation ? teleporter.rotation : party.direction + teleporter.rotation
          turn(party, normalizeDirection(direction - party.direction))
        } else if (thing.kind === 'group') {
          if (teleporter.audible) requestPlaySound(Sound.Buzz, result.mapIndex, result.x, result.y, SoundMode.PlayIfPrioritized)
          creatures.rotate(thing.group, teleporter)
        } else if (thing.kind === 'projectile') {
          // F0263_MOVE_GetTeleporterRotatedProjectileThing.
          if (teleporter.absoluteRotation) {
            result.direction = teleporter.rotation as Direction
          } else {
            result.direction = normalizeDirection(result.direction + teleporter.rotation)
            result.cell = normalizeDirection(result.cell + teleporter.rotation)
          }
        } else if (!teleporter.absoluteRotation && !thing.ignoreTeleporterRotation) {
          result.cell = normalizeDirection(result.cell + teleporter.rotation)
        }
        if (isTarget) break
      } else if (type === Element.Pit && !levitates && isOpenPit(map, result.x, result.y)) {
        const below = getLocationAfterLevelChange(dungeon, result.mapIndex, 1, result.x, result.y)
        // DM's dungeons always have a level under a pit; here the bottom level's pits hold.
        if (!below) break
        result.mapIndex = below.mapIndex
        result.x = below.x
        result.y = below.y
        if (thing.kind === 'party') {
          party.x = result.x
          party.y = result.y
          if (party.champions.length && useRope) {
            // G0402: climbing down with the rope costs stamina by the load carried; further pits are falls.
            for (const champion of party.champions) {
              if (champion.currentHealth) decrementStamina(champion, Math.trunc((champion.load * 25) / getMaximumLoad(champion)) + 1)
            }
            useRope = false
          } else if (party.champions.length && damageAllChampions(party, 20, FALL_WOUNDS, AttackType.Self)) {
            // F0324_CHAMPION_DamageAll_GetDamagedChampionCount: the party screams if anyone got hurt.
            requestPlaySound(Sound.Scream, result.mapIndex, party.x, party.y, SoundMode.PlayImmediately)
          }
        } else if (thing.kind === 'group') {
          if ((result.killed = creatures.fallDamage(thing.group, below))) break
        }
      } else if (type === Element.Stairs && (thing.kind === 'object' || thing.kind === 'group') && !getStairs(map, result.x, result.y)!.up) {
        // Objects (and groups, though they never step on stairs) put on stairs going down roll down to the level below.
        const below = getLocationAfterLevelChange(dungeon, result.mapIndex, 1, result.x, result.y)
        if (!below) break
        result.mapIndex = below.mapIndex
        result.x = below.x
        result.y = below.y
      } else {
        break
      }
    }
    return result
  }

  /**
   * F0267 for the party, from its square to an adjacent one (a step, F0366)
   * or to its own square (F0249, when a pit or teleporter opens under it).
   * Arriving on another map makes it the party's map. The party treads
   * on, and kills, a group on its destination square (F0188/F0189: only
   * possible by teleporting onto it).
   */
  moveParty(destX: number, destY: number, useRope = false): void {
    const { party, sensors } = this.ctx
    const sourceMap = party.mapIndex
    const sourceX = party.x
    const sourceY = party.y
    const direction = party.direction
    this.partyMeetsProjectiles(sourceX, sourceY, { x: destX, y: destY })
    party.x = destX
    party.y = destY
    const end = this.followChain({ kind: 'party', useRope }, sourceMap, destX, destY)
    const partySquare = end.mapIndex === sourceMap && end.x === sourceX && end.y === sourceY
    if (partySquare && party.direction === direction) return
    sensors.processThingAdditionOrRemoval(sourceMap, sourceX, sourceY, { kind: 'party' }, partySquare, false)
    this.arriveParty(end.mapIndex, end.x, end.y, partySquare, { mapIndex: sourceMap, x: sourceX, y: sourceY })
  }

  /**
   * The destination half of F0267 for the party: it treads on a group there,
   * and floor sensors notice it arrive. On another map, G0327_i_NewPartyMapIndex
   * makes F0002 switch maps (F0003) and then move the party onto its square
   * from nowhere, F0267 again: the square may be a pit or teleporter itself.
   */
  private arriveParty(mapIndex: number, x: number, y: number, partySquare: boolean, source: Scent | null = null): void {
    const { party, creatures, sensors, engine } = this.ctx
    if (!partySquare && party.champions.length) {
      addPartyScent(party, source, { mapIndex, x, y }, engine.gameTime)
      party.lastMovementTime = engine.gameTime
    }
    const group = creatures.groupAt(x, y, mapIndex)
    if (group) creatures.deleteGroup(group, { mapIndex, x, y }, SoundMode.PlayIfPrioritized)
    if (mapIndex === party.mapIndex) {
      sensors.processThingAdditionOrRemoval(mapIndex, x, y, { kind: 'party' }, partySquare, true)
      return
    }
    const oldMap = party.mapIndex
    party.mapIndex = mapIndex
    creatures.partyChangedMap(oldMap)
    const end = this.followChain({ kind: 'party' }, mapIndex, x, y)
    this.arriveParty(end.mapIndex, end.x, end.y, false)
  }

  /**
   * F0267's F0266 call for the party leaving (`sourceX`, `sourceY`) for
   * `destination` (null: up or down stairs): its champions run into the
   * projectiles there and on the way.
   */
  private partyMeetsProjectiles(sourceX: number, sourceY: number, destination: { x: number; y: number } | null): void {
    const { party, projectiles } = this.ctx
    // F0285_CHAMPION_GetIndexInCell: only living champions occupy a cell.
    const occupied = [0, 1, 2, 3].map((cell) => party.champions.some((c) => c.cell === cell && c.currentHealth))
    projectiles.impactsOnMove('champion', occupied, party.mapIndex, { x: sourceX, y: sourceY }, destination)
  }

  /** F0189's F0267 call: a group leaving the dungeon from a square (it died); floor sensors notice. */
  groupLeftSquare(mapIndex: number, x: number, y: number): void {
    this.ctx.sensors.processThingAdditionOrRemoval(mapIndex, x, y, { kind: 'group' }, false, false)
  }

  /**
   * F0364_COMMAND_TakeStairs: the party leaves the stairs square it is on
   * (F0267 to nowhere: its floor sensors see it go), comes out on the level
   * above or below, facing away from the wall there (F0155), and arrives on
   * the new map's stairs square (F0002 / F0003 then F0267 from nowhere).
   * `onto`: the stairs square when the party steps onto stairs from another
   * square (it leaves that square first: its sensors see it go too).
   * Projectiles on each square it leaves hit it (F0266).
   */
  takeStairs(onto?: { x: number; y: number }): void {
    const { party, sensors, dungeon } = this.ctx
    const mapIndex = party.mapIndex
    if (onto) {
      this.partyMeetsProjectiles(party.x, party.y, null)
      sensors.processThingAdditionOrRemoval(mapIndex, party.x, party.y, { kind: 'party' }, false, false)
      party.x = onto.x
      party.y = onto.y
    }
    this.partyMeetsProjectiles(party.x, party.y, null)
    sensors.processThingAdditionOrRemoval(mapIndex, party.x, party.y, { kind: 'party' }, false, false)
    const stairs = getStairs(dungeon.maps[mapIndex], party.x, party.y)!
    const dest = getLocationAfterLevelChange(dungeon, mapIndex, stairs.up ? -1 : 1, party.x, party.y)
    if (!dest) return
    party.x = dest.x
    party.y = dest.y
    turn(party, normalizeDirection(stairsExitDirection(dungeon.maps[dest.mapIndex], dest.x, dest.y) - party.direction))
    this.arriveParty(dest.mapIndex, dest.x, dest.y, false)
  }

  /**
   * F0365_COMMAND_ProcessTypes1To2_TurnParty: the party turns on its square;
   * floor sensors see it leave and arrive again (a C003 plate may want a
   * particular facing).
   */
  turnParty(quarterTurns: number): void {
    const { party, sensors } = this.ctx
    sensors.processThingAdditionOrRemoval(party.mapIndex, party.x, party.y, { kind: 'party' }, true, false)
    turn(party, quarterTurns)
    sensors.processThingAdditionOrRemoval(party.mapIndex, party.x, party.y, { kind: 'party' }, true, true)
  }

  /**
   * F0267 for a group moving from (sourceX, sourceY) on its map (or from
   * nowhere, `source` null, when an F0265 retry places it). Returns true
   * when the caller (F0209) must stop: the group died falling, can't live
   * on its new map, was teleported or changed maps, or has to wait because
   * the party or another group is on its destination (it then tries again
   * every 5 ticks, F0265/F0252).
   */
  moveGroup(group: Group, source: { x: number; y: number } | null, destX: number, destY: number): boolean {
    const { creatures, sensors, party, projectiles } = this.ctx
    const sourceMap = group.mapIndex
    // F0266: on the party's map, a group leaving its square runs into the projectiles there and on the way.
    if (source && sourceMap === party.mapIndex && group.creatures.some((c) => c.health)) {
      const occupied = [0, 1, 2, 3].map((cell) => creatures.creatureOrdinalInCell(group, cell) > 0)
      if (projectiles.impactsOnMove('creature', occupied, sourceMap, source, { x: destX, y: destY })) return true
    }
    const levitates = creatures.isLevitating(group)
    const end = this.followChain({ kind: 'group', group }, sourceMap, destX, destY)
    if (end.killed) return true
    if (!creatures.isAllowedOnMap(group, end.mapIndex)) {
      creatures.deleteGroup(group, { mapIndex: end.mapIndex, x: end.x, y: end.y })
      return true
    }
    // Back on its own square (a teleporter targeting itself), it has only turned.
    if (source && end.mapIndex === sourceMap && end.x === source.x && end.y === source.y) return false
    const wasOnPartyMap = !!source && sourceMap === party.mapIndex
    // F0262 returns > 1 for a group attacking on the party's map: F0182 rather than F0181 below.
    const wasAttacking = wasOnPartyMap && end.teleported && group.behavior === Behavior.Attack
    if (source) {
      creatures.unlinkGroup(group)
      if (!levitates) sensors.processThingAdditionOrRemoval(sourceMap, source.x, source.y, { kind: 'group' }, false, false)
    }
    if (this.isPartySquare(end.mapIndex, end.x, end.y) || creatures.groupAt(end.x, end.y, end.mapIndex)) {
      // F0265: try again later.
      if (source) creatures.deleteEvents(source.x, source.y, sourceMap)
      if (wasOnPartyMap) creatures.deactivate(group)
      group.x = group.y = -1
      this.ctx.engine.schedule(MOVE_GROUP_RETRY_TICKS, EventType.MoveGroup, { group, mapIndex: end.mapIndex, x: end.x, y: end.y, audible: end.audible })
      return true
    }
    requestPlaySound(creatureMovementSound(group.type), end.mapIndex, end.x, end.y, SoundMode.PlayIfPrioritized)
    // F0276 before F0163 links the group: "a group is already there" must not count this one.
    if (!levitates) sensors.processThingAdditionOrRemoval(end.mapIndex, end.x, end.y, { kind: 'group' }, false, true)
    creatures.linkGroup(group, end.mapIndex, end.x, end.y)
    const arrivesOnPartyMap = end.mapIndex === party.mapIndex
    if (wasOnPartyMap && !arrivesOnPartyMap) creatures.deactivate(group)
    else if (arrivesOnPartyMap && !wasOnPartyMap) creatures.activate(group)
    const relocated = end.teleported || end.mapIndex !== sourceMap || !source
    if (relocated) {
      if (source) {
        if (wasAttacking) creatures.stopAttacking(group, source.x, source.y, sourceMap)
        else creatures.deleteEvents(source.x, source.y, sourceMap)
      }
      creatures.startWandering(end.x, end.y, end.mapIndex)
    }
    return relocated
  }

  /**
   * F0252_TIMELINE_ProcessEvents60to61_MoveGroup: a group waiting to arrive
   * on a square arrives if the party and other groups have left it, or
   * tries again 5 ticks later.
   */
  private processMoveGroupEvent(group: Group, mapIndex: number, x: number, y: number, audible: boolean): void {
    const free = (fx: number, fy: number) => !this.isPartySquare(mapIndex, fx, fy) && !this.ctx.creatures.groupAt(fx, fy, mapIndex)
    let destX = x
    let destY = y
    // CHANGE2_07: Lord Chaos, 1 time in 4, tries a random square next to his destination instead (if he may stand there, F0223).
    if (!free(x, y) && group.type === CreatureType.LordChaos && !random(4)) {
      const side = random(4)
      const nx = x + (side === 0 ? -1 : side === 1 ? 1 : 0)
      const ny = y + (side === 2 ? -1 : side === 3 ? 1 : 0)
      if (isLordChaosAllowed(this.ctx.dungeon.maps[mapIndex], nx, ny)) {
        destX = nx
        destY = ny
      }
    }
    if (free(destX, destY)) {
      if (audible) requestPlaySound(Sound.Buzz, mapIndex, destX, destY, SoundMode.PlayIfPrioritized)
      group.mapIndex = mapIndex
      this.moveGroup(group, null, destX, destY)
      return
    }
    this.ctx.engine.schedule(MOVE_GROUP_RETRY_TICKS, EventType.MoveGroup, { group, mapIndex, x, y, audible })
  }

  /**
   * F0267 for an object put on a square from nowhere: dropped by the
   * leader (F0374), by a dying creature (F0186), or by a projectile that
   * stopped (F0215; teleporters then keep its cell). It may fall through a
   * pit or be teleported, then lands, pressing any floor sensor for its type.
   */
  placeObject(item: Item, mapIndex: number, x: number, y: number, cell: number, fromProjectile = false): void {
    const end = this.followChain({ kind: 'object', cell, ignoreTeleporterRotation: fromProjectile }, mapIndex, x, y)
    this.linkObject(item, end)
  }

  /** F0276 for an arriving object, then F0163: link it to its square. */
  private linkObject(item: Item, end: ChainResult): void {
    const thing: SquareThing = { kind: 'object', item }
    this.ctx.sensors.processThingAdditionOrRemoval(end.mapIndex, end.x, end.y, thing, this.isPartySquare(end.mapIndex, end.x, end.y), true, end.cell)
    this.ctx.dungeon.maps[end.mapIndex].floorItems.add(end.x, end.y, end.cell, item)
  }

  /** F0267 for an object taken from a square (the top of a cell's pile, F0373): floor sensors notice it leaving. */
  removeObject(mapIndex: number, x: number, y: number, cell: number): Item | null {
    const item = this.ctx.dungeon.maps[mapIndex].floorItems.removeTop(x, y, cell)
    if (item) this.ctx.sensors.processThingAdditionOrRemoval(mapIndex, x, y, { kind: 'object', item }, this.isPartySquare(mapIndex, x, y), false, cell)
    return item
  }

  /**
   * F0267 for a projectile crossing into another square (F0219): projectiles
   * levitate, so only teleporters affect them, and they touch no sensors.
   * Updates the projectile's map, square, cell and direction.
   */
  moveProjectile(projectile: Projectile, destX: number, destY: number): void {
    const end = this.followChain({ kind: 'projectile', cell: projectile.cell, direction: projectile.direction }, projectile.mapIndex, destX, destY)
    projectile.mapIndex = end.mapIndex
    projectile.x = end.x
    projectile.y = end.y
    projectile.cell = end.cell
    projectile.direction = end.direction
  }

  /**
   * Port of F0249_TIMELINE_MoveTeleporterOrPitSquareThings: when a pit or
   * teleporter opens, what is on it moves as if it had just arrived: the
   * party, then each group, object and projectile (projectiles levitate over
   * pits but are teleported; explosions stay: BUG0_26's falling explosions
   * aren't reproduced).
   */
  private moveSquareThings(mapIndex: number, x: number, y: number): void {
    if (this.isPartySquare(mapIndex, x, y)) this.moveParty(x, y)
    const { creatures, sensors, dungeon } = this.ctx
    const group = creatures.groupAt(x, y, mapIndex)
    if (group) this.moveGroup(group, { x, y }, x, y)
    const floorItems = dungeon.maps[mapIndex].floorItems
    for (const { item, cell } of [...floorItems.at(x, y)]) {
      const end = this.followChain({ kind: 'object', cell, ignoreTeleporterRotation: false }, mapIndex, x, y)
      if (end.mapIndex === mapIndex && end.x === x && end.y === y && end.cell === cell) continue
      floorItems.remove(x, y, item)
      sensors.processThingAdditionOrRemoval(mapIndex, x, y, { kind: 'object', item }, this.isPartySquare(mapIndex, x, y), false)
      this.linkObject(item, end)
    }
    for (const projectile of this.ctx.projectiles.projectiles) {
      if (projectile.mapIndex === mapIndex && projectile.x === x && projectile.y === y) this.moveProjectile(projectile, x, y)
    }
  }

  /** Port of F0251_TIMELINE_ProcessEvent9_Square_Pit: open (SET) or close (CLEAR) a pit; what is on an opened pit falls. */
  private processPitEvent(mapIndex: number, x: number, y: number, effect: Effect): void {
    this.processOpenCloseEvent(mapIndex, x, y, effect, SquareMask.PitOpen)
  }

  /** Port of F0250_TIMELINE_ProcessEvent8_Square_Teleporter: open or close a teleporter; what is on an opened one goes. */
  private processTeleporterEvent(mapIndex: number, x: number, y: number, effect: Effect): void {
    this.processOpenCloseEvent(mapIndex, x, y, effect, SquareMask.TeleporterOpen)
  }

  /**
   * Port of F0242_TIMELINE_ProcessEvent7_Square_FakeWall: open or close a
   * fake wall. It can't close on the party or on material creatures: the
   * event then waits a tick and tries again.
   */
  private processFakeWallEvent(event: TimelineEvent<typeof EventType.FakeWall>): void {
    const { mapIndex, x, y } = event.payload
    const map = this.ctx.dungeon.maps[mapIndex]
    let effect = event.payload.effect
    if (effect === Effect.Toggle) effect = getSquareAttributes(map, x, y) & SquareMask.FakeWallOpen ? Effect.Clear : Effect.Set
    if (effect === Effect.Clear) {
      const group = this.ctx.creatures.groupAt(x, y, mapIndex)
      if (this.isPartySquare(mapIndex, x, y) || (group && !hasAttribute(creatureInfo(group.type), CreatureAttribute.NonMaterial))) {
        this.ctx.engine.timeline.add({ ...event, tickToExecute: event.tickToExecute + 1 })
        return
      }
    }
    setSquareAttribute(map, x, y, SquareMask.FakeWallOpen, effect === Effect.Set)
  }

  private processOpenCloseEvent(mapIndex: number, x: number, y: number, effect: Effect, openMask: number): void {
    const map = this.ctx.dungeon.maps[mapIndex]
    if (effect === Effect.Toggle) effect = getSquareAttributes(map, x, y) & openMask ? Effect.Clear : Effect.Set
    setSquareAttribute(map, x, y, openMask, effect === Effect.Set)
    if (effect === Effect.Set) this.moveSquareThings(mapIndex, x, y)
  }
}

/**
 * Port of F0155_DUNGEON_GetStairsExitDirection: stairs climbed east-west
 * are left eastwards unless a wall (or other stairs) is east of them, then
 * westwards; north-south ones northwards, else southwards.
 */
function stairsExitDirection(map: DungeonMap, x: number, y: number): Direction {
  const northSouth = getStairs(map, x, y)!.northSouth
  const next = relativeSquare(northSouth ? Direction.North : Direction.East, 1, 0, x, y)
  const type = getSquareType(map, next.x, next.y)
  const blocked = type === Element.Wall || type === Element.Stairs
  return (((blocked ? 1 : 0) << 1) + (northSouth ? 0 : 1)) as Direction
}
