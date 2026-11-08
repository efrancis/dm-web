import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { random } from '../core/random.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType, type SquareEventType } from '../core/timeline.ts'
import { ICON_CHEST_CLOSED, type Item, launcherObject, objectType } from '../items/items.ts'
import type { ObjectPool } from '../items/objectPool.ts'
import { putObjectInLeaderHand, removeObjectFromLeaderHand } from '../items/leaderHand.ts'
import type { ExperienceContext } from '../party/experience.ts'
import { addSkillExperience } from '../party/experience.ts'
import { type Dungeon, type DungeonMap, Element, getSensors, getSquareType, squareKey } from './mockMap.ts'
import { type Direction, NO_CHAMPION, type Party, relativeSquare } from './party.ts'

/**
 * Sensors (MOVESENS.C): the switches of DM's dungeons. A floor sensor
 * reacts to the party, creatures or objects arriving on or leaving its
 * square (pressure plates); a wall sensor reacts to the leader clicking
 * its side of the wall (buttons, levers, keyholes). A triggered sensor
 * sends an effect to a target square, after its delay: doors open and
 * close, pits and teleporters open and close, wall sensors count down or
 * combine inputs. A local sensor acts on its own square instead.
 */

/**
 * DEFS.H sensor types. Floor and wall sensors share numbers; which list a
 * sensor belongs to depends on its square.
 */
export const SensorType = {
  /** C000_SENSOR_DISABLED: never triggered (once-only sensors become this); may still show an ornament. */
  Disabled: 0,
  /** C001_SENSOR_FLOOR_THERON_PARTY_CREATURE_OBJECT: the first thing of any kind on the square. */
  FloorAny: 1,
  /** C002_SENSOR_FLOOR_THERON_PARTY_CREATURE: the party or a creature. */
  FloorPartyOrCreature: 2,
  /** C003_SENSOR_FLOOR_PARTY: the party; with data = direction + 1, only arriving facing that way. */
  FloorParty: 3,
  /** C004_SENSOR_FLOOR_OBJECT: the first object of type `data`. */
  FloorObject: 4,
  /** C006_SENSOR_FLOOR_GROUP_GENERATOR: makes a group when a corridor event arrives (F0245); things on the square don't trigger it. */
  FloorGroupGenerator: 6,
  /** C007_SENSOR_FLOOR_CREATURE: a creature. */
  FloorCreature: 7,
  /** C008_SENSOR_FLOOR_PARTY_POSSESSION: the party arrives (or leaves) carrying an object of type `data`. */
  FloorPartyPossession: 8,
  /** C001_SENSOR_WALL_ORNAMENT_CLICK: a click, with or without an object in hand. */
  WallOrnamentClick: 1,
  /** C002_SENSOR_WALL_ORNAMENT_CLICK_WITH_ANY_OBJECT: a click holding anything (or, reverted, empty-handed). */
  WallOrnamentClickWithAnyObject: 2,
  /** C003_SENSOR_WALL_ORNAMENT_CLICK_WITH_SPECIFIC_OBJECT: a click holding an object of type `data`, which is kept. */
  WallOrnamentClickWithSpecificObject: 3,
  /** C004_SENSOR_WALL_ORNAMENT_CLICK_WITH_SPECIFIC_OBJECT_REMOVED: as C003, but the object is used up (keyholes). */
  WallOrnamentClickWithSpecificObjectRemoved: 4,
  /** C005_SENSOR_WALL_AND_OR_GATE: data bits 0-3 are inputs (by target cell), 4-7 the pattern to match. */
  WallAndOrGate: 5,
  /** C006_SENSOR_WALL_COUNTDOWN: SET counts up, others down; fires at 0. */
  WallCountdown: 6,
  /** C011: as C004, and the cell's sensors rotate; only the last sensor of the cell is tried. */
  WallOrnamentClickWithSpecificObjectRemovedRotateSensors: 11,
  /** C012: an empty hand gets a new object of type `data`, and the cell's sensors rotate. */
  WallObjectGeneratorRotateSensors: 12,
  /**
   * C013: holds one object of type `data` on its side of the wall (a torch
   * holder): an empty hand takes it, an object of that type is put back if
   * none is there; both rotate the cell's sensors (and so the ornament).
   */
  WallSingleObjectStorageRotateSensors: 13,
  /** C016: an object of type `data` in hand is swapped with the first object on the square. */
  WallObjectExchanger: 16,
  /** C017: as C004, and the sensor is removed (unless it is the cell's only one). */
  WallOrnamentClickWithSpecificObjectRemovedRemoveSensor: 17,
  /** C007 / C009_SENSOR_WALL_SINGLE / DOUBLE_PROJECTILE_LAUNCHER_NEW_OBJECT: shoots a new object of type `data` (F0167). */
  WallSingleProjectileLauncherNewObject: 7,
  /** C008 / C010: shoots a spell, explosion type `data`. */
  WallSingleProjectileLauncherExplosion: 8,
  WallDoubleProjectileLauncherNewObject: 9,
  WallDoubleProjectileLauncherExplosion: 10,
  /** C014 / C015: shoots the first object(s) on its side of the wall square. */
  WallSingleProjectileLauncherSquareObject: 14,
  WallDoubleProjectileLauncherSquareObject: 15,
  /** C127_SENSOR_WALL_CHAMPION_PORTRAIT: a Hall of Champions mirror; data is the portrait index. */
  ChampionPortrait: 127,
} as const
export type SensorType = (typeof SensorType)[keyof typeof SensorType]

/** DEFS.H C00_EFFECT_SET .. C03_EFFECT_HOLD, and C10_EFFECT_ADD_300XP_STEAL_SKILL (a local effect). */
export const Effect = { Set: 0, Clear: 1, Toggle: 2, Hold: 3, AddExperience: 10 } as const
export type Effect = (typeof Effect)[keyof typeof Effect]

/** Global wall ornament indices (graphics 121 + 2i side view, 122 + 2i front view) of some ornaments sensors use. */
export const WALL_ORNAMENT_INDICES = { button: 17, keyhole: 19, leverUp: 44, leverDown: 45 } as const

/** A SENSOR thing (DEFS.H SENSOR). */
export interface Sensor {
  /** SENSOR.Type_Data low bits; set to Disabled by once-only sensors. */
  type: number
  /** SENSOR.Type_Data high bits: an object type, a direction, a count, gate bits... */
  data: number
  /** The thing's cell: for wall sensors, the side of the wall square it is on (0 N .. 3 W). */
  readonly cell: number
  readonly effect: Effect
  /** SENSOR.A.OnceOnly: disabled after triggering once. */
  readonly onceOnly: boolean
  /** SENSOR.A.RevertEffect: triggers on the opposite condition (e.g. when an object is taken off). */
  readonly revertEffect: boolean
  /** SENSOR.A.Audible: clicks (no sound yet). */
  readonly audible: boolean
  /** SENSOR.A.Value: ticks between the trigger and the effect. */
  readonly delay: number
  /** M049_LOCAL_EFFECT, when SENSOR.A.LocalEffect is set: Clear / Toggle rotate the cell's sensors, AddExperience teaches stealing. */
  readonly localEffect: Effect | null
  /**
   * SENSOR.B (Local.Multiple), raw: for group generators the health
   * multiplier (bits 0-3, M045) and the ticks before it works again (bits
   * 4-11, M046).
   */
  readonly multiple: number
  /** SENSOR.B.A: the target square on the same map (the cell only matters for wall targets). */
  readonly target: { readonly x: number; readonly y: number; readonly cell: number }
  /**
   * SENSOR.A.OrnamentOrdinal, resolved through the map's ornament lists: the
   * global wall ornament it shows on a wall square, the global floor
   * ornament on other squares; null for none.
   */
  readonly ornament: number | null
}

/** What crosses a square, for floor sensors (THING types: CM1 party, C04 group, C05-C10 objects). */
export type SquareThing = { readonly kind: 'party' } | { readonly kind: 'group' } | { readonly kind: 'object'; readonly item: Item }

/** What sensors need to see of the rest of the game. */
export interface SensorContext {
  readonly dungeon: Dungeon
  readonly party: Party
  readonly engine: TickEngine
  readonly experience: ExperienceContext
  /** The object records new objects take (F0166). */
  readonly objects: ObjectPool
  /** F0280: a champion mirror was clicked. */
  readonly addCandidateChampion: (portraitIndex: number) => void
  /** Whether a group stands on a square of a map. */
  readonly groupOn: (mapIndex: number, x: number, y: number) => boolean
  /** F0047_TEXT_MESSAGEAREA_PrintMessage. */
  readonly printMessage: (color: number, text: string) => void
  /** F0212_PROJECTILE_Create for a launcher sensor: an explosion type (a spell) or an object, which can hit on its first move. */
  readonly launchProjectile: (thing: number | Item, mapIndex: number, x: number, y: number, cell: number, direction: Direction, kineticEnergy: number, attack: number, stepEnergy: number) => void
  /** F0185_GROUP_GetGenerated: `count` is GROUP.Count (one less than the creatures). */
  readonly generateGroup: (type: number, healthMultiplier: number, count: number, direction: Direction, mapIndex: number, x: number, y: number) => void
}

/** SENSOR.A.Value of a group generator: MASK0x0007_GENERATED_CREATURE_COUNT, MASK0x0008_RANDOMIZE_GENERATED_CREATURE_COUNT. */
const GENERATED_CREATURE_COUNT = 0x0007
const RANDOMIZE_GENERATED_CREATURE_COUNT = 0x0008
/** F0247: what launchers shoot is aimed with attack 100. */
const LAUNCHER_ATTACK = 100
/** The sensor types F0248 sends to F0247. */
const LAUNCHER_TYPES: readonly number[] = [7, 8, 9, 10, 14, 15]

/** C15_COLOR_WHITE: floor texts are printed white. */
const COLOR_WHITE = 15

/**
 * G0059_auc_Graphic562_SquareTypeToEventType, for the square types that
 * exist. (A function, not a table: mockMap.ts imports this module.)
 */
function squareEventType(type: Element): SquareEventType {
  switch (type) {
    case Element.Wall:
      return EventType.Wall
    case Element.Pit:
      return EventType.Pit
    case Element.FakeWall:
      return EventType.FakeWall
    case Element.Door:
      return EventType.Door
    case Element.Teleporter:
      return EventType.Teleporter
    default:
      return EventType.Corridor
  }
}

/** CM1_CELL_ANY. */
const CELL_ANY = -1
/** C08_SKILL_STEAL. */
const SKILL_STEAL = 8

export class Sensors {
  private readonly ctx: SensorContext
  /** G0403-G0406: the rotation the last processed sensor asked for, done once the square's list is processed (F0271). */
  private rotation: { effect: Effect; mapIndex: number; x: number; y: number; cell: number } | null = null

  constructor(ctx: SensorContext) {
    this.ctx = ctx
    const { timeline } = ctx.engine
    timeline.on(EventType.Wall, ({ payload }) => this.processWallEvent(payload.mapIndex, payload.x, payload.y, payload.cell, payload.effect))
    timeline.on(EventType.Corridor, ({ payload }) => this.processCorridorEvent(payload.mapIndex, payload.x, payload.y, payload.effect))
    timeline.on(EventType.EnableGroupGenerator, ({ payload }) => this.enableGroupGenerator(payload.mapIndex, payload.x, payload.y))
  }

  /**
   * Port of F0245_TIMELINE_ProcessEvent5_Square_Corridor: an effect on a
   * square that isn't a wall shows (SET), hides (CLEAR) or toggles its
   * texts; one that appears where the party stands is printed. Its group
   * generators make a group of their creature type (whatever the effect):
   * of SENSOR.A.Value creatures (1-7), or 0 to value - 1 more than one
   * when randomised (bit 3); with health x the sensor's multiplier, or the
   * map's difficulty; facing a random way. An audible generator buzzes. A
   * once-only generator is disabled; one with ticks waits that long (or
   * (ticks - 126) x 64 above 127) before working again (C65).
   */
  private processCorridorEvent(mapIndex: number, x: number, y: number, effect: Effect): void {
    const { dungeon, party, engine } = this.ctx
    const map = dungeon.maps[mapIndex]
    const key = squareKey(x, y)
    for (const text of map.floorTexts.get(key) ?? []) {
      const wasVisible = text.visible
      text.visible = effect === Effect.Toggle ? !wasVisible : effect === Effect.Set
      if (!wasVisible && text.visible && mapIndex === party.mapIndex && x === party.x && y === party.y) this.ctx.printMessage(COLOR_WHITE, text.text)
    }
    for (const sensor of getSensors(map, x, y)) {
      if (sensor.type !== SensorType.FloorGroupGenerator) continue
      let count = sensor.delay
      count = count & RANDOMIZE_GENERATED_CREATURE_COUNT ? random(count & GENERATED_CREATURE_COUNT) : count - 1
      const healthMultiplier = sensor.multiple & 0x000f || map.difficulty
      this.ctx.generateGroup(sensor.data, healthMultiplier, count, random(4) as Direction, mapIndex, x, y)
      if (sensor.audible) requestPlaySound(Sound.Buzz, mapIndex, x, y, SoundMode.PlayIfPrioritized)
      if (sensor.onceOnly) {
        sensor.type = SensorType.Disabled
      } else {
        let ticks = sensor.multiple >> 4
        if (ticks) {
          sensor.type = SensorType.Disabled
          if (ticks > 127) ticks = (ticks - 126) << 6
          engine.schedule(ticks, EventType.EnableGroupGenerator, { mapIndex, x, y })
        }
      }
    }
  }

  /** Port of F0246_TIMELINE_ProcessEvent65_EnableGroupGenerator: the square's first disabled sensor becomes a group generator again. */
  private enableGroupGenerator(mapIndex: number, x: number, y: number): void {
    const sensor = getSensors(this.ctx.dungeon.maps[mapIndex], x, y).find((s) => s.type === SensorType.Disabled)
    if (sensor) sensor.type = SensorType.FloorGroupGenerator
  }

  /**
   * Port of F0248_TIMELINE_ProcessEvent6_Square_Wall: an effect arrives at
   * side `cell` of a wall square. Countdown sensors count (up on SET, down
   * otherwise) and fire on reaching 0 (or, HOLD, set at 0 and clear
   * otherwise). And/or gates store the effect in input bit `cell` and fire
   * when the four input bits match the pattern bits (or, HOLD, set on a
   * match and clear otherwise). Projectile launchers don't exist yet.
   */
  private processWallEvent(mapIndex: number, x: number, y: number, cell: number, effect: Effect): void {
    const map = this.ctx.dungeon.maps[mapIndex]
    // The texts on that side of the wall are shown (SET), hidden (CLEAR) or toggled.
    for (const inscription of map.inscriptions.get(squareKey(x, y)) ?? []) {
      if (inscription.cell === cell) inscription.visible = effect === Effect.Toggle ? !inscription.visible : effect === Effect.Set
    }
    for (const sensor of [...getSensors(map, x, y)]) {
      if (sensor.type === SensorType.WallCountdown) {
        if (sensor.data <= 0) continue
        if (effect === Effect.Set) {
          if (sensor.data < 511) sensor.data++
        } else {
          sensor.data--
        }
        if (sensor.effect === Effect.Hold) {
          this.triggerEffect(map, sensor, (sensor.data === 0) !== sensor.revertEffect ? Effect.Set : Effect.Clear, x, y, cell)
        } else if (sensor.data === 0) {
          this.triggerEffect(map, sensor, sensor.effect, x, y, cell)
        }
      } else if (sensor.type === SensorType.WallAndOrGate) {
        const bit = 1 << cell
        if (effect === Effect.Toggle) sensor.data ^= bit
        else if (effect !== Effect.Set) sensor.data &= ~bit
        else sensor.data |= bit
        // M042_MASK_CURRENT / M043_MASK_REFERENCE: the inputs and the pattern they must match.
        const matches = (sensor.data & 0x000f) === ((sensor.data >> 4) & 0x000f)
        const set = matches !== sensor.revertEffect
        if (sensor.effect === Effect.Hold) this.triggerEffect(map, sensor, set ? Effect.Set : Effect.Clear, x, y, cell)
        else if (set) this.triggerEffect(map, sensor, sensor.effect, x, y, cell)
      } else if (LAUNCHER_TYPES.includes(sensor.type) && sensor.cell === cell) {
        this.triggerProjectileLauncher(map, sensor, x, y, cell)
        if (sensor.onceOnly) sensor.type = SensorType.Disabled
      }
    }
    this.processRotation()
  }

  /**
   * Port of F0247_TIMELINE_TriggerProjectileLauncher: a launcher on side
   * `cell` of a wall shoots into the square in front of that side, away
   * from the wall, as strong and as fast-tiring as the sensor says (M047,
   * M048; CHANGE8_01), attack 100. Explosion launchers shoot spells of
   * type `data`; object launchers new objects of type `data` (F0167);
   * square object launchers the first objects lying on that side of the
   * wall square (or in the next cell), taken without sensor effects. A
   * single launcher shoots from one of the two cells near the wall at
   * random; a double one from both, unless it has only one object.
   */
  private triggerProjectileLauncher(map: DungeonMap, sensor: Sensor, x: number, y: number, cell: number): void {
    const type = sensor.type
    let single = type === SensorType.WallSingleProjectileLauncherNewObject || type === SensorType.WallSingleProjectileLauncherExplosion || type === SensorType.WallSingleProjectileLauncherSquareObject
    let first: number | Item
    let second: number | Item | null = null
    if (type === SensorType.WallSingleProjectileLauncherExplosion || type === SensorType.WallDoubleProjectileLauncherExplosion) {
      first = second = sensor.data
    } else if (type === SensorType.WallSingleProjectileLauncherSquareObject || type === SensorType.WallDoubleProjectileLauncherSquareObject) {
      // BUG0_19: 3.6 crashes with no object left; here nothing is shot.
      const take = () => {
        const found = map.floorItems.at(x, y).find((f) => f.cell === cell || f.cell === ((cell + 1) & 3))
        if (found) map.floorItems.remove(x, y, found.item)
        return found?.item ?? null
      }
      const item = take()
      if (!item) return
      first = item
      if (!single) {
        second = take()
        if (!second) single = true
      }
    } else {
      const { objects, dungeon, party } = this.ctx
      const make = () => {
        const item = launcherObject(sensor.data)
        return item && objects.getUnusedThing(item.thingType, dungeon, party) ? item : null
      }
      const item = make()
      if (!item) return
      first = item
      if (!single) {
        second = make()
        if (!second) single = true
      }
    }
    let projectileCell = (cell + 2) & 3
    if (single) projectileCell = (projectileCell + random(2)) & 3
    const target = relativeSquare(cell as Direction, 1, 0, x, y)
    const kineticEnergy = sensor.multiple & 0x00ff
    const stepEnergy = sensor.multiple >> 8
    this.ctx.launchProjectile(first, map.index, target.x, target.y, projectileCell, cell as Direction, kineticEnergy, LAUNCHER_ATTACK, stepEnergy)
    if (!single && second !== null) this.ctx.launchProjectile(second, map.index, target.x, target.y, (projectileCell + 1) & 3, cell as Direction, kineticEnergy, LAUNCHER_ATTACK, stepEnergy)
  }

  /**
   * Port of F0268_SENSOR_AddEvent: a square event on a map, `delay` ticks
   * from now, with a priority by effect, so that simultaneous
   * events on a square run CLEAR, then TOGGLE, then SET.
   */
  addEvent(type: SquareEventType, mapIndex: number, x: number, y: number, cell: number, effect: Effect, delay: number): void {
    const priority = effect === Effect.Clear ? 3 : effect === Effect.Toggle ? 2 : effect === Effect.Set ? 1 : 0
    this.ctx.engine.schedule(delay, type, { mapIndex, x, y, cell, effect }, priority)
  }

  /** Port of F0269_SENSOR_AddSkillExperience: to the leader, or shared among the living champions. */
  private addSkillExperience(skill: number, experience: number, leaderOnly: boolean): void {
    const { party } = this.ctx
    if (leaderOnly) {
      if (party.leaderIndex !== NO_CHAMPION) addSkillExperience(this.ctx.experience, party.leaderIndex, skill, experience)
      return
    }
    const share = Math.trunc(experience / party.champions.length)
    party.champions.forEach((c, i) => c.currentHealth && addSkillExperience(this.ctx.experience, i, skill, share))
  }

  /**
   * Port of F0270_SENSOR_TriggerLocalEffect. Several sensors of a list may
   * ask for a rotation: only the last request counts, and F0271 does it once
   * the whole list has been processed.
   */
  private triggerLocalEffect(effect: Effect, mapIndex: number, x: number, y: number, cell: number): void {
    if (effect === Effect.AddExperience) {
      this.addSkillExperience(SKILL_STEAL, 300, cell !== CELL_ANY)
      return
    }
    this.rotation = { effect, mapIndex, x, y, cell }
  }

  /**
   * Port of F0271_SENSOR_ProcessRotationEffect: a Clear or Toggle rotation
   * moves the first sensor of the cell (or of the square, for CELL_ANY)
   * after the last one, so the next click finds the sensors in a new order
   * and the wall shows the new last sensor's ornament (a lever flips).
   */
  private processRotation(): void {
    const rotation = this.rotation
    this.rotation = null
    if (!rotation || (rotation.effect !== Effect.Clear && rotation.effect !== Effect.Toggle)) return
    const list = getSensors(this.ctx.dungeon.maps[rotation.mapIndex], rotation.x, rotation.y)
    const inCell = (s: Sensor) => rotation.cell === CELL_ANY || s.cell === rotation.cell
    const first = list.findIndex(inCell)
    let last = -1
    for (let i = list.length - 1; i > first; i--) {
      if (inCell(list[i])) {
        last = i
        break
      }
    }
    if (first < 0 || last < 0) return
    const [moved] = list.splice(first, 1)
    list.splice(last, 0, moved)
  }

  /**
   * Port of F0272_SENSOR_TriggerEffect: a once-only sensor disables itself;
   * a local sensor acts on its own square, the others send their effect to
   * their target square as that square type's event, `delay` ticks later.
   */
  private triggerEffect(map: DungeonMap, sensor: Sensor, effect: Effect, x: number, y: number, cell: number): void {
    if (sensor.onceOnly) sensor.type = SensorType.Disabled
    if (sensor.localEffect !== null) {
      this.triggerLocalEffect(sensor.localEffect, map.index, x, y, cell)
      return
    }
    const { target } = sensor
    const squareType = getSquareType(map, target.x, target.y)
    const targetCell = squareType === Element.Wall ? target.cell : 0
    this.addEvent(squareEventType(squareType), map.index, target.x, target.y, targetCell, effect, sensor.delay)
  }

  /** Port of F0274_SENSOR_IsObjectInPartyPossession: in a living champion's slots, or in the leader's hand, or in a chest there. */
  private isObjectInPartyPossession(type: number): boolean {
    const { party } = this.ctx
    // An object of the type, or a chest holding one (its list: what an open chest's slots hold isn't seen).
    const has = (item: Item | null) =>
      !!item && (objectType(item) === type || (objectType(item) === ICON_CHEST_CLOSED && (item.contents ?? []).some((content) => objectType(content) === type)))
    for (const champion of party.champions) {
      if (!champion.currentHealth) continue
      if (champion.slots.some(has)) return true
    }
    return has(party.leaderHandObject)
  }

  /**
   * Port of F0275_SENSOR_IsTriggeredByClickOnWall: the leader clicks side
   * `cell` of a wall square. Each sensor on that side reacts to what the
   * leader holds:
   *
   *   - C001 to any click (not HOLD sensors);
   *   - C002 to holding something (reverted: an empty hand);
   *   - C003 to holding an object of its type (reverted: anything else);
   *   - C004 the same, and the object is used up (keyholes); C011 also
   *     rotates the cell's sensors and C017 removes itself, both only as
   *     the last sensor of the cell;
   *   - C012 hands a new object of its type to an empty hand and rotates;
   *   - C013 gives the object of its type stored on that side to an empty
   *     hand, or stores one held when there is none, and rotates (torch
   *     holders); with HOLD it sets its target when the object is stored and
   *     clears it when it is taken;
   *   - C016 swaps an object of its type in hand with the square's first
   *     object (only as the last sensor of the cell).
   *
   * A HOLD sensor sets its target when it would trigger and clears it when
   * it wouldn't. Returns whether any sensor triggered (the click ends the
   * tick). A champion mirror (C127) offers its champion (F0280); it is the
   * only sensor that works without a leader. Objects stored in the wall
   * come and go without floor-sensor processing (F0163 / F0164).
   */
  isTriggeredByClickOnWall(mapIndex: number, x: number, y: number, cell: number): boolean {
    const { party } = this.ctx
    const map = this.ctx.dungeon.maps[mapIndex]
    const list = getSensors(map, x, y)
    let triggered = false
    // How many sensors of each cell are still to be processed.
    const toProcess = [0, 0, 0, 0]
    for (const s of list) toProcess[s.cell]++
    for (let i = 0; i < list.length; i++) {
      const sensor = list[i]
      toProcess[sensor.cell]--
      if (sensor.type === SensorType.Disabled) continue
      // Without a leader only champion mirrors respond.
      if (party.leaderIndex === NO_CHAMPION && sensor.type !== SensorType.ChampionPortrait) continue
      if (sensor.cell !== cell) continue
      const held = party.leaderHandObject
      const emptyHanded = !held
      const holdsDataObject = !!held && objectType(held) === sensor.data
      let effect: Effect = sensor.effect
      let doNotTrigger: boolean
      switch (sensor.type) {
        case SensorType.ChampionPortrait:
          // F0280_CHAMPION_AddCandidateChampionToParty; the mirror doesn't count as triggered.
          this.ctx.addCandidateChampion(sensor.data)
          continue
        case SensorType.WallOrnamentClick:
          if (sensor.effect === Effect.Hold) continue
          doNotTrigger = false
          break
        case SensorType.WallOrnamentClickWithAnyObject:
          doNotTrigger = emptyHanded !== sensor.revertEffect
          break
        case SensorType.WallOrnamentClickWithSpecificObjectRemovedRemoveSensor:
        case SensorType.WallOrnamentClickWithSpecificObjectRemovedRotateSensors:
        case SensorType.WallOrnamentClickWithSpecificObject:
        case SensorType.WallOrnamentClickWithSpecificObjectRemoved:
          // C017 and C011 are only tried as the last sensor of the cell.
          if (
            (sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemovedRemoveSensor ||
              sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemovedRotateSensors) &&
            toProcess[cell]
          ) {
            continue
          }
          doNotTrigger = holdsDataObject === sensor.revertEffect
          if (!doNotTrigger && sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemovedRemoveSensor) {
            // Unless it is the first sensor of the square, the sensor leaves the list.
            if (i > 0) {
              list.splice(i, 1)
              i--
            }
          }
          if (!doNotTrigger && sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemovedRotateSensors) {
            this.triggerLocalEffect(Effect.Toggle, mapIndex, x, y, cell)
          }
          break
        case SensorType.WallObjectGeneratorRotateSensors:
          if (toProcess[cell]) continue
          doNotTrigger = !emptyHanded
          if (!doNotTrigger) this.triggerLocalEffect(Effect.Toggle, mapIndex, x, y, cell)
          break
        case SensorType.WallSingleObjectStorageRotateSensors: {
          // F0273_SENSOR_GetObjectOfTypeInCell.
          const stored = map.floorItems.at(x, y).find((f) => f.cell === cell && objectType(f.item) === sensor.data)
          if (emptyHanded) {
            if (!stored) continue
            map.floorItems.remove(x, y, stored.item)
            putObjectInLeaderHand(party, stored.item)
          } else {
            if (!holdsDataObject || stored) continue
            map.floorItems.add(x, y, cell, removeObjectFromLeaderHand(party)!)
          }
          this.triggerLocalEffect(Effect.Toggle, mapIndex, x, y, cell)
          // G0415_ui_LeaderEmptyHanded as it is now: HOLD clears when the object was taken.
          doNotTrigger = effect === Effect.Hold && party.leaderHandObject !== null
          break
        }
        case SensorType.WallObjectExchanger: {
          if (toProcess[cell]) continue
          // F0162_DUNGEON_GetSquareFirstObject.
          const first = map.floorItems.at(x, y)[0]
          if (!holdsDataObject || !first) continue
          map.floorItems.remove(x, y, first.item)
          map.floorItems.add(x, y, cell, removeObjectFromLeaderHand(party)!)
          putObjectInLeaderHand(party, first.item)
          doNotTrigger = false
          break
        }
        default:
          continue
      }
      if (effect === Effect.Hold) {
        effect = doNotTrigger ? Effect.Clear : Effect.Set
        doNotTrigger = false
      }
      if (doNotTrigger) continue
      triggered = true
      if (sensor.audible) requestPlaySound(Sound.Switch, mapIndex, party.x, party.y, SoundMode.PlayIfPrioritized)
      const usesUpObject =
        sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemoved ||
        sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemovedRotateSensors ||
        sensor.type === SensorType.WallOrnamentClickWithSpecificObjectRemovedRemoveSensor
      if (!emptyHanded && usesUpObject) {
        removeObjectFromLeaderHand(party)
      } else if (emptyHanded && sensor.type === SensorType.WallObjectGeneratorRotateSensors) {
        // F0167_DUNGEON_GetObjectForProjectileLauncherOrObjectGenerator.
        const item = launcherObject(sensor.data)
        if (item && this.ctx.objects.getUnusedThing(item.thingType, this.ctx.dungeon, party)) putObjectInLeaderHand(party, item)
      }
      this.triggerEffect(map, sensor, effect, x, y, cell)
    }
    this.processRotation()
    return triggered
  }

  /**
   * Port of F0276_SENSOR_ProcessThingAdditionOrRemoval for floor squares: a
   * thing arrives on (`add`) or leaves a square. Call it with the thing not
   * in the square's lists (before adding it, after removing it), so "the
   * square contains..." means things other than this one. `partySquare`:
   * the party stays on the square (it only turned) or is on it already.
   *
   * Floor sensors trigger for the first thing of their kind to arrive and
   * the last to leave: C001 any thing, C002 the party or a creature, C003
   * the party (facing a set direction, if any; arriving only), C004 an
   * object of its type, C007 a creature, C008 the party carrying an object
   * of its type. A reverted sensor swaps arriving and leaving; a HOLD
   * sensor sets its target on arrival and clears it on departure.
   *
   * On a wall square (an object put in or taken from an alcove, `cell` being
   * the wall side), only that side's sensors react: C001 to the first object
   * arriving or the last leaving, C002 to the first of its type `data`,
   * C003 to an object of another type when the others there are all of
   * type `data`.
   */
  processThingAdditionOrRemoval(mapIndex: number, x: number, y: number, thing: SquareThing, partySquare: boolean, add: boolean, cell = CELL_ANY): void {
    const map = this.ctx.dungeon.maps[mapIndex]
    if (getSquareType(map, x, y) === Element.Wall) {
      if (thing.kind === 'object' && cell !== CELL_ANY) this.processWallObjectAdditionOrRemoval(map, x, y, thing.item, cell, add)
      return
    }
    const { party } = this.ctx
    // The party arriving (not turning on its square) reads the square's visible texts.
    if (thing.kind === 'party' && add && !partySquare) {
      for (const text of map.floorTexts.get(squareKey(x, y)) ?? []) if (text.visible) this.ctx.printMessage(COLOR_WHITE, text.text)
    }
    const thingType = thing.kind === 'object' ? objectType(thing.item) : -1
    const objects = map.floorItems.at(x, y)
    const containsObject = objects.length > 0
    const containsGroup = this.ctx.groupOn(mapIndex, x, y)
    const containsSameType = objects.some((o) => objectType(o.item) === thingType)
    for (const sensor of getSensors(map, x, y)) {
      if (sensor.type === SensorType.Disabled) continue
      let trigger = add
      switch (sensor.type) {
        case SensorType.FloorAny:
          // BUG0_30: a levitating creature on the square stops objects from triggering it.
          if (partySquare || containsObject || containsGroup) continue
          break
        case SensorType.FloorPartyOrCreature:
          if (thing.kind === 'object' || partySquare || containsGroup) continue
          break
        case SensorType.FloorParty:
          if (thing.kind !== 'party' || party.champions.length === 0) continue
          if (sensor.data === 0) {
            if (partySquare) continue
          } else {
            trigger = add && sensor.data === party.direction + 1
          }
          break
        case SensorType.FloorObject:
          if (thing.kind !== 'object' || sensor.data !== thingType || containsSameType) continue
          break
        case SensorType.FloorCreature:
          if (thing.kind !== 'group' || containsGroup) continue
          break
        case SensorType.FloorPartyPossession:
          if (thing.kind !== 'party') continue
          trigger = this.isObjectInPartyPossession(sensor.data)
          break
        default:
          continue
      }
      trigger = trigger !== sensor.revertEffect
      let effect: Effect = sensor.effect
      if (effect === Effect.Hold) effect = trigger ? Effect.Set : Effect.Clear
      else if (!trigger) continue
      if (sensor.audible) requestPlaySound(Sound.Switch, mapIndex, x, y, SoundMode.PlayIfPrioritized)
      this.triggerEffect(map, sensor, effect, x, y, CELL_ANY)
    }
    this.processRotation()
  }
  /** The wall half of F0276: an object arrives in or leaves the alcove on side `cell` of a wall square. */
  private processWallObjectAdditionOrRemoval(map: DungeonMap, x: number, y: number, item: Item, cell: number, add: boolean): void {
    const thingType = objectType(item)
    const objects = map.floorItems.at(x, y).filter((o) => o.cell === cell)
    const containsObject = objects.length > 0
    const containsSameType = objects.some((o) => objectType(o.item) === thingType)
    const containsDifferentType = objects.some((o) => objectType(o.item) !== thingType)
    for (const sensor of getSensors(map, x, y)) {
      if (sensor.type === SensorType.Disabled || sensor.cell !== cell) continue
      switch (sensor.type) {
        case SensorType.WallOrnamentClick:
          if (containsObject) continue
          break
        case SensorType.WallOrnamentClickWithAnyObject:
          if (containsSameType || sensor.data !== thingType) continue
          break
        case SensorType.WallOrnamentClickWithSpecificObject:
          if (containsDifferentType || sensor.data === thingType) continue
          break
        default:
          continue
      }
      const trigger = add !== sensor.revertEffect
      let effect: Effect = sensor.effect
      if (effect === Effect.Hold) effect = trigger ? Effect.Set : Effect.Clear
      else if (!trigger) continue
      if (sensor.audible) requestPlaySound(Sound.Switch, map.index, x, y, SoundMode.PlayIfPrioritized)
      this.triggerEffect(map, sensor, effect, x, y, CELL_ANY)
    }
    this.processRotation()
  }
}
