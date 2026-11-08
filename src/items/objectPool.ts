import type { DungeonDat } from '../dungeon/DungeonLoader.ts'
import { type Dungeon, getSensors } from '../dungeon/mockMap.ts'
import type { Party } from '../dungeon/party.ts'
import { SensorType } from '../dungeon/sensors.ts'
import { ThingType } from './items.ts'

/**
 * The fixed number of objects of each type (DUNGEON.C F0165 / F0166). The
 * game keeps its things in one array per thing type, sized when a new game
 * loads (LOADSAVE.C F0434: the dungeon file's records plus
 * G0236_auc_Graphic559_AdditionalThingCounts, at most 1024). A new object
 * takes an unused record; when there is none, F0165 recycles an object
 * left far from the party. dm-web's objects are plain values, so only the
 * counts are kept: how many records of each type are still unused.
 */

/**
 * The object types the game creates records for during play (scrolls and
 * chests are never made, so their records don't matter).
 */
type PooledThingType = typeof ThingType.Weapon | typeof ThingType.Armour | typeof ThingType.Potion | typeof ThingType.Junk
const isPooled = (thingType: ThingType): thingType is PooledThingType => (OBJECT_THING_TYPES as readonly ThingType[]).includes(thingType)

/** G0236_auc_Graphic559_AdditionalThingCounts for those types. */
const ADDITIONAL_THING_COUNTS: Record<PooledThingType, number> = { [ThingType.Weapon]: 100, [ThingType.Armour]: 120, [ThingType.Potion]: 5, [ThingType.Junk]: 140 }
/** F0434: no thing type has more than 1024 records (768 for explosions). */
const MAXIMUM_THING_COUNT = 1024
/** F0166: 3 JUNK records are always kept for the bones of dead champions. */
const RESERVED_FOR_BONES = 3
/** C0xFFFF_THING_NONE in a record's Next: the record is unused. */
const THING_NONE = 0xffff
/** F0165: on the party's map, squares closer than this on both axes are never searched (so no object visibly disappears). */
const PARTY_SAFE_DISTANCE = 5

const OBJECT_THING_TYPES: readonly PooledThingType[] = [ThingType.Weapon, ThingType.Armour, ThingType.Potion, ThingType.Junk]

export interface ObjectPoolSnapshot {
  readonly unused: Readonly<Record<PooledThingType, number>>
  readonly lastDiscardedThingMapIndex: Readonly<Record<PooledThingType, number>>
}

export class ObjectPool {
  /** Unused records per thing type. */
  private readonly unused: Record<PooledThingType, number>
  /** G0294_auc_LastDiscardedThingMapIndex: where F0165 starts looking next time. */
  private readonly lastDiscardedThingMapIndex: Record<PooledThingType, number> = { [ThingType.Weapon]: 0, [ThingType.Armour]: 0, [ThingType.Potion]: 0, [ThingType.Junk]: 0 }

  private constructor(unused: Record<PooledThingType, number>) {
    this.unused = unused
  }

  /** A new game's pool (F0434): the file's unused records plus the additional ones. */
  static fromDungeonDat(dat: DungeonDat): ObjectPool {
    const next: Record<PooledThingType, readonly number[]> = {
      [ThingType.Weapon]: dat.things.next[ThingType.Weapon],
      [ThingType.Armour]: dat.things.next[ThingType.Armour],
      [ThingType.Potion]: dat.things.next[ThingType.Potion],
      [ThingType.Junk]: dat.things.next[ThingType.Junk],
    }
    const unused = {} as Record<PooledThingType, number>
    for (const type of OBJECT_THING_TYPES) {
      const records = next[type].length
      const used = next[type].filter((n) => n !== THING_NONE).length
      unused[type] = Math.min(MAXIMUM_THING_COUNT, records + ADDITIONAL_THING_COUNTS[type]) - used
    }
    return new ObjectPool(unused)
  }

  /** For the hand-made test levels: never runs out. */
  static unlimited(): ObjectPool {
    return new ObjectPool({ [ThingType.Weapon]: Infinity, [ThingType.Armour]: Infinity, [ThingType.Potion]: Infinity, [ThingType.Junk]: Infinity })
  }

  /**
   * Port of F0166_DUNGEON_GetUnusedThing for objects: take a record for a
   * new object of `thingType`. With none left, F0165 frees one by removing
   * an object from the floor somewhere. Returns false when that fails too:
   * the object isn't created. `championBones` (MASK0x8000_CHAMPION_BONES):
   * a dead champion's bones may take the junk records kept for them.
   */
  getUnusedThing(thingType: ThingType, dungeon: Dungeon, party: Party, championBones = false): boolean {
    // Scrolls and chests are never created in 3.6's dungeon (fixed possessions and object generators make other objects).
    if (!isPooled(thingType)) return true
    const reserved = thingType === ThingType.Junk && !championBones ? RESERVED_FOR_BONES : 0
    if (this.unused[thingType] > reserved) {
      this.unused[thingType]--
      return true
    }
    return this.discardThing(thingType, dungeon, party)
  }

  /** For saving: the unused record counts and where F0165 looks next. */
  snapshot(): ObjectPoolSnapshot {
    return { unused: { ...this.unused }, lastDiscardedThingMapIndex: { ...this.lastDiscardedThingMapIndex } }
  }

  restore(snapshot: ObjectPoolSnapshot): void {
    Object.assign(this.unused, snapshot.unused)
    Object.assign(this.lastDiscardedThingMapIndex, snapshot.lastDiscardedThingMapIndex)
  }

  /** An object leaves the dungeon for good and its record is unused again (Next = C0xFFFF_THING_NONE). */
  releaseThing(thingType: ThingType): void {
    if (isPooled(thingType)) this.unused[thingType]++
  }

  /**
   * Port of F0165_DUNGEON_GetDiscardedThing for objects: starting with the
   * map searched last time (the next one if that is the party's), look at
   * every square column by column for the first object of the type without
   * DoNotDiscard, and remove it. Squares near the party are skipped, as are
   * squares with an enabled sensor (3.6 stops at the sensor in the thing
   * list; dm-web keeps sensors apart from objects, which in a thing list come
   * after them unless the dungeon file put them first). The party's map is
   * searched last.
   */
  private discardThing(thingType: PooledThingType, dungeon: Dungeon, party: Party): boolean {
    const mapCount = dungeon.maps.length
    let mapIndex = this.lastDiscardedThingMapIndex[thingType]
    if (mapIndex === party.mapIndex && ++mapIndex >= mapCount) mapIndex = 0
    const firstMapIndex = mapIndex
    for (;;) {
      const map = dungeon.maps[mapIndex]
      for (let x = 0; x < map.width; x++) {
        for (let y = 0; y < map.height; y++) {
          if (mapIndex === party.mapIndex && Math.abs(x - party.x) <= PARTY_SAFE_DISTANCE && Math.abs(y - party.y) <= PARTY_SAFE_DISTANCE) continue
          if (getSensors(map, x, y).some((sensor) => sensor.type !== SensorType.Disabled)) continue
          const discarded = map.floorItems.at(x, y).find((f) => f.item.thingType === thingType && !f.item.doNotDiscard)
          if (!discarded) continue
          map.floorItems.remove(x, y, discarded.item)
          this.lastDiscardedThingMapIndex[thingType] = mapIndex
          return true
        }
      }
      if (mapIndex === party.mapIndex || mapCount <= 1) {
        this.lastDiscardedThingMapIndex[thingType] = mapIndex
        return false
      }
      do {
        if (++mapIndex >= mapCount) mapIndex = 0
      } while (mapIndex === party.mapIndex)
      if (mapIndex === firstMapIndex) mapIndex = party.mapIndex
    }
  }
}
