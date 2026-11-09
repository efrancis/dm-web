import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { random } from '../core/random.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { DOOR_INFO } from '../data/tables.ts'
import { type Item, ThingType, iconIndex, itemWeight, objectInfo, weaponInfo } from '../items/items.ts'
import { isDoorPassable } from './doors.ts'
import { type Dungeon, Element, getDoor, getSquareType, isDoorDestroyedByAttack, isSolidFakeWall } from './mockMap.ts'
import type { Mover } from './move.ts'
import { type Direction, type Party, isCandidate, relativeSquare } from './party.ts'
import { Effect } from './sensors.ts'
import { AttackType, addPendingDamage, damageAllChampions } from '../party/championTime.ts'
import { poisonChampion } from '../party/poison.ts'

/**
 * Explosion things a spell projectile carries: C0xFF80_THING_FIRST_EXPLOSION
 * + the spell type (DEFS.H C0xFF80_THING_EXPLOSION_FIREBALL ..).
 */
export const ExplosionType = {
  Fireball: 0,
  Slime: 1,
  LightningBolt: 2,
  HarmNonMaterial: 3,
  OpenDoor: 4,
  PoisonBolt: 6,
  PoisonCloud: 7,
  /** C040_EXPLOSION_SMOKE: left where a creature dies. Never carried by a projectile. */
  Smoke: 40,
  /** C050_EXPLOSION_FLUXCAGE: a field that keeps Lord Chaos from moving onto its square (F0224); removed by a C24 event. */
  Fluxcage: 50,
  /** C100 / C101_EXPLOSION_REBIRTH_STEP1 / 2: the flash over a Vi altar bringing a champion back (F0255). Step 1 becomes step 2 after 5 ticks. */
  RebirthStep1: 100,
  RebirthStep2: 101,
} as const
export type ExplosionType = (typeof ExplosionType)[keyof typeof ExplosionType]

/**
 * A flying projectile (PROJECTILE thing plus its C48/C49 event). Squares
 * have four cells (0 NW, 1 NE, 2 SE, 3 SW); a projectile steps one cell,
 * half a square, per tick, so it crosses a square every 2 ticks.
 */
export interface Projectile {
  mapIndex: number
  x: number
  y: number
  cell: number
  /** Teleporters may turn it. */
  direction: Direction
  /** The explosion a spell projectile carries, or null for a thrown object. */
  readonly type: ExplosionType | null
  /** PROJECTILE.Slot for a thrown object. */
  readonly item: Item | null
  kineticEnergy: number
  attack: number
  readonly stepEnergy: number
  /** Its next move is a C48_EVENT_MOVE_PROJECTILE_IGNORE_IMPACTS: the party and creatures moving into it aren't hit yet (F0266). */
  ignoresImpacts?: boolean
}

/** A square an impact's explosion hurts (F0213's target): where the champion or creature that was hit stands. */
interface Square {
  readonly x: number
  readonly y: number
}

/** What G0364_i_CreatureDamageOutcome holds after a projectile hit a creature; 'kept': no creature died, and it keeps the thrown weapon (F0215 with a group slot). */
export type CreatureHit = 'killedNone' | 'killedSome' | 'killedAll' | 'kept'

/** F0217: the potions that explode when thrown, by POTION.Type: Ven (3) and Ful bomb (19). */
const POTION_EXPLOSIONS: Partial<Record<number, ExplosionType>> = { 3: ExplosionType.PoisonCloud, 19: ExplosionType.Fireball }

/** DOOR_INFO MASK0x0002_PROJECTILES_CAN_PASS_THROUGH; OBJECT_INFO.AllowedSlots MASK0x0100_POUCH_AND_PASS_THROUGH_DOORS. */
const DOOR_PROJECTILES_CAN_PASS_THROUGH = 0x0002
const POUCH_AND_PASS_THROUGH_DOORS = 0x0100
/** C176_ICON_JUNK_IRON_KEY .. C191_ICON_JUNK_MASTER_KEY. */
const isKey = (item: Item) => item.thingType === ThingType.Junk && iconIndex(item) >= 176 && iconIndex(item) <= 191

/** F0224: a Fluxcage lasts 100 ticks. */
const FLUXCAGE_TICKS = 100

/** F0217: a projectile hits a champion's head or torso (MASK0x0004_WOUND_HEAD | MASK0x0008_WOUND_TORSO). */
const WOUND_HEAD = 0x0004
const WOUND_TORSO = 0x0008
/** F0213: a blast on the party's square may wound any part of the body (MASK0x0001 .. MASK0x0020). */
const ALL_WOUNDS = 0x003f

/** C0xFF_SINGLE_CENTERED_CREATURE: an explosion in the middle of its square. */
export const CENTERED_CELL = 255

/** An EXPLOSION thing, shown until its C25 event removes it. */
export interface Explosion {
  readonly mapIndex: number
  readonly x: number
  readonly y: number
  /** 0-3, or CENTERED_CELL. */
  readonly cell: number
  /** Changes only from RebirthStep1 to RebirthStep2. */
  type: ExplosionType
  attack: number
}

/**
 * What projectiles can hit besides walls and doors. The creature system
 * implements this (F0217's creature case); returning true stops the projectile.
 */
export interface ProjectileTargets {
  /** F0215_PROJECTILE_Delete for a thrown object: it falls to the floor where the projectile stopped. */
  objectLanded(item: Item, mapIndex: number, x: number, y: number, cell: number): void
  /** F0217's creature case for the creature in `cell` on (x, y): null if there is none there to hit. */
  hitCreature(projectile: Projectile, x: number, y: number, cell: number, impact: ImpactAttack): CreatureHit | null
  /** F0213: a Fireball or Lightning Bolt explosion burns the creatures on the square it hit. */
  explosionDamage(mapIndex: number, x: number, y: number, attack: number): void
  /** F0220: a Harm Non-Material explosion hurts the non-material creatures on its square. */
  harmNonMaterial(mapIndex: number, x: number, y: number, attack: number): void
  /** F0220: each tick a poison cloud lasts, it poisons the creatures on its square. */
  poisonCloudDamage(mapIndex: number, x: number, y: number, attack: number): void
}

/**
 * What F0216 returns, and what it leaves in G0366_i_ProjectilePoisonAttack
 * (slime and poison bolts poison) and G0367_i_ProjectileAttackType.
 */
export interface ImpactAttack {
  readonly attack: number
  readonly poisonAttack: number
  readonly attackType: number
}

/**
 * F0213_EXPLOSION_Create's sound: Fireball, Slime and Lightning Bolt
 * explosions bang (strong above attack 80), the other spells' make the
 * spell sound, smoke is silent.
 */
function playExplosionSound(e: Explosion): void {
  if (e.type === ExplosionType.Smoke) return
  const sound = e.type < ExplosionType.HarmNonMaterial ? (e.attack > 80 ? Sound.StrongExplosion : Sound.WeakExplosion) : Sound.Spell
  requestPlaySound(sound, e.mapIndex, e.x, e.y, SoundMode.PlayIfPrioritized)
}

/**
 * Port of F0216_PROJECTILE_GetImpactAttack for spell projectiles: how hard a
 * projectile hits a creature, from its type, remaining kinetic energy and
 * attack. Harm Non-Material, Open Door and Poison Cloud do no direct damage;
 * a Poison Bolt does a sixteenth of its kinetic energy, plus 1, and its
 * kinetic energy as poison. Slime poisons too.
 */
export function getImpactAttack(p: Projectile): ImpactAttack {
  let attack: number
  let poisonAttack = 0
  let attackType: number = AttackType.Blunt
  if (p.item) {
    // A thrown object: a weapon's kinetic energy (or 0-3), plus its weight.
    const info = weaponInfo(p.item)
    attack = (info ? info.kineticEnergy : random(4)) + itemWeight(p.item)
    return { attack: finishImpactAttack(p, attack), poisonAttack, attackType }
  }
  switch (p.type) {
    case ExplosionType.Slime:
      attack = random(16)
      poisonAttack = attack + 10
      attack += random(32)
      break
    case ExplosionType.PoisonBolt:
      return { attack: (p.kineticEnergy >> 4) + 1, poisonAttack: p.kineticEnergy, attackType: AttackType.Magic }
    case ExplosionType.HarmNonMaterial:
    case ExplosionType.OpenDoor:
    case ExplosionType.PoisonCloud:
      return { attack: 0, poisonAttack, attackType: AttackType.Magic }
    default:
      attackType = AttackType.Fire
      attack = random(16) + random(16) + 10
      if (p.type === ExplosionType.LightningBolt) {
        attackType = AttackType.Lightning
        attack = (attack << 4) + p.kineticEnergy
      }
  }
  return { attack: finishImpactAttack(p, attack), poisonAttack, attackType }
}

/** The end of F0216: combine with kinetic energy, randomise, and weaken with distance flown. */
function finishImpactAttack(p: Projectile, attack: number): number {
  attack = ((attack + p.kineticEnergy) >> 4) + 1
  attack += random((attack >> 1) + 1) + random(4)
  return Math.max(attack >> 1, attack - (32 - (p.attack >> 3)))
}

/**
 * Projectiles and explosions, on any map (PROJEXPL.C). Projectiles fly
 * until they hit a champion, a creature, a wall or a closed door, or run
 * out of kinetic energy; teleporters send them on.
 */
export class Projectiles {
  readonly projectiles: Projectile[] = []
  readonly explosions: Explosion[] = []
  /** Set by the creature system. */
  targets: ProjectileTargets | null = null
  /** A potion that exploded leaves the dungeon (ObjectPool.releaseThing); set by the game. */
  releaseThing: (thingType: ThingType) => void = () => {}
  /** Set once the mover exists: projectiles crossing squares go through it (teleporters). */
  mover: Mover | null = null

  private readonly dungeon: Dungeon
  private readonly engine: TickEngine
  private readonly party: Party

  constructor(dungeon: Dungeon, engine: TickEngine, party: Party) {
    this.dungeon = dungeon
    this.party = party
    this.engine = engine
    const { timeline } = engine
    // F0261 dispatches both move events to F0219; only the first ignores impacts.
    timeline.on(EventType.MoveProjectileIgnoreImpacts, ({ payload }) => this.move(payload.projectile, true))
    timeline.on(EventType.MoveProjectile, ({ payload }) => this.move(payload.projectile, false))
    timeline.on(EventType.Explosion, ({ payload }) => this.processExplosion(payload.explosion))
    // C24_EVENT_REMOVE_FLUXCAGE (not once the game is won).
    timeline.on(EventType.RemoveFluxcage, ({ payload }) => {
      if (!this.party.gameWon) this.removeExplosion(payload.explosion)
    })
  }

  /** Port of F0212_PROJECTILE_Create (for projectiles launched by champions, creatures and launcher sensors). */
  create(
    type: ExplosionType | Item,
    mapIndex: number,
    x: number,
    y: number,
    cell: number,
    direction: Direction,
    kineticEnergy: number,
    attack: number,
    stepEnergy: number,
    launcher = false,
  ): void {
    const item = typeof type === 'object' ? type : null
    const projectile: Projectile = {
      mapIndex,
      x,
      y,
      cell,
      direction,
      type: item ? null : (type as ExplosionType),
      item,
      kineticEnergy: Math.min(kineticEnergy, 255),
      attack,
      stepEnergy,
      ignoresImpacts: !launcher,
    }
    this.projectiles.push(projectile)
    // Projectiles launched by champions or creatures ignore impacts on their first move; a launcher's can hit at once (G0365).
    if (launcher) this.engine.schedule(1, EventType.MoveProjectile, { projectile })
    else this.engine.schedule(1, EventType.MoveProjectileIgnoreImpacts, { projectile })
  }

  /** Port of F0219_PROJECTILE_ProcessEvents48To49_Projectile. */
  private move(p: Projectile, ignoreImpacts: boolean): void {
    p.ignoresImpacts = false
    if (!ignoreImpacts) {
      // F0217 for a champion, then a creature, in the projectile's cell.
      if (p.mapIndex === this.party.mapIndex && p.x === this.party.x && p.y === this.party.y && this.hitsChampion(p, p.cell, p)) return
      if (this.hitsCreature(p, p.cell, p)) return
      if (p.kineticEnergy <= p.stepEnergy) {
        // F0215_PROJECTILE_Delete: a spent spell vanishes; a thrown object drops.
        this.remove(p)
        if (p.item) this.targets?.objectLanded(p.item, p.mapIndex, p.x, p.y, p.cell)
        return
      }
      p.kineticEnergy -= p.stepEnergy
      p.attack = Math.max(0, p.attack - p.stepEnergy)
    }

    // A projectile in the front half of its square crosses into the next one.
    const map = this.dungeon.maps[p.mapIndex]
    const movesToOtherSquare = p.direction === p.cell || ((p.direction + 1) & 3) === p.cell
    const destination = movesToOtherSquare ? relativeSquare(p.direction, 1, 0, p.x, p.y) : { x: p.x, y: p.y }
    const destinationType = movesToOtherSquare ? getSquareType(map, destination.x, destination.y) : Element.Corridor
    // Walls stop projectiles, and so do closed fake walls that aren't imaginary and stairs entered from other stairs.
    if (
      destinationType === Element.Wall ||
      (destinationType === Element.FakeWall && isSolidFakeWall(map, destination.x, destination.y)) ||
      (destinationType === Element.Stairs && getSquareType(map, p.x, p.y) === Element.Stairs)
    ) {
      // F0217 with no target: it explodes on its own square.
      this.impact(p, p.cell, p)
      return
    }
    const cell = ((p.direction & 1) === (p.cell & 1) ? p.cell - 1 : p.cell + 1) & 3
    // Stopped by a door, it explodes in its new cell, but a thrown object falls in the cell it came from.
    if (!movesToOtherSquare && getSquareType(map, p.x, p.y) === Element.Door && this.hitsDoor(p)) {
      this.impact(p, cell, p)
      return
    }
    p.cell = cell
    if (movesToOtherSquare && this.mover) {
      this.mover.moveProjectile(p, destination.x, destination.y)
    } else {
      p.x = destination.x
      p.y = destination.y
    }
    // F0219: away from the party's map projectiles move every 3 ticks.
    this.engine.schedule(p.mapIndex === this.party.mapIndex ? 1 : 3, EventType.MoveProjectile, { projectile: p })
  }

  /**
   * F0217_PROJECTILE_HasImpactOccured, champion case: a projectile hits the
   * living champion in `cell` (an empty cell lets it fly on): they take
   * the impact in the head or torso, and half the time the poison of
   * slime or a poison bolt. Then the projectile explodes (a fireball's
   * blast hurts the whole party, see explode). `target` is the party's
   * square: the projectile's own, or the one the party is leaving (F0266).
   */
  private hitsChampion(p: Projectile, cell: number, target: Square): boolean {
    const { party } = this
    // F0285_CHAMPION_GetIndexInCell.
    const championIndex = party.champions.findIndex((c) => c.cell === cell && c.currentHealth)
    if (championIndex < 0) return false
    const impact = getImpactAttack(p)
    const champion = party.champions[championIndex]
    const damage = isCandidate(party, championIndex) ? 0 : addPendingDamage(champion, impact.attack, WOUND_HEAD | WOUND_TORSO, impact.attackType)
    if (damage && impact.poisonAttack && random(2)) poisonChampion(this.engine, party, championIndex, impact.poisonAttack)
    this.impact(p, cell, target)
    return true
  }

  /** F0217_PROJECTILE_HasImpactOccured, creature case: the creature in `cell` on `target` (see ProjectileTargets.hitCreature); then the projectile explodes. */
  private hitsCreature(p: Projectile, cell: number, target: Square): CreatureHit | null {
    const hit = this.targets?.hitCreature(p, target.x, target.y, cell, getImpactAttack(p)) ?? null
    if (hit) this.impact(p, cell, target, hit === 'kept')
    return hit
  }

  /**
   * Port of F0266_MOVE_IsKilledByProjectileImpact: the party or a group
   * (`occupied`: which cells of its square have a champion or creature)
   * moving from `source` to `destination` (null: off the map, by stairs)
   * runs into the projectiles on its square, except those just launched.
   * Moving to an adjacent square, those in its front cells also hit what
   * is behind them, and those in the destination's back cells what is
   * in front of them, so nothing passes through a projectile. Returns
   * whether the group was killed.
   */
  impactsOnMove(occupant: 'champion' | 'creature', occupied: readonly boolean[], mapIndex: number, source: Square, destination: Square | null): boolean {
    // By projectile cell, the cell of the champion or creature it would hit (-1: none).
    const cells = occupied.map((o, cell) => (o ? cell : -1))
    let destinationCells: number[] | null = null
    if (destination && Math.abs(source.x - destination.x) + Math.abs(source.y - destination.y) === 1) {
      const primary = destination.y < source.y ? 0 : destination.x > source.x ? 1 : destination.y > source.y ? 2 : 3
      const secondary = (primary + 1) & 3
      destinationCells = [-1, -1, -1, -1]
      destinationCells[(primary + 3) & 3] = cells[primary]
      destinationCells[(secondary + 1) & 3] = cells[secondary]
      if (destinationCells.every((c) => c < 0)) destinationCells = null
      if (cells[primary] < 0) cells[primary] = cells[(primary + 3) & 3]
      if (cells[secondary] < 0) cells[secondary] = cells[(secondary + 1) & 3]
    }
    // After each impact the square's projectiles are looked at again from the first.
    const hitsOn = (square: Square, cellsHit: readonly number[]): boolean => {
      let hit: CreatureHit | boolean | null
      do {
        hit = null
        for (const p of this.projectiles) {
          if (p.mapIndex !== mapIndex || p.x !== square.x || p.y !== square.y || p.ignoresImpacts || cellsHit[p.cell] < 0) continue
          const cell = cellsHit[p.cell]
          hit = occupant === 'champion' ? this.hitsChampion(p, cell, source) : this.hitsCreature(p, cell, source)
          if (!hit) continue
          this.deleteEvent(p)
          if (hit === 'killedAll') return true
          break
        }
      } while (hit)
      return false
    }
    if (hitsOn(source, cells)) return true
    return destinationCells !== null && hitsOn(destination!, destinationCells)
  }

  /**
   * Port of F0218_PROJECTILE_GetImpactCount for a creature: the projectiles
   * in `cell` on (x, y) hit the creature there, until one kills the whole
   * group. Returns what the last impact did to the group (null: none hit).
   * F0209 passes GROUP.Cells, which only matches a cell for a lone creature
   * (BUG0_70).
   */
  creatureImpacts(mapIndex: number, x: number, y: number, cell: number): CreatureHit | null {
    let last: CreatureHit | null = null
    let hit: CreatureHit | null
    do {
      hit = null
      for (const p of this.projectiles) {
        if (p.mapIndex !== mapIndex || p.x !== x || p.y !== y || p.cell !== cell) continue
        if (!(hit = this.hitsCreature(p, cell, p))) continue
        this.deleteEvent(p)
        last = hit
        if (hit === 'killedAll') return last
        break
      }
    } while (hit)
    return last
  }

  /** F0214_PROJECTILE_DeleteEvent: a projectile stopped by something moving into it doesn't move again. */
  private deleteEvent(p: Projectile): void {
    this.engine.timeline.deleteWhere(
      (e) => (e.eventType === EventType.MoveProjectile || e.eventType === EventType.MoveProjectileIgnoreImpacts) && (e.payload as { projectile: Projectile }).projectile === p,
    )
  }

  /**
   * F0217_PROJECTILE_HasImpactOccured, door case: the door sits across the
   * middle of its square. Open Door toggles doors that have a button and
   * always stops (unless the door is destroyed). Other projectiles pass
   * destroyed doors and doors at most a quarter closed, and some go
   * through doors projectiles can pass (portcullises): spells from Harm
   * Non-Material up, and objects that fit a pouch if their attack beats a
   * random 0-127 (but not keys, CHANGE2_04). A projectile that stops on a
   * door strikes it, and may break it at once (F0232, a melee attack).
   */
  private hitsDoor(p: Projectile): boolean {
    const map = this.dungeon.maps[p.mapIndex]
    const door = getDoor(map, p.x, p.y)!
    if (!door.destroyed && p.type === ExplosionType.OpenDoor) {
      if (door.button) this.engine.schedule(1, EventType.Door, { mapIndex: p.mapIndex, x: p.x, y: p.y, cell: 0, effect: Effect.Toggle })
      return true
    }
    if (door.destroyed || isDoorPassable(door)) return false
    if (DOOR_INFO[door.doorSet].attributes & DOOR_PROJECTILES_CAN_PASS_THROUGH) {
      if (p.item === null) {
        if (p.type! >= ExplosionType.HarmNonMaterial) return false
      } else if (p.attack > random(128) && objectInfo(p.item).allowedSlots & POUCH_AND_PASS_THROUGH_DOORS && !isKey(p.item)) {
        return false
      }
    }
    const attack = getImpactAttack(p).attack + 1
    isDoorDestroyedByAttack(this.engine, map, p.x, p.y, attack + random(attack), false, 0)
    return true
  }

  /**
   * F0217's impact: the projectile stops and F0213_EXPLOSION_Create puts an
   * explosion in `cell` of its square, as strong as the projectile's
   * remaining kinetic energy. Slime only hurts what it hits, with no
   * explosion; lightning explodes at half strength, a poison bolt at a
   * quarter, for one tick; poison clouds centre. Fireball and lightning
   * explosions also burn the party or creatures on the `target` square.
   * A thrown object falls in the projectile's own cell (F0215).
   */
  private impact(p: Projectile, cell: number, target: Square, keptByCreature = false): void {
    this.remove(p)
    const { x, y } = p
    // A thrown Ven potion or Ful bomb explodes with its power (a poison cloud, a fireball); the flask is gone.
    const potionExplosion = p.item?.thingType === ThingType.Potion ? POTION_EXPLOSIONS[p.item.type] : undefined
    if (potionExplosion !== undefined) {
      this.releaseThing(ThingType.Potion)
      this.explode(p.mapIndex, x, y, cell, potionExplosion, p.item!.power ?? 0, target)
      return
    }
    if (p.item || p.type === ExplosionType.Slime) {
      // No explosion: a thud, metallic for weapons.
      const sound = p.item?.thingType === ThingType.Weapon ? Sound.MetallicThud : Sound.WoodenThud
      requestPlaySound(sound, p.mapIndex, p.x, p.y, SoundMode.PlayIfPrioritized)
      if (p.item && !keptByCreature) this.targets?.objectLanded(p.item, p.mapIndex, x, y, p.cell)
      return
    }
    let attack = p.kineticEnergy
    if (p.type === ExplosionType.PoisonBolt && !(attack >>= 2)) return
    if (p.type === ExplosionType.LightningBolt && !(attack >>= 1)) return
    this.explode(p.mapIndex, x, y, cell, p.type!, attack, target)
  }

  /** F0213_EXPLOSION_Create where a projectile hit: poison clouds centre; fireball and lightning explosions burn the target square's party or creatures. */
  private explode(mapIndex: number, x: number, y: number, cell: number, type: ExplosionType, attack: number, target: Square): void {
    const explosionCell = type === ExplosionType.PoisonCloud ? CENTERED_CELL : cell
    const explosion: Explosion = { mapIndex, x, y, cell: explosionCell, type, attack }
    this.explosions.push(explosion)
    this.engine.schedule(1, EventType.Explosion, { explosion })
    playExplosionSound(explosion)
    if (type === ExplosionType.Fireball || type === ExplosionType.LightningBolt) {
      let areaAttack = (attack >> 1) + 1
      areaAttack += random(areaAttack) + 1
      if (type === ExplosionType.Fireball || (areaAttack >>= 1)) {
        const { party } = this
        // On the party's square the blast burns every champion, anywhere on the body.
        if (mapIndex === party.mapIndex && target.x === party.x && target.y === party.y) damageAllChampions(party, areaAttack, ALL_WOUNDS, AttackType.Fire)
        else this.targets?.explosionDamage(mapIndex, target.x, target.y, areaAttack)
      }
    }
  }

  /** F0224's Fluxcage: a field on a square for 100 ticks (C24). */
  createFluxcage(mapIndex: number, x: number, y: number): void {
    const explosion: Explosion = { mapIndex, x, y, cell: CENTERED_CELL, type: ExplosionType.Fluxcage, attack: 0 }
    this.explosions.push(explosion)
    this.engine.schedule(FLUXCAGE_TICKS, EventType.RemoveFluxcage, { explosion })
  }

  /** Port of F0221_GROUP_IsFluxcageOnSquare: never on walls or stairs. */
  isFluxcageOnSquare(mapIndex: number, x: number, y: number): boolean {
    const type = getSquareType(this.dungeon.maps[mapIndex], x, y)
    if (type === Element.Wall || type === Element.Stairs) return false
    return this.explosions.some((e) => e.type === ExplosionType.Fluxcage && e.mapIndex === mapIndex && e.x === x && e.y === y)
  }

  /** An explosion leaves its square for good. */
  removeExplosion(explosion: Explosion): void {
    const index = this.explosions.indexOf(explosion)
    if (index >= 0) this.explosions.splice(index, 1)
  }

  /** F0213_EXPLOSION_Create for an explosion not caused by a projectile (smoke). */
  createExplosion(type: ExplosionType, attack: number, mapIndex: number, x: number, y: number, cell: number): void {
    const explosion: Explosion = { mapIndex, x, y, cell, type, attack }
    this.explosions.push(explosion)
    this.engine.schedule(type === ExplosionType.RebirthStep1 ? 5 : 1, EventType.Explosion, { explosion })
    playExplosionSound(explosion)
  }

  /**
   * F0220_EXPLOSION_ProcessEvent25_Explosion: most explosions last one tick;
   * a fireball or lightning explosion may break a door on its square, Harm
   * Non-Material hurts non-material creatures there; a poison cloud hurts
   * what is on its square and thins out by 3 a tick, smoke by 40; rebirth step 1
   * turns into step 2 with a bang, for one more tick.
   */
  private processExplosion(explosion: Explosion): void {
    const { mapIndex, x, y } = explosion
    // Every explosion's attack: 1 to 5 for a poison cloud, about half to all of its strength otherwise.
    let attack: number
    if (explosion.type === ExplosionType.PoisonCloud) {
      attack = Math.max(1, Math.min(explosion.attack >> 5, 4) + random(2))
    } else {
      attack = (explosion.attack >> 1) + 1
      attack += random(attack) + 1
    }
    const map = this.dungeon.maps[mapIndex]
    switch (explosion.type) {
      case ExplosionType.LightningBolt:
      case ExplosionType.Fireball:
        // Lightning at half strength; either can break a door on its square (a magic attack).
        if (explosion.type === ExplosionType.LightningBolt && !(attack >>= 1)) break
        if (getSquareType(map, x, y) === Element.Door) isDoorDestroyedByAttack(this.engine, map, x, y, attack, true, 0)
        break
      case ExplosionType.HarmNonMaterial:
        this.targets?.harmNonMaterial(mapIndex, x, y, attack)
        break
      case ExplosionType.RebirthStep1:
        explosion.type = ExplosionType.RebirthStep2
        requestPlaySound(Sound.StrongExplosion, mapIndex, x, y, SoundMode.PlayIfPrioritized)
        this.engine.schedule(1, EventType.Explosion, { explosion })
        return
      case ExplosionType.PoisonCloud: {
        // The champions on its square take it as a Normal attack, creatures as poison.
        const party = this.party
        if (mapIndex === party.mapIndex && x === party.x && y === party.y) {
          damageAllChampions(party, attack, 0, AttackType.Normal)
        } else {
          this.targets?.poisonCloudDamage(mapIndex, x, y, attack)
        }
        break
      }
    }
    const thinning =
      explosion.type === ExplosionType.PoisonCloud ? (explosion.attack >= 6 ? 3 : 0) : explosion.type === ExplosionType.Smoke ? (explosion.attack > 55 ? 40 : 0) : 0
    if (thinning) {
      explosion.attack -= thinning
      this.engine.schedule(1, EventType.Explosion, { explosion })
      return
    }
    this.explosions.splice(this.explosions.indexOf(explosion), 1)
  }

  private remove(p: Projectile): void {
    this.projectiles.splice(this.projectiles.indexOf(p), 1)
  }
}
