import { Sound, SoundMode, creatureAttackSound, creatureMovementSound, requestPlaySound } from '../audio/sound.ts'
import { random } from '../core/random.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType, type GroupEventPayload, type GroupEventType, isGroupEventType } from '../core/timeline.ts'
import { dmDoorState } from '../dungeon/doors.ts'
import type { MoveCreatures, Mover } from '../dungeon/move.ts'
import {
  type Dungeon,
  type DungeonMap,
  Element,
  SquareMask,
  type Teleporter,
  TeleporterScope,
  getDoor,
  getSquareAttributes,
  getSquareType,
  getTeleporter,
  isClosedFakeWall,
  isSolidFakeWall,
} from '../dungeon/mockMap.ts'
import { type Direction, type Party, isCandidate, normalizeDirection, relativeSquare } from '../dungeon/party.ts'
import { CENTERED_CELL, type CreatureHit, ExplosionType, type ImpactAttack, type Projectile, type ProjectileTargets, type Projectiles } from '../dungeon/projectiles.ts'
import { type Item, ThingType, WeaponType, iconIndex, itemFromObjectInfoIndex, itemWeight } from '../items/items.ts'
import type { ObjectPool } from '../items/objectPool.ts'
import { Slot, Statistic, equip, getSkillLevel } from '../party/champion.ts'
import { getDexterity, getStrength, isLucky, statisticAdjustedAttack } from '../party/championStats.ts'
import { addPendingDamage, decrementStamina } from '../party/championTime.ts'
import { type ExperienceContext, addSkillExperience } from '../party/experience.ts'
import { poisonChampion } from '../party/poison.ts'
import { getScentOrdinal } from '../party/scents.ts'
import { CREATURE_FIXED_POSSESSIONS, ORDERED_CELLS_TO_ATTACK, WOUND_MASKS } from '../data/tables.ts'
import { wakeUp } from '../party/rest.ts'
import {
  CreatureAttribute,
  CreatureGraphic,
  CreatureSize,
  CreatureType,
  IMMOBILE,
  attackRange,
  creatureHeight,
  creatureInfo,
  creatureSize,
  fearResistance,
  hasAttribute,
  maximumHorizontalOffset,
  maximumVerticalOffset,
  nextAttackAspectUpdateTicks,
  nextBehaviorUpdateAfterAttackTicks,
  nextNonAttackAspectUpdateTicks,
  sightRange,
  smellRange,
  wariness,
} from './creatureInfo.ts'

/** M058_EXPERIENCE: how much fighting this creature teaches. */
const creatureExperience = (properties: number) => (properties >> 8) & 0x000f
/** CREATURE_INFO.Dexterity 255: the creature always hits and is never hit. */
const ALWAYS_HITS = 255
/** C255_UNKNOWN in CREATURE_INFO.AttackTicks. */
const NEVER_ATTACKS = 255
/** C255_IMMUNE_TO_DAMAGE in CREATURE_INFO.Defense. */
const IMMUNE_TO_DAMAGE = 255
/** M060_FIRE_RESISTANCE; 15 = immune. */
const fireResistance = (resistances: number) => (resistances >> 4) & 0x000f
/** M061_POISON_RESISTANCE; C15_IMMUNE_TO_POISON. */
const poisonResistance = (resistances: number) => (resistances >> 8) & 0x000f
const IMMUNE_TO_POISON = 15

/** Port of F0192_GROUP_GetResistanceAdjustedPoisonAttack: poison hurts creatures less the more they resist it. */
function resistanceAdjustedPoisonAttack(creatureType: number, poisonAttack: number): number {
  if (!poisonAttack) return 0
  const resistance = poisonResistance(creatureInfo(creatureType).resistances)
  if (resistance === IMMUNE_TO_POISON) return 0
  return Math.trunc(((poisonAttack + random(4)) << 3) / (resistance + 1))
}
/** F0217: the thrown weapons creatures with MASK0x0400_KEEP_THROWN_SHARP_WEAPONS keep. */
const KEPT_THROWN_WEAPONS: readonly number[] = [WeaponType.Dagger, WeaponType.Arrow, WeaponType.Slayer, WeaponType.PoisonDart, WeaponType.ThrowingStar]

/** G0376_ui_MaximumActiveGroupCount (GROUP.C F0196). */
const MAXIMUM_ACTIVE_GROUP_COUNT = 110

/** F0207: a creature's spell loses 8 kinetic energy per cell it flies. */
const SPELL_STEP_ENERGY = 8
/** F0401: fright amount and influence experience by action (C004 Blow Horn, C008 War Cry, C022 Confuse, C037 Calm, C041 Brandish). */
const FRIGHT_BY_ACTION: Readonly<Record<number, readonly [number, number]>> = { 4: [6, 20], 8: [3, 12], 22: [12, 45], 37: [7, 35], 41: [6, 30] }
/** G0025_auc_Graphic562_StealFromSlotIndices: the action hand, else the ready hand. */
const STEAL_FROM_SLOTS: readonly number[] = [Slot.ActionHand, Slot.ReadyHand, Slot.ReadyHand, Slot.ReadyHand, Slot.ReadyHand, Slot.ReadyHand, Slot.ReadyHand, Slot.ReadyHand]

/** F0209: frozen creatures' events wait this long. */
const FREEZE_LIFE_RETRY_TICKS = 4
/** C14_SKILL_INFLUENCE; C15_IMMUNE_TO_FEAR. */
const SKILL_INFLUENCE = 14
const IMMUNE_TO_FEAR = 15
/** C07_SKILL_PARRY. */
const SKILL_PARRY = 7
/** Weapon icons F0231 treats specially. */
const ICON_DIAMOND_EDGE = 39
const ICON_VORPAL_BLADE = 40
const ICON_HARDCLEAVE = 43

/**
 * Creature groups and their AI (GROUP.C). A group is 1-4 creatures of one type on one
 * square; quarter-square creatures stand in the square's four cells (0 NW,
 * 1 NE, 2 SE, 3 SW), like champions do in the party's square.
 */

/** DEFS.H C0_BEHAVIOR_WANDER .. C7_BEHAVIOR_APPROACH (2-4 are never used). */
export const Behavior = { Wander: 0, Flee: 5, Attack: 6, Approach: 7 } as const
export type Behavior = (typeof Behavior)[keyof typeof Behavior]
export const BEHAVIOR_NAMES: Readonly<Record<number, string>> = { 0: 'wander', 5: 'flee', 6: 'attack', 7: 'approach' }

/** ACTIVE_GROUP.Aspect bits: how the creature is drawn. */
export interface CreatureAspect {
  /** MASK0x0080_IS_ATTACKING: drawn with the attack bitmap. */
  attacking: boolean
  /** MASK0x0040_FLIP_BITMAP: drawn mirrored. */
  flip: boolean
  /** Indices into the shift sets (0-7) for a little jitter. */
  horizontalOffset: number
  verticalOffset: number
}

export interface Creature {
  health: number
  /** Cell in the square (unused while the group is centred). */
  cell: number
  direction: Direction
  aspect: CreatureAspect
}

/** GROUP + ACTIVE_GROUP. */
export interface Group {
  /** Changes only in the fuse sequence (Lord Chaos, Lord Order, Grey Lord, F0446). */
  type: CreatureType
  /**
   * The map the group is on. Groups on the party's map are active
   * (ACTIVE_GROUP) and behave fully; the others only wander now and then (F0209).
   */
  mapIndex: number
  /** -1 while the group waits to arrive somewhere (F0265). */
  x: number
  y: number
  /** Creature 0 first; GROUP.Count is creatures.length - 1. */
  creatures: Creature[]
  /** Cells == C0xFF_SINGLE_CENTERED_CREATURE: a lone creature in the middle of the square. */
  centered: boolean
  behavior: Behavior
  /** ACTIVE_GROUP.LastMoveTime: the low byte of the game time of the last move. */
  lastMoveTime: number
  delayFleeingFromTarget: number
  /** Where the party was last seen. */
  targetX: number
  targetY: number
  priorX: number
  priorY: number
  homeX: number
  homeY: number
  /** GROUP.Slot: the objects the group carries, first first, dropped when it dies (F0188). */
  possessions: Item[]
}

/** C0..C2_OUTCOME of F0190. */
export const Outcome = { KilledNone: 0, KilledSome: 1, KilledAll: 2 } as const
export type Outcome = (typeof Outcome)[keyof typeof Outcome]

/** GROUP.Cells (ACTIVE_GROUP.Cells): 2 bits per creature, or C0xFF_SINGLE_CENTERED_CREATURE. */
function packedCells(group: Group): number {
  return group.centered ? CENTERED_CELL : group.creatures.reduce((cells, c, i) => cells | (c.cell << (i << 1)), 0)
}

/** CM1..CM3_EVENT_CREATE_REACTION_EVENT_*: F0209 called directly to schedule a reaction. */
const Reaction = { PartyIsAdjacent: -1, HitByProjectile: -2, DangerOnSquare: -3 } as const

/** F0241: what a closing door does to creatures under it. */
const DOOR_ATTACK = 5

/** C4_BEHAVIOR_USELESS: F0180/F0184 reset any behaviour from here up (flee, attack, approach) to wander. */
const BEHAVIOR_USELESS = 4

const isGroupEventAt = (payload: object, mapIndex: number, x: number, y: number) =>
  'ticks' in payload && (payload as GroupEventPayload).mapIndex === mapIndex && (payload as GroupEventPayload).x === x && (payload as GroupEventPayload).y === y

/** bySquare's key: groups of every map share the index. */
const groupKey = (mapIndex: number, x: number, y: number) => `${mapIndex},${x},${y}`

const next = (d: number) => ((d + 1) & 3) as Direction
const previous = (d: number) => ((d + 3) & 3) as Direction
const opposite = (d: number) => ((d + 2) & 3) as Direction
/** F0226 / M038_DISTANCE: Manhattan distance. */
const distance = (x1: number, y1: number, x2: number, y2: number) => Math.abs(x1 - x2) + Math.abs(y1 - y2)

/**
 * Port of F0227_GROUP_IsDestinationVisibleFromSource: is the destination in
 * the 90-degree cone looking `direction` from the source? (The other
 * directions are reduced to the West case by swapping coordinates.)
 */
function isDestinationVisibleFromSource(direction: number, sx: number, sy: number, dx: number, dy: number): boolean {
  switch (direction) {
    case 2: // South
      ;[sx, dy, dx, sy] = [dy, sx, sy, dx]
      break
    case 1: // East
      ;[sx, dx, sy, dy] = [dx, sx, dy, sy]
      break
    case 0: // North
      ;[sx, sy, dx, dy] = [sy, sx, dy, dx]
  }
  sx -= dx - 1
  return sx > 0 && Math.abs(sy - dy) <= sx
}

/**
 * Port of F0228_GROUP_GetDirectionsWhereDestinationIsVisibleFromSource: the
 * main direction toward the destination, and a secondary one
 * (G0363_i_SecondaryDirectionToOrFromParty) to try if that is blocked.
 */
function directionsToward(sx: number, sy: number, dx: number, dy: number): { primary: Direction; secondary: Direction } {
  if (sx === dx) return { primary: sy > dy ? 0 : 2, secondary: ((random(65536) & 2) + 1) as Direction }
  if (sy === dy) return { primary: sx > dx ? 3 : 1, secondary: (random(65536) & 2) as Direction }
  for (let dir = 0; dir < 4; dir++) {
    if (!isDestinationVisibleFromSource(dir, sx, sy, dx, dy)) continue
    let secondary = next(dir)
    if (!isDestinationVisibleFromSource(secondary, sx, sy, dx, dy)) {
      if (dir !== 0 || !isDestinationVisibleFromSource((secondary = previous(dir)), sx, sy, dx, dy)) {
        return { primary: dir as Direction, secondary: next((random(65536) & 2) + dir) }
      }
    }
    if (random(2)) return { primary: secondary, secondary: dir as Direction }
    return { primary: dir as Direction, secondary }
  }
  return { primary: 0, secondary: 1 } // Unreachable: some direction always sees the destination.
}

/**
 * Port of F0199_GROUP_GetDistanceBetweenUnblockedSquares: walk a line from
 * the destination back toward the source; 0 if a square on it is blocked,
 * otherwise the distance between the squares.
 */
function distanceBetweenUnblockedSquares(sx: number, sy: number, dx: number, dy: number, isBlocked: (x: number, y: number) => boolean): number {
  if (distance(sx, sy, dx, dy) <= 1) return 1
  const distanceX = Math.abs(dx - sx)
  const distanceY = Math.abs(dy - sy)
  const xSmaller = distanceX < distanceY
  const equal = distanceX === distanceY
  let pathX = dx
  let pathY = dy
  const xStep = dx - sx > 0 ? -1 : 1
  const yStep = dy - sy > 0 ? -1 : 1
  /** The line's slope through (x, y) relative to the source, in 64ths. */
  const slope = (x: number, y: number) =>
    xSmaller ? (y - sy ? Math.trunc(((x - sx) << 6) / (y - sy)) : 128) : x - sx ? Math.trunc(((y - sy) << 6) / (x - sx)) : 128
  const target = slope(pathX, pathY)
  do {
    if (equal) {
      if ((isBlocked(pathX + xStep, pathY) && isBlocked(pathX, pathY + yStep)) || isBlocked((pathX += xStep), (pathY += yStep))) return 0
    } else {
      const a = Math.abs(slope(pathX + xStep, pathY) - target)
      const b = Math.abs(slope(pathX, pathY + yStep) - target)
      if (a < b) pathX += xStep
      else pathY += yStep
      if (isBlocked(pathX, pathY) && (a !== b || isBlocked((pathX += xStep), (pathY -= yStep)))) return 0
    }
  } while (distance(pathX, pathY, sx, sy) > 1)
  return distance(sx, sy, dx, dy)
}

/** The C29-C41 event a group receives, and its F0208 tick carry. */
interface NextEvent {
  time: number
  type: GroupEventType
  priority: number
  mapIndex: number
  x: number
  y: number
}

/** F0209's per-call globals (G0381-G0390) and locals. */
interface AiContext {
  distanceToParty: number
  primaryToParty: Direction
  secondaryToParty: Direction
  /** G0363_i_SecondaryDirectionToOrFromParty, set by every F0228 call. */
  secondary: Direction
  testedDirections: boolean[]
  blockedByParty: boolean
  /** G0385_ac_FluxCages / G0386_ui_FluxCageCount: for Lord Chaos, the directions F0202 found a Fluxcage in, and how many. */
  fluxCages: boolean[]
  fluxCageCount: number
}

export class Creatures implements ProjectileTargets, MoveCreatures {
  /** The groups of every map. */
  readonly allGroups: Group[] = []
  /** Moves groups (and the objects they drop) between squares; set once the mover exists. */
  mover!: Mover

  private readonly engine: TickEngine
  private readonly dungeon: Dungeon
  private readonly party: Party
  private readonly projectiles: Projectiles
  private readonly paletteIndex: () => number
  private readonly experience: ExperienceContext
  private readonly bySquare = new Map<string, Group>()
  /** Set while a group falls: where its dead creatures' possessions drop (F0187). */
  private dropPossessionsAt: { mapIndex: number; x: number; y: number } | null = null
  /** The object records the possessions take (F0166). */
  private readonly objects: ObjectPool
  private ctx: AiContext = {
    distanceToParty: 0,
    primaryToParty: 0,
    secondaryToParty: 0,
    secondary: 0,
    testedDirections: [false, false, false, false],
    blockedByParty: false,
    fluxCages: [false, false, false, false],
    fluxCageCount: 0,
  }

  constructor(engine: TickEngine, dungeon: Dungeon, party: Party, projectiles: Projectiles, paletteIndex: () => number, experience: ExperienceContext, objects: ObjectPool) {
    this.engine = engine
    this.objects = objects
    this.dungeon = dungeon
    this.party = party
    this.projectiles = projectiles
    this.paletteIndex = paletteIndex
    this.experience = experience
    projectiles.targets = this
    for (let type = EventType.GroupReactionDangerOnSquare; type <= EventType.UpdateBehaviorCreature3; type++) {
      if (!isGroupEventType(type)) continue
      engine.timeline.on(type, ({ payload }) => this.processEvent(type, payload.x, payload.y, payload.ticks, payload.mapIndex))
    }
  }

  /** The groups on the party's map (the active ones). */
  get groups(): Group[] {
    return this.allGroups.filter((g) => g.mapIndex === this.party.mapIndex && g.x >= 0)
  }

  /** The party's map: the one active groups live on. */
  private get map(): DungeonMap {
    return this.dungeon.maps[this.party.mapIndex]
  }

  /** F0175_GROUP_GetThing, on the party's map unless another is given. */
  groupAt(x: number, y: number, mapIndex = this.party.mapIndex): Group | undefined {
    return this.bySquare.get(groupKey(mapIndex, x, y))
  }

  /**
   * Place a new group, as F0185_GROUP_GetGenerated builds one, then activate
   * it as the party arriving on the map does (F0183 + F0180). Each creature
   * gets base health x `healthMultiplier` plus up to a quarter more. Groups
   * of several creatures start in consecutive cells from a random one; a
   * lone creature stands in the middle of the square.
   */
  spawn(type: CreatureType, count: number, x: number, y: number, direction: Direction, healthMultiplier = 1, mapIndex = this.party.mapIndex): Group {
    const info = creatureInfo(type)
    let cell = random(4)
    const creatures: { health: number; cell: number }[] = []
    for (let i = 0; i < count; i++) {
      creatures.push({ health: info.baseHealth * healthMultiplier + random((info.baseHealth >> 2) + 1), cell })
      cell = (cell + (creatureSize(info) === CreatureSize.Half ? 2 : 1)) & 3
    }
    return this.place({ type, mapIndex, x, y, direction, behavior: Behavior.Wander, centered: count === 1, creatures })
  }

  /**
   * Port of F0185_GROUP_GetGenerated: a group generator's new group of
   * `count` + 1 creatures, all facing `direction`. Each creature, last
   * first, gets base health x `healthMultiplier` plus up to a quarter more;
   * several creatures take consecutive cells from a random one (every
   * other cell for half-square creatures), a lone one the middle of the
   * square. It arrives like a moving group (F0267 from nowhere: pits,
   * teleporters and floor sensors act, and it waits while the party is
   * there) and buzzes when it does. None is made on the party's map
   * when 105 groups are already active there.
   */
  generateGroup(type: CreatureType, healthMultiplier: number, count: number, direction: Direction, mapIndex: number, x: number, y: number): void {
    if (mapIndex === this.party.mapIndex && this.groups.length >= MAXIMUM_ACTIVE_GROUP_COUNT - 5) return
    const info = creatureInfo(type)
    const centered = count === 0
    let cell = centered ? 0 : random(4)
    const creatures: Creature[] = new Array(count + 1)
    for (let index = count; index >= 0; index--) {
      const health = info.baseHealth * healthMultiplier + random((info.baseHealth >> 2) + 1)
      creatures[index] = { health, cell: centered ? 0 : cell, direction, aspect: { attacking: false, flip: false, horizontalOffset: 0, verticalOffset: 0 } }
      if (!centered) cell = (cell + (creatureSize(info) === CreatureSize.Half ? 2 : 1)) & 3
    }
    const group: Group = {
      type,
      mapIndex,
      x: -1,
      y: -1,
      creatures,
      centered,
      behavior: Behavior.Wander,
      possessions: [],
      lastMoveTime: 0,
      delayFleeingFromTarget: 0,
      targetX: x,
      targetY: y,
      priorX: x,
      priorY: y,
      homeX: x,
      homeY: y,
    }
    this.allGroups.push(group)
    if (!this.mover.moveGroup(group, null, x, y)) requestPlaySound(Sound.Buzz, mapIndex, x, y, SoundMode.PlayIfPrioritized)
  }

  /** For loading: replace every group (their events come with the timeline). */
  restore(groups: readonly Group[]): void {
    this.allGroups.length = 0
    this.bySquare.clear()
    for (const group of groups) {
      this.allGroups.push(group)
      if (group.x >= 0) this.bySquare.set(groupKey(group.mapIndex, group.x, group.y), group)
    }
  }

  /**
   * Place a group as the dungeon file stores it (GROUP: health and cell of
   * each creature, one direction for all), then activate it like spawn().
   */
  place(spec: {
    type: CreatureType
    mapIndex: number
    x: number
    y: number
    direction: Direction
    behavior: Behavior
    centered: boolean
    creatures: readonly { health: number; cell: number }[]
    possessions?: readonly Item[]
  }): Group {
    const { type, mapIndex, x, y, direction } = spec
    const group: Group = {
      type,
      mapIndex,
      x,
      y,
      creatures: spec.creatures.map(
        ({ health, cell }): Creature => ({ health, cell, direction, aspect: { attacking: false, flip: false, horizontalOffset: 0, verticalOffset: 0 } }),
      ),
      centered: spec.centered,
      behavior: spec.behavior,
      possessions: [...(spec.possessions ?? [])],
      lastMoveTime: (this.engine.gameTime - 127) & 255,
      delayFleeingFromTarget: 0,
      targetX: x,
      targetY: y,
      priorX: x,
      priorY: y,
      homeX: x,
      homeY: y,
    }
    this.allGroups.push(group)
    this.bySquare.set(groupKey(mapIndex, x, y), group)
    this.updateAspects(group, -1, false)
    this.startWandering(x, y, mapIndex)
    return group
  }

  /**
   * F0180_GROUP_StartWandering: the group's first behaviour event, 1 tick
   * from now; a group that was attacking, approaching or fleeing wanders.
   */
  startWandering(x: number, y: number, mapIndex: number): void {
    const group = this.groupAt(x, y, mapIndex)
    if (!group) return
    if (group.behavior >= BEHAVIOR_USELESS) group.behavior = Behavior.Wander
    this.engine.schedule(1, EventType.UpdateBehaviorGroup, { mapIndex, x, y, ticks: 0 }, 255 - creatureInfo(group.type).movementTicks)
  }

  /**
   * F0183_GROUP_AddActiveGroup: a group arriving where the party is (or the
   * party arriving where it is) starts afresh: its home and prior square
   * are where it stands, it may move at once, every creature faces the
   * group's direction (creature 0's) and gets a new look.
   */
  activate(group: Group): void {
    group.priorX = group.homeX = group.x
    group.priorY = group.homeY = group.y
    group.lastMoveTime = (this.engine.gameTime - 127) & 255
    const direction = group.creatures[0].direction
    for (const creature of group.creatures) {
      creature.direction = direction
      creature.aspect = { attacking: false, flip: false, horizontalOffset: 0, verticalOffset: 0 }
    }
    this.updateAspects(group, -1, false)
  }

  /**
   * F0184_GROUP_RemoveActiveGroup: a group the party leaves behind (or that
   * leaves the party's map) keeps only one direction for all its creatures,
   * and stops attacking, approaching or fleeing.
   */
  deactivate(group: Group): void {
    const direction = group.creatures[0].direction
    for (const creature of group.creatures) creature.direction = direction
    if (group.behavior >= BEHAVIOR_USELESS) group.behavior = Behavior.Wander
  }

  // --- Moving between squares and maps (MoveCreatures, for F0267) -----------------

  /** Whether a group stands on a square of a map (for floor sensors). */
  groupOn = (mapIndex: number, x: number, y: number): boolean => this.bySquare.has(groupKey(mapIndex, x, y))

  isLevitating(group: Group): boolean {
    return hasAttribute(creatureInfo(group.type), CreatureAttribute.Levitation)
  }

  /** F0139_DUNGEON_IsCreatureAllowedOnMap. */
  isAllowedOnMap(group: Group, mapIndex: number): boolean {
    return this.dungeon.maps[mapIndex].creatureTypes.includes(group.type)
  }

  /**
   * F0191 with NotMoving FALSE: the fixed possessions of creatures that die
   * falling drop where the group lands (F0187), not on the pit above.
   */
  fallDamage(group: Group, landing: { mapIndex: number; x: number; y: number }): boolean {
    this.dropPossessionsAt = landing
    try {
      return this.damageAllCreatures(group, 20) === Outcome.KilledAll
    } finally {
      this.dropPossessionsAt = null
    }
  }

  /**
   * Port of F0262_MOVE_GetTeleporterRotatedGroupResult: every creature faces
   * the new direction (the teleporter's absolute one, or creature 0's turned
   * by the rotation). Cells turn with the group's turn (new direction minus
   * creature 0's old one), except that quarter-square creatures keep their
   * cells under an absolute rotation and turn them by the rotation otherwise.
   */
  rotate(group: Group, teleporter: Teleporter): void {
    if (group.centered) {
      const direction = teleporter.absoluteRotation ? teleporter.rotation : group.creatures[0].direction + teleporter.rotation
      for (const creature of group.creatures) creature.direction = normalizeDirection(direction)
      return
    }
    const quarterSquare = creatureSize(creatureInfo(group.type)) === CreatureSize.Quarter
    const oldDirection = group.creatures[0].direction
    const newDirection = normalizeDirection(teleporter.absoluteRotation ? teleporter.rotation : oldDirection + teleporter.rotation)
    let cellRotation: number = normalizeDirection(4 + newDirection - oldDirection)
    for (const creature of group.creatures) {
      creature.direction = newDirection
      if (quarterSquare) cellRotation = teleporter.absoluteRotation ? 0 : teleporter.rotation
      if (cellRotation) creature.cell = normalizeDirection(creature.cell + cellRotation)
    }
  }

  unlinkGroup(group: Group): void {
    this.bySquare.delete(groupKey(group.mapIndex, group.x, group.y))
  }

  linkGroup(group: Group, mapIndex: number, x: number, y: number): void {
    group.mapIndex = mapIndex
    group.x = x
    group.y = y
    this.bySquare.set(groupKey(mapIndex, x, y), group)
  }

  /**
   * F0188_GROUP_DropGroupPossessions + F0189_GROUP_Delete: the group leaves
   * the dungeon. If given where, its creatures' fixed possessions (a
   * Skeleton's falchion...) and the objects it carries drop there, with
   * their sound in `soundMode` (C02 after a fall, C01 when the party lands
   * on the group).
   */
  deleteGroup(group: Group, dropFixedPossessionsAt: { mapIndex: number; x: number; y: number } | null, soundMode: SoundMode = SoundMode.PlayOneTickLater): void {
    const { mapIndex: groupMap, x: groupX, y: groupY } = group
    this.allGroups.splice(this.allGroups.indexOf(group), 1)
    if (groupX >= 0) {
      this.deleteEvents(groupX, groupY, groupMap)
      this.unlinkGroup(group)
      // F0189 moves the group off its square through F0267: floor sensors notice it leave.
      if (!this.isLevitating(group)) this.mover.groupLeftSquare(groupMap, groupX, groupY)
    }
    if (dropFixedPossessionsAt) {
      const { mapIndex, x, y } = dropFixedPossessionsAt
      for (const creature of group.creatures) this.dropFixedPossessions(group.type, mapIndex, x, y, group.centered ? CENTERED_CELL : creature.cell, soundMode)
      this.dropGroupPossessions(group, mapIndex, x, y, soundMode)
    }
  }

  /**
   * F0188's second half: the objects the group carries drop on its square,
   * each in a random cell (through pits and teleporters there, F0267),
   * with a metallic thud if a weapon dropped, else a wooden one.
   */
  private dropGroupPossessions(group: Group, mapIndex: number, x: number, y: number, soundMode: SoundMode): void {
    if (this.dropPossessionsAt) ({ mapIndex, x, y } = this.dropPossessionsAt)
    const possessions = group.possessions
    if (!possessions.length) return
    group.possessions = []
    let weaponDropped = false
    for (const item of possessions) {
      if (item.thingType === ThingType.Weapon) weaponDropped = true
      this.mover.placeObject(item, mapIndex, x, y, random(4))
    }
    requestPlaySound(weaponDropped ? Sound.MetallicThud : Sound.WoodenThud, mapIndex, x, y, soundMode)
  }

  /**
   * F0003_MAIN_ProcessNewPartyMap_CPSE: F0194 deactivates the groups of the map
   * the party left (they keep their events and go on wandering slowly),
   * F0195 activates those of its new map and starts them wandering.
   */
  partyChangedMap(oldMapIndex: number): void {
    for (const group of this.allGroups) if (group.mapIndex === oldMapIndex && group.x >= 0) this.deactivate(group)
    for (const group of this.groups) {
      this.deleteEvents(group.x, group.y, group.mapIndex)
      this.activate(group)
      this.startWandering(group.x, group.y, group.mapIndex)
    }
  }

  /** F0366: the party walked into a group. It turns to attack (reaction C31, after 1 tick). */
  partyBumpedInto(x: number, y: number): void {
    this.processEvent(Reaction.PartyIsAdjacent, x, y, 0)
  }

  // --- Perception and movement ---------------------------------------------

  /** F0197_GROUP_IsViewPartyBlocked: walls, closed fake walls (imaginary too), and doors at least 3/4 closed that creatures can't see through. */
  private isViewBlocked = (x: number, y: number): boolean => {
    const type = getSquareType(this.map, x, y)
    if (type === Element.Door) {
      const door = getDoor(this.map, x, y)!
      return dmDoorState(door.closed) >= 3 && !door.seeThrough
    }
    return type === Element.Wall || isClosedFakeWall(this.map, x, y)
  }

  /** F0198_GROUP_IsSmellPartyBlocked: only walls and closed fake walls that aren't imaginary stop smell. */
  private isSmellBlocked = (x: number, y: number): boolean => getSquareType(this.map, x, y) === Element.Wall || isSolidFakeWall(this.map, x, y)

  /**
   * Port of F0200_GROUP_GetDistanceToVisibleParty: can the creature (or any
   * creature in the group, for index -1) see the party? It looks only in the
   * direction it faces (all around for side attackers), and not through
   * walls or closed doors. Its sight range is shorter in the dark (except
   * with night vision) and blurred: a creature may notice a party
   * up to 4 squares beyond it or miss it 3 squares inside it, and next to
   * the party it also counts its other senses, so it can miss an adjacent
   * party. Returns the distance, or 0.
   */
  private distanceToVisibleParty(group: Group, creatureIndex: number): number {
    const info = creatureInfo(group.type)
    const { party, ctx } = this
    const directions = hasAttribute(info, CreatureAttribute.SideAttack)
      ? null
      : creatureIndex < 0
        ? [...new Set(group.creatures.map((c) => c.direction))]
        : [group.creatures[creatureIndex].direction]
    if (directions && !directions.some((d) => isDestinationVisibleFromSource(d, group.x, group.y, party.x, party.y))) return 0
    let range = sightRange(info)
    // An invisible party can't be seen, but by creatures that see the invisible.
    if (party.invisibilityCount && !hasAttribute(info, CreatureAttribute.SeeInvisible)) range = -10
    else if (!hasAttribute(info, CreatureAttribute.NightVision)) range -= this.paletteIndex() >> 1
    if (ctx.distanceToParty > range) {
      if (ctx.distanceToParty === 1) {
        range += random(((info.ranges >> 4) & 0x000f) + 1) + random(smellRange(info) + 1)
        if (!random(8)) range += random(2) + 5
      }
      if (ctx.distanceToParty > range + random(8) - 3) return 0
    }
    return distanceBetweenUnblockedSquares(group.x, group.y, party.x, party.y, this.isViewBlocked)
  }

  /**
   * F0201_GROUP_GetSmelledPartyPrimaryDirectionOrdinal: a creature smells
   * a party within half its smell range unless walls are in the way; or,
   * on a square the party left a fresh enough scent on (stronger, with a
   * random 0-3, than 30 less twice its smell range), it heads for the
   * square the party went to next (F0228).
   */
  private smelledPartyDirectionOrdinal(group: Group): number {
    const range = smellRange(creatureInfo(group.type))
    const { ctx, party } = this
    if (!range) return 0
    if ((range + 1) >> 1 >= ctx.distanceToParty && distanceBetweenUnblockedSquares(group.x, group.y, party.x, party.y, this.isSmellBlocked)) {
      ctx.secondary = ctx.secondaryToParty
      return ctx.primaryToParty + 1
    }
    const ordinal = getScentOrdinal(party, group.mapIndex, group.x, group.y)
    if (ordinal && party.scentStrengths[ordinal - 1] + random(4) > 30 - (range << 1)) {
      // Scents[ordinal]: the next one (3.6 reads past the newest scent; here there is nothing to follow then).
      const next = party.scents[ordinal]
      if (!next) return 0
      const toward = directionsToward(group.x, group.y, next.x, next.y)
      ctx.secondary = toward.secondary
      return toward.primary + 1
    }
    return 0
  }

  /**
   * Port of F0202_GROUP_IsMovementPossible: walls and the map edge block,
   * and so do open pits, unless the creature levitates or (when allowed,
   * for fleeing creatures) the pit is imaginary, and closed fake walls,
   * unless allowed and imaginary; wary creatures avoid
   * teleporters to maps they can't live on; the party's square blocks (and
   * is noted), a door blocks unless open enough (lower than the creature,
   * for a portcullis) or the creature is non-material, and other groups block.
   */
  private isMovementPossible(group: Group, x: number, y: number, direction: number, allowImaginaryPitsAndFakeWalls = false): boolean {
    const info = creatureInfo(group.type)
    const { ctx, party } = this
    ctx.testedDirections[direction] = true
    ctx.blockedByParty = false
    if (info.movementTicks === IMMOBILE) return false
    const dest = relativeSquare(direction as Direction, 1, 0, x, y)
    const map = this.dungeon.maps[group.mapIndex]
    const type = getSquareType(map, dest.x, dest.y)
    if (type === Element.Wall || type === Element.Stairs) return false
    const attributes = getSquareAttributes(map, dest.x, dest.y)
    // A closed fake wall stops creatures, unless it is imaginary and they may cross imaginary pits and fake walls.
    if (type === Element.FakeWall && !(attributes & SquareMask.FakeWallOpen) && !(attributes & SquareMask.FakeWallImaginary && allowImaginaryPitsAndFakeWalls)) return false
    if (
      type === Element.Pit &&
      attributes & SquareMask.PitOpen &&
      !(attributes & SquareMask.PitImaginary && allowImaginaryPitsAndFakeWalls) &&
      !hasAttribute(info, CreatureAttribute.Levitation)
    ) {
      return false
    }
    // Lord Chaos can't step into a Fluxcage: the direction is noted (G0385, G0386).
    if (hasAttribute(info, CreatureAttribute.Archenemy) && this.projectiles.isFluxcageOnSquare(group.mapIndex, dest.x, dest.y)) {
      ctx.fluxCages[direction] = true
      ctx.fluxCageCount++
      return false
    }
    if (type === Element.Teleporter && attributes & SquareMask.TeleporterOpen && wariness(info) >= 10) {
      const teleporter = getTeleporter(map, dest.x, dest.y)!
      if (teleporter.scope & TeleporterScope.Creatures && !this.isAllowedOnMap(group, teleporter.targetMapIndex)) return false
    }
    if (group.mapIndex === party.mapIndex && dest.x === party.x && dest.y === party.y) {
      ctx.blockedByParty = true
      return false
    }
    if (type === Element.Door) {
      const door = getDoor(map, dest.x, dest.y)!
      const state = dmDoorState(door.closed)
      if (state > (door.mechanism === 'vertical' ? creatureHeight(info) : 1) && !hasAttribute(info, CreatureAttribute.NonMaterial)) return false
    }
    return !this.groupAt(dest.x, dest.y, group.mapIndex)
  }

  /** Port of F0204_GROUP_IsArchenemyDoubleMovementPossible: not toward a Fluxcage found next to him, and the square two away free. */
  private isArchenemyDoubleMovementPossible(group: Group, x: number, y: number, direction: number): boolean {
    if (this.ctx.fluxCages[direction]) return false
    const step = relativeSquare(direction as Direction, 1, 0, x, y)
    return this.isMovementPossible(group, step.x, step.y, direction, false)
  }

  /** Port of F0222_GROUP_IsLordChaosOnSquare (on the party's map). */
  lordChaosAt(x: number, y: number): Group | null {
    const group = this.groupAt(x, y)
    return group?.type === CreatureType.LordChaos ? group : null
  }

  /**
   * Port of F0224_GROUP_FluxCageAction: a Fluxcage on the square ahead
   * (not a wall or stairs). If it is beside Lord Chaos (checked north,
   * east, west, south of it in that order) and makes 3 around him, he
   * senses danger (C29).
   */
  fluxcageAction(x: number, y: number): void {
    const { party, projectiles } = this
    const mapIndex = party.mapIndex
    const type = getSquareType(this.dungeon.maps[mapIndex], x, y)
    if (type === Element.Wall || type === Element.Stairs) return
    projectiles.createFluxcage(mapIndex, x, y)
    const cage = (cx: number, cy: number) => (projectiles.isFluxcageOnSquare(mapIndex, cx, cy) ? 1 : 0)
    let count = 0
    if (this.lordChaosAt(x, y - 1)) {
      y--
      count = cage(x + 1, y) + cage(x, y - 1) + cage(x - 1, y)
    } else if (this.lordChaosAt(x - 1, y)) {
      x--
      count = cage(x, y + 1) + cage(x, y - 1) + cage(x - 1, y)
    } else if (this.lordChaosAt(x + 1, y)) {
      x++
      count = cage(x, y - 1) + cage(x, y + 1) + cage(x + 1, y)
    } else if (this.lordChaosAt(x, y + 1)) {
      y++
      count = cage(x - 1, y) + cage(x, y + 1) + cage(x + 1, y)
    }
    if (count === 2) this.processEvent(Reaction.DangerOnSquare, x, y, 0)
  }

  /** F0203_GROUP_GetFirstPossibleMovementDirectionOrdinal, among directions not yet tried. */
  private firstPossibleMovementDirectionOrdinal(group: Group): number {
    for (let dir = 0; dir < 4; dir++) {
      if (!this.ctx.testedDirections[dir] && this.isMovementPossible(group, group.x, group.y, dir)) return dir + 1
    }
    return 0
  }

  /**
   * Port of F0205_GROUP_SetDirection: a creature turning around turns a
   * quarter at a time; two half-square creatures turn together.
   */
  private setDirection(group: Group, direction: number, creatureIndex: number, twoHalfSquareCreatures: boolean): void {
    const creature = group.creatures[creatureIndex]
    if (((creature.direction - direction) & 3) === 2) direction = next((random(65536) & 2) + direction)
    creature.direction = direction as Direction
    if (twoHalfSquareCreatures) {
      const other = group.creatures[creatureIndex ^ 1]
      if (other) other.direction = direction as Direction
    }
  }

  /** Port of F0206_GROUP_SetDirectionGroup: creature 0 and, at random, the others. */
  private setDirectionGroup(group: Group, direction: number): void {
    const size = creatureSize(creatureInfo(group.type))
    let index = group.creatures.length - 1
    const twoHalf = index > 0 && size === CreatureSize.Half
    if (twoHalf) index--
    do {
      if (!index || random(2)) this.setDirection(group, direction, index, twoHalf)
    } while (index--)
  }

  /** Port of F0176_GROUP_GetCreatureOrdinalInCell: creature index + 1 in that cell, or 0. */
  creatureOrdinalInCell(group: Group, cell: number): number {
    if (group.centered) return 1
    if (creatureSize(creatureInfo(group.type)) === CreatureSize.Half) {
      if ((group.creatures[0].direction & 1) === (cell & 1)) cell = previous(cell)
      for (let i = group.creatures.length - 1; i >= 0; i--) {
        const c = group.creatures[i].cell
        if (c === cell || c === next(cell)) return i + 1
      }
      return 0
    }
    for (let i = group.creatures.length - 1; i >= 0; i--) if (group.creatures[i].cell === cell) return i + 1
    return 0
  }

  /**
   * Port of F0179_GROUP_GetCreatureAspectUpdateTime: re-roll the look of one
   * creature (or all, index -1): jitter, mirroring, attack pose. Returns
   * when the next aspect update is due.
   */
  private updateAspects(group: Group, creatureIndex: number, isAttacking: boolean): number {
    const info = creatureInfo(group.type)
    const indices = creatureIndex < 0 ? group.creatures.map((_, i) => i) : [creatureIndex]
    for (const i of indices) {
      const aspect = group.creatures[i].aspect
      const roll = (maximum: number) => {
        if (!maximum) return 0
        let offset = random(maximum)
        if (random(2)) offset = -offset & 7
        return offset
      }
      aspect.horizontalOffset = roll(maximumHorizontalOffset(info))
      aspect.verticalOffset = roll(maximumVerticalOffset(info))
      if (isAttacking) {
        if (info.graphicInfo & CreatureGraphic.FlipAttack) {
          if (aspect.attacking && group.type === CreatureType.AnimatedArmour) {
            if (random(2)) {
              aspect.flip = !aspect.flip
              requestPlaySound(Sound.CombatAttack, group.mapIndex, group.x, group.y, SoundMode.PlayIfPrioritized)
            }
          } else if (!aspect.attacking || !(info.graphicInfo & CreatureGraphic.FlipDuringAttack)) {
            aspect.flip = random(2) === 1
          }
        } else {
          aspect.flip = false
        }
        aspect.attacking = true
      } else {
        if (!(info.graphicInfo & CreatureGraphic.FlipNonAttack)) aspect.flip = false
        // A Couatl's mirroring toggles at random rather than being re-rolled.
        else if (group.type === CreatureType.Couatl) {
          if (random(2)) {
            aspect.flip = !aspect.flip
            requestPlaySound(creatureMovementSound(CreatureType.Couatl), group.mapIndex, group.x, group.y, SoundMode.PlayIfPrioritized)
          }
        } else aspect.flip = random(2) === 1
        aspect.attacking = false
      }
    }
    return this.engine.gameTime + (isAttacking ? nextAttackAspectUpdateTicks(info) : nextNonAttackAspectUpdateTicks(info)) + random(2)
  }

  /**
   * Port of F0208_GROUP_AddEvent: a group has a single pending behaviour
   * event; if its next aspect update comes first, the event becomes the
   * matching aspect event (type - 5) and carries the remaining delay.
   */
  private addEvent(event: NextEvent, aspectTime: number): void {
    let { time, type } = event
    let ticks: number
    if (aspectTime < time) {
      type = (type - 5) as GroupEventType
      ticks = time - aspectTime
      time = aspectTime
    } else {
      ticks = aspectTime - time
    }
    this.engine.timeline.add({ tickToExecute: time, eventType: type, priority: event.priority, payload: { mapIndex: event.mapIndex, x: event.x, y: event.y, ticks } })
  }

  /** F0181_GROUP_DeleteEvents for a square (of the party's map unless another is given). */
  deleteEvents(x: number, y: number, mapIndex = this.party.mapIndex): void {
    this.engine.timeline.deleteWhere((e) => isGroupEventType(e.eventType) && isGroupEventAt(e.payload, mapIndex, x, y))
  }

  /** F0182_GROUP_StopAttacking. */
  stopAttacking(group: Group, x: number, y: number, mapIndex = this.party.mapIndex): void {
    for (const creature of group.creatures) creature.aspect.attacking = false
    this.deleteEvents(x, y, mapIndex)
  }

  // --- Combat ----------------------------------------------------------------

  /**
   * Port of F0229_GROUP_SetOrderedCellsToAttack: the order in which an
   * attacker at (ax, ay), standing on `cellSource`, tries the cells of the
   * target square: nearest first, its own side first.
   */
  private orderedCellsToAttack(tx: number, ty: number, ax: number, ay: number, cellSource: number): readonly number[] {
    let index = directionsToward(tx, ty, ax, ay).primary << 1
    if (!(index & 2)) cellSource++
    index += (cellSource >> 1) & 1
    return ORDERED_CELLS_TO_ATTACK[index]
  }

  /** Port of F0286_CHAMPION_GetTargetChampionIndex: the champion a creature (or wall) at (x, y) in `cell` hits. */
  targetChampionIndex(x: number, y: number, cell: number): number {
    const { party } = this
    if (!party.champions.length || distance(x, y, party.x, party.y) > 1) return -1
    for (const targetCell of this.orderedCellsToAttack(party.x, party.y, x, y, cell)) {
      // F0285_CHAMPION_GetIndexInCell.
      const index = party.champions.findIndex((c) => c.cell === targetCell && c.currentHealth)
      if (index >= 0) return index
    }
    return -1
  }

  /**
   * Port of F0230_GROUP_GetChampionDamage. The champion dodges on a good
   * dexterity roll (3/4 of the time at best) or by luck; otherwise the
   * creature's attack, randomised and reduced by the champion's parry
   * skill, lands with its attack type and may wound the part of the body
   * the creature favours. Being attacked teaches parrying and wakes the
   * party. A poisonous creature's blow that hurts may also poison (F0322).
   */
  private championDamage(group: Group, championIndex: number): number {
    const champion = this.party.champions[championIndex]
    if (!champion?.currentHealth) return 0
    // F0230 then tests G0300_B_PartyIsResting to always hit, but the party is awake by then.
    wakeUp()
    const doubledMapDifficulty = this.map.difficulty << 1
    const info = creatureInfo(group.type)
    addSkillExperience(this.experience, championIndex, SKILL_PARRY, creatureExperience(info.properties))
    // Darkness makes the party harder to hit (unless the creature has night vision); a dexterity of 255 always hits.
    // An invisible party is hard to hit; so is one in the dark, for creatures without night vision.
    const darkness =
      this.party.invisibilityCount && !hasAttribute(info, CreatureAttribute.SeeInvisible) ? 16 : hasAttribute(info, CreatureAttribute.NightVision) ? 0 : this.paletteIndex() << 1
    const hits = info.dexterity === ALWAYS_HITS || ((getDexterity(champion) < random(32) + info.dexterity + doubledMapDifficulty + darkness - 16 || !random(4)) && !isLucky(champion, 60))
    if (!hits) return 0
    let woundTest = random(65536)
    let allowedWound: number
    if (woundTest & 0x0070) {
      woundTest &= 0x000f
      let probabilities = info.woundProbabilities
      let index = 0
      while (woundTest > (probabilities & 0x000f)) {
        probabilities >>= 4
        index++
      }
      allowedWound = WOUND_MASKS[index] ?? 0
    } else {
      allowedWound = woundTest & 0x0001
    }
    let attack = random(16) + info.attack + doubledMapDifficulty - (getSkillLevel(champion, 7 /* C07_SKILL_PARRY */) << 1)
    if (attack <= 1) {
      if (random(2)) return 0
      attack = random(4) + 2
    }
    attack >>= 1
    attack += random(attack) + random(4)
    attack += random(attack)
    attack >>= 2
    attack += random(4) + 1
    if (random(2)) attack -= random((attack >> 1) + 1) - 1
    // F0321 spares the candidate on trial.
    const damage = isCandidate(this.party, championIndex) ? 0 : addPendingDamage(champion, attack, allowedWound, info.attackType)
    if (!damage) return 0
    // C02: after the creature's attack sound.
    requestPlaySound(Sound.Champion0Damaged + championIndex, this.party.mapIndex, this.party.x, this.party.y, SoundMode.PlayOneTickLater)
    // Half the blows of a poisonous creature poison, less for a champion with high vitality.
    if (info.poisonAttack && random(2)) poisonChampion(this.engine, this.party, championIndex, statisticAdjustedAttack(champion, Statistic.Vitality, info.poisonAttack))
    return damage
  }

  /**
   * Port of F0207_GROUP_IsCreatureAttacking. Spellcasting creatures (attack
   * range > 1) cast at the party from afar, and half the time from next to
   * it (castSpell); the others hit the champion in front of them (or a
   * random one, for creatures that attack any champion). The Giggler
   * steals instead (F0193).
   */
  private isCreatureAttacking(group: Group, creatureIndex: number): boolean {
    const info = creatureInfo(group.type)
    const { party, ctx } = this
    party.lastCreatureAttackTime = this.engine.gameTime
    const primary = ctx.primaryToParty
    let targetCell = group.centered ? random(2) : ((group.creatures[creatureIndex].cell + 5 - primary) & 2) >> 1
    targetCell = (targetCell + primary) & 3
    if (attackRange(info) > 1 && (ctx.distanceToParty > 1 || random(2))) {
      this.castSpell(group, targetCell)
      return true
    }
    let championIndex: number
    if (hasAttribute(info, CreatureAttribute.AttackAnyChampion)) {
      championIndex = random(4)
      let tries = 0
      while (tries < 4 && !party.champions[championIndex]?.currentHealth) {
        tries++
        championIndex = next(championIndex)
      }
      if (tries === 4) return false
    } else {
      championIndex = this.targetChampionIndex(group.x, group.y, targetCell)
      if (championIndex < 0) return false
    }
    if (group.type === CreatureType.Giggler) {
      this.stealFromChampion(group, championIndex)
    } else {
      const damage = this.championDamage(group, championIndex) + 1
      const champion = party.champions[championIndex]
      if (damage > champion.maximumDamageReceived) {
        champion.maximumDamageReceived = damage
        champion.directionMaximumDamageReceived = opposite(primary)
      }
    }
    requestPlaySound(creatureAttackSound(group.type), group.mapIndex, group.x, group.y, SoundMode.PlayIfPrioritized)
    return true
  }

  /**
   * F0207's spellcasting: the creature launches its spell from its square
   * toward the party (F0212), from the target cell on the party's side, as
   * strong as a quarter of its attack plus random bonuses (20 to 255),
   * aimed with its dexterity. Most cast fireballs; Swamp Slimes spit
   * slime; Wizard Eyes cast lightning, now and then Open Door; Vexirks and
   * Lord Chaos half the time cast another spell; a Materializer half the
   * time a poison cloud. Creatures without an attack sound make the spell
   * sound, except slime.
   */
  private castSpell(group: Group, targetCell: number): void {
    const info = creatureInfo(group.type)
    let type: ExplosionType = ExplosionType.Fireball
    switch (group.type) {
      case CreatureType.Vexirk:
      case CreatureType.LordChaos:
        if (!random(2)) type = ([ExplosionType.HarmNonMaterial, ExplosionType.LightningBolt, ExplosionType.PoisonCloud, ExplosionType.OpenDoor] as const)[random(4)]
        break
      case CreatureType.SwampSlime:
        type = ExplosionType.Slime
        break
      case CreatureType.WizardEye:
        type = random(8) ? ExplosionType.LightningBolt : ExplosionType.OpenDoor
        break
      case CreatureType.Materializer:
        if (random(2)) type = ExplosionType.PoisonCloud
        break
    }
    let kineticEnergy = (info.attack >> 2) + 1
    kineticEnergy += random(kineticEnergy)
    kineticEnergy += random(kineticEnergy)
    const direction = this.ctx.primaryToParty
    this.projectiles.create(type, group.mapIndex, group.x, group.y, targetCell, direction, Math.min(Math.max(kineticEnergy, 20), 255), info.dexterity, SPELL_STEP_ENERGY)
    const sound = creatureAttackSound(group.type)
    requestPlaySound(sound !== Sound.None || type === ExplosionType.Slime ? sound : Sound.Spell, group.mapIndex, group.x, group.y, SoundMode.PlayIfPrioritized)
  }

  /**
   * Port of F0193_GROUP_StealFromChampion: the Giggler tries, while 100 -
   * the champion's dexterity (less 20 a try) stays above 0 and the champion
   * isn't lucky, to take what is in the action hand (1 time in 8) or the
   * ready hand; what it takes joins what it carries. Then, 1 time in 8, or
   * half the time when it took something, it runs away for 20-83 ticks.
   * (3.6's BUG0_12, cloned objects from chests, can't happen here.)
   */
  private stealFromChampion(group: Group, championIndex: number): void {
    const { party } = this
    const champion = party.champions[championIndex]
    let stolen = false
    let percentage = 100 - getDexterity(champion)
    let counter = random(8)
    while (percentage > 0 && !isLucky(champion, percentage)) {
      const slot = STEAL_FROM_SLOTS[counter]
      const item = champion.slots[slot]
      if (item) {
        stolen = true
        // F0300_CHAMPION_GetObjectRemovedFromSlot.
        party.magicalLightAmount += equip(champion, slot, null, itemWeight)
        group.possessions.push(item)
      }
      counter = (counter + 1) & 7
      percentage -= 20
    }
    if (!random(8) || (stolen && random(2))) {
      group.delayFleeingFromTarget = random(64) + 20
      group.behavior = Behavior.Flee
    }
  }

  /**
   * Port of F0190_GROUP_GetDamageCreatureOutcome. A killed creature leaves
   * smoke; the rest of its group shuffle down, and may be frightened into
   * fleeing. Creatures with a defense of 255 can't be hurt.
   */
  damageCreature(group: Group, creatureIndex: number, damage: number): Outcome {
    const info = creatureInfo(group.type)
    if (info.defense === IMMUNE_TO_DAMAGE) return Outcome.KilledNone
    const creature = group.creatures[creatureIndex]
    if (creature.health > damage) {
      if (damage > 0) creature.health -= damage
      return Outcome.KilledNone
    }
    const { x, y } = group
    const cell = group.centered ? CENTERED_CELL : creature.cell
    let outcome: Outcome
    const active = group.mapIndex === this.party.mapIndex
    if (group.creatures.length === 1) {
      // F0189_GROUP_Delete.
      this.deleteGroup(group, null)
      outcome = Outcome.KilledAll
    } else {
      if (active && group.behavior === Behavior.Attack) {
        // The dead creature's events go; those of the creatures after it shift down one index.
        const shifted = this.engine.timeline.pending().filter((e) => {
          if (!isGroupEventType(e.eventType) || e.eventType <= EventType.UpdateAspectGroup || e.eventType === EventType.UpdateBehaviorGroup) return false
          return isGroupEventAt(e.payload, group.mapIndex, x, y)
        })
        for (const event of shifted) {
          const index = event.eventType - (event.eventType < EventType.UpdateBehaviorGroup ? EventType.UpdateAspectCreature0 : EventType.UpdateBehaviorCreature0)
          // The events of the creatures before the dead one stay as they are.
          if (index < creatureIndex) continue
          this.engine.timeline.delete(event)
          if (index > creatureIndex) {
            this.engine.timeline.add({ ...event, eventType: (event.eventType - 1) as GroupEventType, payload: event.payload as GroupEventPayload })
          }
        }
        const resistance = fearResistance(info)
        if (resistance !== 15 && resistance + group.creatures.length - 2 < random(16)) {
          group.delayFleeingFromTarget = random(100 - ((resistance + group.creatures.length - 2) << 2)) + 20
          group.behavior = Behavior.Flee
        }
      }
      group.creatures.splice(creatureIndex, 1)
      outcome = Outcome.KilledSome
    }
    this.dropFixedPossessions(group.type, group.mapIndex, x, y, cell)
    // F0188: the last one's death drops what the group carries.
    if (outcome === Outcome.KilledAll) this.dropGroupPossessions(group, group.mapIndex, x, y, SoundMode.PlayOneTickLater)
    const size = creatureSize(info)
    // BUG0_66: the smoke of a creature killed falling stays on the square it fell from.
    if (x >= 0) this.projectiles.createExplosion(ExplosionType.Smoke, size === CreatureSize.Quarter ? 110 : size === CreatureSize.Half ? 190 : 255, group.mapIndex, x, y, cell)
    return outcome
  }

  /**
   * Port of F0186_GROUP_DropCreatureFixedPossessions: what some creatures
   * leave when they die (a Skeleton's falchion and shield, a Trolin's club,
   * a Screamer's slices...). Items marked 0x8000 drop only half the time.
   * They land in the creature's cell, or a random one (always, for a
   * centred creature, and 1 time in 4 otherwise), and may fall into a pit there.
   */
  private dropFixedPossessions(type: CreatureType, mapIndex: number, x: number, y: number, cell: number, soundMode: SoundMode = SoundMode.PlayOneTickLater): void {
    if (this.dropPossessionsAt) ({ mapIndex, x, y } = this.dropPossessionsAt)
    const possessions = CREATURE_FIXED_POSSESSIONS[type]
    if (!possessions) return
    let weaponDropped = false
    for (const possession of possessions) {
      if (possession & 0x8000 && random(2)) continue
      const item = itemFromObjectInfoIndex(possession & 0x7fff)
      if (item.thingType === ThingType.Weapon) weaponDropped = true
      // An Animated Armour's armour and sword are cursed (the flag is set whatever the object type).
      if (type === CreatureType.AnimatedArmour) item.cursed = true
      if (!this.objects.getUnusedThing(item.thingType, this.dungeon, this.party)) continue
      const dropCell = cell === CENTERED_CELL || !random(4) ? random(4) : cell
      this.mover.placeObject(item, mapIndex, x, y, dropCell)
    }
    // C02 (after the blow's own sound) but when the party lands on the group (C01).
    requestPlaySound(weaponDropped ? Sound.MetallicThud : Sound.WoodenThud, mapIndex, x, y, soundMode)
  }

  /** ProjectileTargets: a thrown object that stopped falls to the floor (F0215), or through a pit or teleporter. */
  objectLanded(item: Item, mapIndex: number, x: number, y: number, cell: number): void {
    this.mover.placeObject(item, mapIndex, x, y, cell, true)
  }

  /**
   * ProjectileTargets, the creature part of F0213_EXPLOSION_Create: a
   * Fireball or Lightning Bolt explosion also burns every creature on the
   * square it hit, less for fire-resistant ones (immune at 15), a quarter
   * for non-material ones.
   */
  explosionDamage(mapIndex: number, x: number, y: number, attack: number): void {
    const group = this.groupAt(x, y, mapIndex)
    if (!group) return
    const info = creatureInfo(group.type)
    const resistance = fireResistance(info.resistances)
    if (resistance === 15) return
    if (hasAttribute(info, CreatureAttribute.NonMaterial)) attack >>= 2
    if ((attack -= random((resistance << 1) + 1)) > 0) this.damageAllCreatures(group, attack)
  }

  /**
   * Port of F0401_MENUS_IsGroupFrightenedByAction: War Cry (3), Calm (7),
   * Brandish and Blow Horn (6) and Confuse (12), plus the champion's
   * influence skill level, against the group ahead's fear resistance: a
   * group that isn't immune and resists less than a random part of it stops
   * attacking and flees for (16 - resistance) x 4 / its movement ticks.
   * The champion learns influence, half as much when it fails.
   */
  frightenGroup(championIndex: number, action: number, x: number, y: number): boolean {
    const group = this.groupAt(x, y)
    if (!group) return false
    const [fright, experience] = FRIGHT_BY_ACTION[action] ?? [0, 0]
    const champion = this.party.champions[championIndex]
    const frightAmount = fright + getSkillLevel(champion, SKILL_INFLUENCE)
    const info = creatureInfo(group.type)
    const resistance = fearResistance(info)
    let frightened = false
    let gained = experience
    if (resistance > random(frightAmount) || resistance === IMMUNE_TO_FEAR) {
      gained >>= 1
    } else {
      if (group.behavior === Behavior.Attack) {
        this.stopAttacking(group, x, y)
        this.startWandering(x, y, group.mapIndex)
      }
      group.behavior = Behavior.Flee
      group.delayFleeingFromTarget = Math.trunc(((16 - resistance) << 2) / info.movementTicks)
      frightened = true
    }
    addSkillExperience(this.experience, championIndex, SKILL_INFLUENCE, gained)
    return frightened
  }

  /**
   * ProjectileTargets, F0220's Harm Non-Material case: non-material
   * creatures on the square take the attack, give or take an eighth
   * (F0191). A Materializer on the party's map can only be hurt while it
   * attacks, and then takes a bit more.
   */
  harmNonMaterial(mapIndex: number, x: number, y: number, attack: number): void {
    const group = this.groupAt(x, y, mapIndex)
    if (!group || !hasAttribute(creatureInfo(group.type), CreatureAttribute.NonMaterial)) return
    if (group.type === CreatureType.Materializer && mapIndex === this.party.mapIndex) {
      let additional = attack >> 3
      attack -= additional
      additional = (additional << 1) + 1
      for (let index = group.creatures.length - 1; index >= 0; index--) {
        if (group.creatures[index]?.aspect.attacking) this.damageCreature(group, index, attack + random(additional) + random(4))
      }
    } else {
      this.damageAllCreatures(group, attack)
    }
  }

  /**
   * ProjectileTargets, F0220's creature part for a poison cloud: the
   * creatures on its square take the poison (F0192, F0191); if some
   * survive a strong enough dose, they flee the danger (C29).
   */
  poisonCloudDamage(mapIndex: number, x: number, y: number, attack: number): void {
    const group = this.groupAt(x, y, mapIndex)
    if (!group) return
    if ((attack = resistanceAdjustedPoisonAttack(group.type, attack)) && this.damageAllCreatures(group, attack) !== Outcome.KilledAll && attack > 2) {
      this.processEvent(Reaction.DangerOnSquare, x, y, 0, mapIndex)
    }
  }

  /**
   * F0241's creature part: a closing door hits every creature of the group
   * for 5; survivors react to the danger on their square (C29).
   */
  doorHit(group: Group): void {
    if (this.damageAllCreatures(group, DOOR_ATTACK) !== Outcome.KilledAll) this.processEvent(Reaction.DangerOnSquare, group.x, group.y, 0, group.mapIndex)
  }

  /** Port of F0191_GROUP_GetDamageAllCreaturesOutcome: each creature takes the attack, give or take an eighth. */
  private damageAllCreatures(group: Group, attack: number): Outcome {
    let killedSome = false
    let killedAll = true
    const spread = ((attack >> 3) + 1) << 1
    attack -= spread >> 1
    for (let index = group.creatures.length - 1; index >= 0; index--) {
      const outcome = this.damageCreature(group, index, attack + random(spread))
      killedAll = outcome !== Outcome.KilledNone && killedAll
      killedSome = killedSome || outcome !== Outcome.KilledNone
    }
    return killedAll ? Outcome.KilledAll : killedSome ? Outcome.KilledSome : Outcome.KilledNone
  }

  /**
   * ProjectileTargets: F0217's creature case. A projectile hits the creature
   * in its cell (passing through non-material ones unless it is Harm
   * Non-Material); damage is the impact attack scaled down by defense,
   * plus any poison (F0192). A group that survives reacts (C30). Some
   * creatures keep the daggers, arrows, Slayers, poison darts and throwing
   * stars thrown at them if nobody died of it: the weapon joins the group's
   * possessions.
   */
  hitCreature(projectile: Projectile, x: number, y: number, cell: number, impact: ImpactAttack): CreatureHit | null {
    const group = this.groupAt(x, y, projectile.mapIndex)
    if (!group) return null
    const ordinal = this.creatureOrdinalInCell(group, cell)
    if (!ordinal) return null
    const info = creatureInfo(group.type)
    if (hasAttribute(info, CreatureAttribute.NonMaterial) && projectile.type !== ExplosionType.HarmNonMaterial) return null
    const attack = Math.trunc((impact.attack << 6) / info.defense)
    if (!attack) return 'killedNone'
    const outcome = this.damageCreature(group, ordinal - 1, attack + resistanceAdjustedPoisonAttack(group.type, impact.poisonAttack))
    if (outcome !== Outcome.KilledAll && group.mapIndex === this.party.mapIndex) this.processEvent(Reaction.HitByProjectile, x, y, 0)
    const item = projectile.item
    if (outcome === Outcome.KilledNone && item?.thingType === ThingType.Weapon && hasAttribute(info, CreatureAttribute.KeepThrownSharpWeapons) && KEPT_THROWN_WEAPONS.includes(item.type)) {
      group.possessions.push(item)
      return 'kept'
    }
    return outcome === Outcome.KilledAll ? 'killedAll' : outcome === Outcome.KilledSome ? 'killedSome' : 'killedNone'
  }

  /**
   * F0402_MENUS_IsMeleeActionPerformed + F0177 + F0231_GROUP_GetMeleeActionDamage:
   * a champion attacks the square in front of them with an empty hand.
   * Returns the damage dealt, 'cantReach' for a back-row champion with
   * another champion in front, or null when there is nothing to hit.
   */
  meleeAttack(championIndex: number, hitProbability: number, damageFactor: number, skillIndex: number): number | 'cantReach' | null {
    const { party } = this
    const champion = party.champions[championIndex]
    const target = relativeSquare(champion.direction, 1, 0, party.x, party.y)
    const group = this.groupAt(target.x, target.y)
    if (!group) return null
    let ordinal = 0
    for (const cell of this.orderedCellsToAttack(group.x, group.y, party.x, party.y, champion.cell)) {
      if ((ordinal = this.creatureOrdinalInCell(group, cell))) break
    }
    if (!ordinal) return null
    const viewCell = (champion.cell + 4 - champion.direction) & 3
    if (viewCell >= 2) {
      // A back-row champion can't reach past a champion in front.
      const front = normalizeDirection(champion.cell + (viewCell === 2 ? 3 : 1))
      if (party.champions.some((c) => c.cell === front && c.currentHealth)) return 'cantReach'
    }
    return this.meleeActionDamage(championIndex, group, ordinal - 1, hitProbability, damageFactor, skillIndex)
  }

  /**
   * Port of F0231_GROUP_GetMeleeActionDamage. The champion hits on a good
   * dexterity roll, 1 time in 4 anyway, or by luck (better for accurate
   * actions); non-material creatures can't be hit. Damage is the strength
   * of the blow (F0312: champion and weapon) times the action's damage
   * factor, less the creature's defense (reduced by a Diamond Edge or
   * Hardcleave), randomised; skilled champions sometimes land a critical
   * blow. Hits teach the action's skill; a creature that survives fights back.
   */
  private meleeActionDamage(championIndex: number, group: Group, creatureIndex: number, hitProbability: number, damageFactor: number, skillIndex: number): number {
    const champion = this.party.champions[championIndex]
    const info = creatureInfo(group.type)
    const doubledMapDifficulty = this.map.difficulty << 1
    let damage = 0
    let outcome: Outcome = Outcome.KilledNone
    // Creatures are harder to hit in the dark, and can't be hit at all with a dexterity of 255.
    const hits =
      info.dexterity !== ALWAYS_HITS &&
      !hasAttribute(info, CreatureAttribute.NonMaterial) &&
      (getDexterity(champion) > random(32) + info.dexterity + doubledMapDifficulty + (this.paletteIndex() << 1) - 16 || !random(4) || isLucky(champion, 75 - hitProbability))
    let missed = !hits
    if (hits) {
      let raw = 0
      let small = false
      const strength = getStrength(champion, 1 /* C01_SLOT_ACTION_HAND */)
      if (!strength) {
        small = true
      } else {
        damage = strength + random((strength >> 1) + 1)
        damage = (damage * damageFactor) >> 5
        const icon = champion.slots[Slot.ActionHand] ? iconIndex(champion.slots[Slot.ActionHand]!) : -1
        let defense = random(32) + info.defense + doubledMapDifficulty
        if (icon === ICON_DIAMOND_EDGE) defense -= defense >> 2
        else if (icon === ICON_HARDCLEAVE) defense -= defense >> 3
        raw = damage = random(32) + damage - defense
        if (damage <= 1) small = true
      }
      if (small) {
        // A weak blow still has a chance to do some damage.
        damage = random(4)
        if (!damage) missed = true
        else {
          damage++
          if ((raw += random(16)) > 0 || random(2)) {
            damage += random(4)
            if (!random(4)) damage += Math.max(0, raw + random(16))
          }
        }
      }
      if (!missed) {
        damage >>= 1
        damage += random(damage) + random(4)
        damage += random(damage)
        damage >>= 2
        damage += random(4) + 1
        const vorpal = champion.slots[Slot.ActionHand] && iconIndex(champion.slots[Slot.ActionHand]!) === ICON_VORPAL_BLADE
        if (vorpal && !(damage >>= 1)) missed = true
      }
      if (!missed) {
        if (random(64) < getSkillLevel(champion, skillIndex)) damage += damage + 10
        outcome = this.damageCreature(group, creatureIndex, damage)
        addSkillExperience(this.experience, championIndex, skillIndex, ((damage * creatureExperience(info.properties)) >> 4) + 3)
        decrementStamina(champion, random(4) + 4)
      }
    }
    if (missed) {
      damage = 0
      decrementStamina(champion, random(2) + 2)
    }
    if (outcome !== Outcome.KilledAll) this.processEvent(Reaction.PartyIsAdjacent, group.x, group.y, 0)
    return damage
  }

  // --- AI ----------------------------------------------------------------------

  /**
   * Port of F0209_GROUP_ProcessEvents29to41: a group's turn. The control flow
   * follows the original's labels (T209_044_SetBehavior6_Attack, ...).
   *
   *   - Wander: if the party is visible, approach it (or attack, if in range
   *     on the same row or column); if smelt, step toward it; otherwise,
   *     half the time, step in a random direction (rarely back where it
   *     came from) and look around.
   *   - Approach: run toward a visible party at double speed, or walk to
   *     where it was last seen; once there with no party, wander again.
   *   - Attack: each creature attacks when it faces the party and is in
   *     range, sidesteps to a cell that can reach, or turns toward the
   *     party; if the party moves out of reach, the group approaches again.
   *   - Flee: move away from the party until no longer afraid.
   *
   * Movement only happens once half the creature's movement ticks have
   * passed since its last move; until then it faces where it wants to go.
   */
  private processEvent(eventType: number, x: number, y: number, ticks: number, mapIndex = this.party.mapIndex): void {
    const { party, engine } = this
    // Away from the party only the group-wide and creature 0 updates matter.
    const offMap = mapIndex !== party.mapIndex
    if (
      offMap &&
      eventType !== EventType.UpdateBehaviorGroup &&
      eventType !== EventType.UpdateAspectGroup &&
      eventType !== EventType.UpdateBehaviorCreature0 &&
      eventType !== EventType.UpdateAspectCreature0
    ) {
      return
    }
    const group = this.groupAt(x, y, mapIndex)
    if (!group) return
    const info = creatureInfo(group.type)
    const gameTime = engine.gameTime
    const nextEvent: NextEvent = { time: gameTime, type: EventType.UpdateBehaviorGroup, priority: 255 - info.movementTicks, mapIndex, x, y }

    if (offMap) {
      // A group away from the party steps in a random direction now and then,
      // slower the further its level is from the party's.
      const direction = random(4)
      if (this.isMovementPossible(group, x, y, direction)) {
        const dest = relativeSquare(direction as Direction, 1, 0, x, y)
        if (this.mover.moveGroup(group, { x, y }, dest.x, dest.y)) return
        nextEvent.x = group.x
        nextEvent.y = group.y
      }
      const delay = Math.max(Math.abs(mapIndex - party.mapIndex) << 4, info.movementTicks << 1)
      // BUG0_68: EVENT.C.Ticks is left unset; 0 here.
      engine.timeline.add({ tickToExecute: gameTime + delay, eventType: EventType.UpdateBehaviorGroup, priority: nextEvent.priority, payload: { mapIndex, x: nextEvent.x, y: nextEvent.y, ticks: 0 } })
      return
    }

    let ticksSinceLastMove = ((gameTime & 255) - group.lastMoveTime + 256) & 255
    let movementTicks = info.movementTicks === IMMOBILE ? 100 : info.movementTicks

    // Lord Chaos does nothing once fused.
    const archenemy = hasAttribute(info, CreatureAttribute.Archenemy)
    if (archenemy && party.gameWon) return
    // CHANGE3_04: while life is frozen, creatures but Lord Chaos ignore reactions and try their events again 4 ticks later.
    if (party.freezeLifeTicks && !hasAttribute(info, CreatureAttribute.Archenemy)) {
      if (eventType < 0) return
      engine.timeline.add({ tickToExecute: gameTime + FREEZE_LIFE_RETRY_TICKS, eventType: eventType as GroupEventType, priority: nextEvent.priority, payload: { mapIndex, x, y, ticks } })
      return
    }

    if (eventType < 0) {
      // Create the reaction event: 1 tick, or slower for creatures that just moved.
      let delay = ((movementTicks + 2) >> 2) - ticksSinceLastMove
      if (eventType === Reaction.PartyIsAdjacent || delay < 1) delay = 1
      engine.timeline.add({ tickToExecute: gameTime + delay, eventType: (eventType + 32) as GroupEventType, priority: nextEvent.priority, payload: { mapIndex, x, y, ticks: 0 } })
      return
    }

    const behavior = group.behavior
    const count = group.creatures.length - 1
    const size = creatureSize(info)
    const dxParty = Math.abs(x - party.x)
    const dyParty = Math.abs(y - party.y)
    const toParty = directionsToward(x, y, party.x, party.y)
    const ctx: AiContext = (this.ctx = {
      distanceToParty: distance(x, y, party.x, party.y),
      primaryToParty: toParty.primary,
      secondaryToParty: toParty.secondary,
      secondary: toParty.secondary,
      testedDirections: [false, false, false, false],
      blockedByParty: false,
      fluxCages: [false, false, false, false],
      fluxCageCount: 0,
    })
    /** Creatures with 255 attack ticks never attack (the Grey Lord). */
    const canAttack = info.attackTicks !== NEVER_ATTACKS
    const inAttackRange = (d: number) => d <= attackRange(info) && canAttack && (!dxParty || !dyParty)
    const setTargetToParty = () => {
      group.targetX = party.x
      group.targetY = party.y
    }

    let nextAspectTime = 0
    let notUpdateBehavior = true
    let distanceToVisibleParty = 0
    let newDirectionFound = false
    let approachAfterReaction = false
    let allowImaginary = false
    let direction = 0
    let primary: number = ctx.primaryToParty
    let destX = x
    let destY = y
    let targetX = group.targetX
    let targetY = group.targetY

    type Label =
      | 'dispatch'
      | 'setAttack'
      | 'setApproach'
      | 'moveRandom'
      | 'moveGroup'
      | 'afterMove'
      | 'setDirectionGroup'
      | 'afterSetDirection'
      | 'runTowardParty'
      | 'walkTowardTarget'
      | 'singleSquareMoveToward'
      | 'singleSquareMove'
      | 'doubleSquareMove'
      | 'flee'
      | 'setWander'
      | 'endBehavior'
      | 'setEvent37'
      | 't135'
      | 't136'
    let label: Label = 'dispatch'

    for (;;) {
      switch (label) {
        case 'dispatch': {
          if (eventType <= EventType.GroupReactionPartyIsAdjacent) {
            eventType -= EventType.UpdateAspectGroup // Reactions continue as -1 .. -3.
            if (eventType === Reaction.PartyIsAdjacent) {
              if (canAttack && behavior !== Behavior.Attack && behavior !== Behavior.Flee) {
                this.deleteEvents(x, y)
                label = 'setAttack'
                break
              }
              setTargetToParty()
              return
            }
            if (eventType === Reaction.HitByProjectile) {
              if (behavior === Behavior.Attack || behavior === Behavior.Flee) return
              if (random(4)) {
                if (!this.distanceToVisibleParty(group, -1)) {
                  // Can't see who did it: look around.
                  approachAfterReaction = newDirectionFound = false
                  label = 'setDirectionGroup'
                  break
                }
                if (random(4)) return
              }
            }
            // Danger on the square (or 1/4 of projectile hits): step away at random.
            approachAfterReaction = behavior === Behavior.Attack
            newDirectionFound = false
            label = 'moveRandom'
            break
          }
          if (eventType < EventType.UpdateBehaviorGroup) {
            // Aspect events 32-36: look, and notice the party.
            nextEvent.type = (eventType + 5) as GroupEventType
            if (this.distanceToVisibleParty(group, -1)) {
              if (behavior !== Behavior.Attack && behavior !== Behavior.Flee) {
                if (canAttack && distance(party.x, party.y, x, y) <= 1) {
                  label = 'setAttack'
                  break
                }
                if (behavior === Behavior.Wander) {
                  label = 'setApproach'
                  break
                }
              }
              setTargetToParty()
            }
            if (behavior === Behavior.Attack) {
              const index = eventType - EventType.UpdateAspectCreature0
              nextAspectTime = this.updateAspects(group, index, group.creatures[Math.max(0, index)]?.aspect.attacking ?? false)
              label = 't136'
            } else if (dxParty > 3 || dyParty > 3) {
              nextAspectTime = gameTime + nextNonAttackAspectUpdateTicks(info)
              label = 't136'
            } else {
              label = 't135'
            }
            break
          }
          // Behaviour events 37-41.
          notUpdateBehavior = false
          if (ticks) nextAspectTime = gameTime
          if (eventType === EventType.UpdateBehaviorGroup) {
            if (behavior === Behavior.Wander) {
              if ((distanceToVisibleParty = this.distanceToVisibleParty(group, -1))) {
                label = inAttackRange(distanceToVisibleParty) ? 'setAttack' : 'setApproach'
                break
              }
              const smelt = this.smelledPartyDirectionOrdinal(group)
              if (smelt) {
                primary = smelt - 1
                allowImaginary = false
                label = 'singleSquareMove'
                break
              }
              newDirectionFound = false
              label = random(2) ? 'moveRandom' : 'afterMove'
            } else if (behavior === Behavior.Approach) {
              if ((distanceToVisibleParty = this.distanceToVisibleParty(group, -1))) {
                label = inAttackRange(distanceToVisibleParty) ? 'setAttack' : 'runTowardParty'
              } else {
                label = 'walkTowardTarget'
              }
            } else if (behavior === Behavior.Flee) {
              label = 'flee'
            } else {
              label = 'endBehavior'
            }
            break
          }
          // Creature events 38-41.
          if (behavior === Behavior.Flee) {
            if (count) this.stopAttacking(group, x, y)
            label = 'flee'
            break
          }
          const index = eventType - EventType.UpdateBehaviorCreature0
          const creature = group.creatures[index]
          if (creature?.aspect.attacking) {
            // Recover from the attack.
            nextAspectTime = this.updateAspects(group, index, false)
            nextEvent.time += info.attackTicks + random(4) - 1
            if (info.attackTicks > 15) nextEvent.time += random(8) - 2
            nextEvent.type = eventType as GroupEventType
            label = 't136'
            break
          }
          if (!creature) return
          primary = ctx.primaryToParty
          if ((distanceToVisibleParty = this.distanceToVisibleParty(group, index))) setTargetToParty()
          // A lone creature sometimes shuffles to the middle of its square, or off it.
          let criteria = 0
          if (!count && size !== CreatureSize.Full && !((criteria = random(65536)) & 0x00c0)) {
            if (!group.centered) {
              if (criteria & 0x0038) group.centered = true
              else criteria = (group.creatures[0].cell + (criteria & 1 ? 1 : -1)) & 3
            }
            // Moving within its square (not in front of the party) it may step into a projectile; otherwise it has dodged them.
            if (!(criteria & 0x0038) && distanceToVisibleParty !== 1 && size === CreatureSize.Quarter) {
              if (this.projectiles.creatureImpacts(group.mapIndex, x, y, packedCells(group)) === 'killedAll') return
              group.centered = false
              group.creatures[0].cell = criteria & 3
            }
          }
          if (distanceToVisibleParty && (hasAttribute(info, CreatureAttribute.SideAttack) || creature.direction === primary)) {
            const range = attackRange(info)
            // A ranged attacker may also attack off the party's row or column, 1 time in 8.
            if (distanceToVisibleParty <= range && (!dxParty || !dyParty || (range > 1 && !random(8))) && range <= random(16) + 1) {
              const cell = creature.cell
              if (
                range === 1 &&
                (!hasAttribute(info, CreatureAttribute.PreferBackRow) || !random(4) || !hasAttribute(info, CreatureAttribute.AttackAnyChampion)) &&
                size === CreatureSize.Quarter &&
                !group.centered &&
                cell !== primary &&
                cell !== next(primary)
              ) {
                // In a back cell: step to a front cell before attacking.
                if (!count && random(2)) {
                  group.centered = true
                } else {
                  let newCell = ((primary & 1) === (cell & 1) ? cell - 1 : cell + 1) & 3
                  if (!this.creatureOrdinalInCell(group, newCell) || (random(2) && !this.creatureOrdinalInCell(group, (newCell = opposite(newCell))))) {
                    const hit = this.projectiles.creatureImpacts(group.mapIndex, x, y, packedCells(group))
                    if (hit === 'killedAll') return
                    if (hit !== 'killedSome') creature.cell = newCell
                  }
                }
                nextEvent.time += Math.max(1, (info.movementTicks >> 1) + random(2))
                nextEvent.type = eventType as GroupEventType
                label = 't135'
                break
              }
              nextAspectTime = this.updateAspects(group, index, this.isCreatureAttacking(group, index))
              nextEvent.time += nextBehaviorUpdateAfterAttackTicks(info) + random(2)
              nextEvent.type = eventType as GroupEventType
              label = 't136'
              break
            }
            group.behavior = Behavior.Approach
            if (count) this.stopAttacking(group, x, y)
            label = 'runTowardParty'
            break
          }
          if (this.distanceToVisibleParty(group, -1)) {
            // Turn to face the party.
            setTargetToParty()
            this.setDirection(group, primary, index, count > 0 && size === CreatureSize.Half)
            nextEvent.time += 2
            nextAspectTime = nextEvent.time
            nextEvent.type = eventType as GroupEventType
            label = 't136'
            break
          }
          group.behavior = Behavior.Approach
          if (count) this.stopAttacking(group, x, y)
          label = 'walkTowardTarget'
          break
        }

        case 'setAttack': {
          // T209_044: every creature schedules its own attack event (38-41).
          if (eventType === Reaction.HitByProjectile) this.deleteEvents(x, y)
          setTargetToParty()
          group.behavior = Behavior.Attack
          const dir = ctx.primaryToParty
          for (let index = count; index >= 0; index--) {
            let time: number
            if (group.creatures[index].direction !== dir && (!index || !random(2))) {
              this.setDirection(group, dir, index, count > 0 && size === CreatureSize.Half)
              time = gameTime + random(4) + 2 // Time to turn.
            } else {
              time = gameTime + 1
            }
            if (notUpdateBehavior) time += Math.min((info.attackTicks >> 1) + random(4), ticks)
            this.addEvent({ ...nextEvent, time, type: (EventType.UpdateBehaviorCreature0 + index) as GroupEventType }, this.updateAspects(group, index, false))
          }
          return
        }

        case 'setApproach':
          group.behavior = Behavior.Approach
          setTargetToParty()
          nextEvent.time += 1
          label = 'setEvent37'
          break

        case 'moveRandom': {
          // T209_058: try each direction from a random one.
          direction = random(4)
          const reference = direction
          label = 'afterMove'
          do {
            const dest = relativeSquare(direction as Direction, 1, 0, x, y)
            destX = dest.x
            destY = dest.y
            if ((group.priorX !== destX || group.priorY !== destY || !random(4)) && this.isMovementPossible(group, x, y, direction)) {
              label = 'moveGroup'
              break
            }
            if (ctx.blockedByParty) {
              if (eventType !== Reaction.DangerOnSquare && canAttack && (group.behavior !== Behavior.Flee || !this.firstPossibleMovementDirectionOrdinal(group) || random(2))) {
                label = 'setAttack'
                break
              }
              setTargetToParty()
            }
          } while ((direction = next(direction)) !== reference)
          break
        }

        case 'moveGroup': {
          // T209_061: move only once half the movement ticks have passed.
          const wait = (movementTicks >> 1) - ticksSinceLastMove
          if ((newDirectionFound = wait <= 0)) {
            // A group that fell, was teleported or must wait is done for this event.
            if (this.mover.moveGroup(group, { x, y }, destX, destY)) return
            nextEvent.x = group.x
            nextEvent.y = group.y
            group.priorX = x
            group.priorY = y
            group.lastMoveTime = gameTime & 255
          } else {
            movementTicks = wait
            ticksSinceLastMove = -1
          }
          label = 'afterMove'
          break
        }

        case 'afterMove':
          // CHANGE7_19 / CHANGE2_03: Lord Chaos sensing danger (or 1 time in 4 when he didn't move) teleports two squares, from a random direction.
          if (!newDirectionFound && ticksSinceLastMove !== -1 && archenemy && (eventType === Reaction.DangerOnSquare || !random(4))) {
            primary = random(4) as Direction
            ctx.secondary = next(primary) as Direction
            label = 'doubleSquareMove'
            break
          }
          label =
            newDirectionFound || ((!random(4) || distanceToVisibleParty <= smellRange(info)) && eventType !== Reaction.DangerOnSquare)
              ? 'setDirectionGroup'
              : 'afterSetDirection'
          break

        case 'setDirectionGroup':
          // T209_073: face the way it moved, or look around.
          if (!newDirectionFound && ticksSinceLastMove >= 0) direction = random(4)
          this.setDirectionGroup(group, direction)
          label = 'afterSetDirection'
          break

        case 'afterSetDirection':
          if (eventType < Reaction.PartyIsAdjacent) {
            if (!newDirectionFound) return
            if (approachAfterReaction) group.behavior = Behavior.Approach
            this.stopAttacking(group, x, y)
          }
          label = 'endBehavior'
          break

        case 'runTowardParty':
          // T209_081: running is twice as fast.
          movementTicks = (movementTicks + 1) >> 1
          setTargetToParty()
          targetX = party.x
          targetY = party.y
          allowImaginary = true
          label = 'singleSquareMoveToward'
          break

        case 'walkTowardTarget':
          // T209_082: to where the party was last seen.
          targetX = group.targetX
          targetY = group.targetY
          if (x === targetX && y === targetY) {
            newDirectionFound = false
            group.behavior = Behavior.Wander
            label = 'setDirectionGroup'
            break
          }
          allowImaginary = true
          label = 'singleSquareMoveToward'
          break

        case 'singleSquareMoveToward': {
          const toward = directionsToward(x, y, targetX, targetY)
          primary = toward.primary
          ctx.secondary = toward.secondary
          label = 'singleSquareMove'
          break
        }

        case 'singleSquareMove':
          // T209_085: the main direction, then the secondary one, then away.
          if (
            this.isMovementPossible(group, x, y, (direction = primary), allowImaginary) ||
            this.isMovementPossible(group, x, y, (direction = ctx.secondary), allowImaginary && random(2) === 1) ||
            this.isMovementPossible(group, x, y, (direction = opposite(direction)), false) ||
            (!random(4) && this.isMovementPossible(group, x, y, (direction = opposite(primary)), false))
          ) {
            const dest = relativeSquare(direction as Direction, 1, 0, x, y)
            destX = dest.x
            destY = dest.y
            label = 'moveGroup'
            break
          }
          if (archenemy) {
            label = 'doubleSquareMove'
            break
          }
          this.setDirectionGroup(group, primary)
          label = 'endBehavior'
          break

        case 'doubleSquareMove':
          // T209_089: Lord Chaos teleports two squares (BUG0_00: over whatever is in between), not into a Fluxcage; with Fluxcages around he tries the other ways too.
          this.firstPossibleMovementDirectionOrdinal(group)
          if (
            this.isArchenemyDoubleMovementPossible(group, x, y, (direction = primary)) ||
            this.isArchenemyDoubleMovementPossible(group, x, y, (direction = ctx.secondary)) ||
            (ctx.fluxCageCount && this.isArchenemyDoubleMovementPossible(group, x, y, (direction = opposite(direction)))) ||
            (ctx.fluxCageCount >= 2 && this.isArchenemyDoubleMovementPossible(group, x, y, (direction = opposite(primary))))
          ) {
            const dest = relativeSquare(direction as Direction, 2, 0, x, y)
            destX = dest.x
            destY = dest.y
            requestPlaySound(Sound.Buzz, group.mapIndex, destX, destY, SoundMode.PlayIfPrioritized)
            label = 'moveGroup'
            break
          }
          this.setDirectionGroup(group, primary)
          label = 'endBehavior'
          break

        case 'flee':
          // T209_094.
          allowImaginary = true
          if ((distanceToVisibleParty = this.distanceToVisibleParty(group, -1))) {
            setTargetToParty()
            targetX = party.x
            targetY = party.y
          } else {
            group.delayFleeingFromTarget = (group.delayFleeingFromTarget - 1) & 255
            if (!group.delayFleeingFromTarget) {
              label = 'setWander'
              break
            }
            if (random(2)) {
              if (!this.firstPossibleMovementDirectionOrdinal(group) && distance(x, y, party.x, party.y) <= 1) {
                label = 'setWander'
                break
              }
              targetX = group.homeX
              targetY = group.homeY
              label = 'singleSquareMoveToward'
              break
            }
            targetX = group.targetX
            targetY = group.targetY
          }
          {
            const away = directionsToward(x, y, targetX, targetY)
            primary = opposite(away.primary)
            ctx.secondary = opposite(away.secondary)
          }
          movementTicks -= movementTicks >> 2
          label = 'singleSquareMove'
          break

        case 'setWander':
          newDirectionFound = false
          group.behavior = Behavior.Wander
          label = 'setDirectionGroup'
          break

        case 'endBehavior':
          nextEvent.time += Math.max(1, random(4) + movementTicks - 1)
          label = 'setEvent37'
          break

        case 'setEvent37':
          nextEvent.type = EventType.UpdateBehaviorGroup
          label = 't135'
          break

        case 't135':
          if (!nextAspectTime) nextAspectTime = this.updateAspects(group, -1, false)
          label = 't136'
          break

        case 't136':
          if (notUpdateBehavior) nextEvent.time += ticks
          else nextAspectTime += ticks
          this.addEvent(nextEvent, nextAspectTime)
          return
      }
    }
  }
}
