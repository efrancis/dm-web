import { ARMOUR_INFO, CHARGE_COUNT_TO_TORCH_TYPE, JUNK_WEIGHTS, OBJECT_INFO, OBJECT_NAMES, WEAPON_INFO } from '../data/tables.ts'

/**
 * Objects (DUNGEON.C / OBJECT.C): weapons, armour and junk so far. An item
 * is identified like a DM THING by its thing type and its type within it
 * (WEAPON.Type, ARMOUR.Type, JUNK.Type).
 */

/** DEFS.H C05_THING_TYPE_WEAPON, C06_THING_TYPE_ARMOUR, C10_THING_TYPE_JUNK. */
export const ThingType = { Weapon: 5, Armour: 6, Junk: 10 } as const
export type ThingType = (typeof ThingType)[keyof typeof ThingType]

export interface Item {
  readonly thingType: ThingType
  readonly type: number
  /** WEAPON.ChargeCount (0-15): for a torch, its light power; burns down (F0338). Absent = 0. */
  chargeCount?: number
  /** WEAPON.Lit: only for torches, set while held in a hand (F0300 / F0301). */
  lit?: boolean
}

/** DEFS.H weapon types used so far. */
export const WeaponType = { Torch: 2, Dagger: 8, Falchion: 9, Sword: 10, SamuraiSword: 13, Axe: 18, Club: 23 } as const

/** C023 / C069 / C127_OBJECT_INFO_INDEX_FIRST_*. */
const FIRST_WEAPON_INFO_INDEX = 23
const FIRST_ARMOUR_INFO_INDEX = 69
const FIRST_JUNK_INFO_INDEX = 127

export const weapon = (type: number): Item => ({ thingType: ThingType.Weapon, type })

/** Port of F0141_DUNGEON_GetObjectInfoIndex. */
export function objectInfoIndex(item: Item): number {
  switch (item.thingType) {
    case ThingType.Weapon:
      return FIRST_WEAPON_INFO_INDEX + item.type
    case ThingType.Armour:
      return FIRST_ARMOUR_INFO_INDEX + item.type
    case ThingType.Junk:
      return FIRST_JUNK_INFO_INDEX + item.type
  }
}

/** The item for an object info index, as F0186 decodes fixed possessions. */
export function itemFromObjectInfoIndex(index: number): Item {
  if (index >= FIRST_JUNK_INFO_INDEX) return { thingType: ThingType.Junk, type: index - FIRST_JUNK_INFO_INDEX }
  if (index >= FIRST_ARMOUR_INFO_INDEX) return { thingType: ThingType.Armour, type: index - FIRST_ARMOUR_INFO_INDEX }
  return { thingType: ThingType.Weapon, type: index - FIRST_WEAPON_INFO_INDEX }
}

export const objectInfo = (item: Item) => OBJECT_INFO[objectInfoIndex(item)]

/** F0032_OBJECT_GetType: OBJECT_INFO.Type, the type sensors and keyholes check. */
export const objectType = (item: Item) => objectInfo(item).iconIndex

/** A new object of an object type, as F0167 creates for object generators (null for types that aren't weapons, armour or junk). */
export function itemFromObjectType(type: number): Item | null {
  for (let index = FIRST_WEAPON_INFO_INDEX; index < OBJECT_INFO.length; index++) {
    if (OBJECT_INFO[index].iconIndex === type) return itemFromObjectInfoIndex(index)
  }
  return null
}

/** C004_ICON_WEAPON_TORCH_UNLIT .. C007_ICON_WEAPON_TORCH_LIT. */
const ICON_TORCH_UNLIT = 4
const ICON_TORCH_LIT = 7

/** Whether F0032 gives one of the torch types (as F0337, F0338 and F0300 / F0301 test it). */
export const isTorch = (item: Item | null): item is Item => {
  if (!item) return false
  const type = objectType(item)
  return type >= ICON_TORCH_UNLIT && type <= ICON_TORCH_LIT
}

/** F0033_OBJECT_GetIconIndex: a lit torch shows how much it has burnt (other charged variants don't exist yet). */
export function iconIndex(item: Item): number {
  const icon = objectInfo(item).iconIndex
  if (icon === ICON_TORCH_UNLIT && item.lit) return icon + CHARGE_COUNT_TO_TORCH_TYPE[item.chargeCount ?? 0]
  return icon
}

/** G0352_apc_ObjectNames. */
export const itemName = (item: Item) => OBJECT_NAMES[iconIndex(item)]

export const weaponInfo = (item: Item) => (item.thingType === ThingType.Weapon ? WEAPON_INFO[item.type] : undefined)

/** Port of F0140_DUNGEON_GetObjectWeight, in tenths of a kilo. */
export function itemWeight(item: Item | null): number {
  if (!item) return 0
  switch (item.thingType) {
    case ThingType.Weapon:
      return WEAPON_INFO[item.type].weight
    case ThingType.Armour:
      return ARMOUR_INFO[item.type].weight
    case ThingType.Junk:
      return JUNK_WEIGHTS[item.type]
  }
}

/** An object lying on the floor of a square, in one of its four cells. */
export interface FloorItem {
  readonly item: Item
  readonly cell: number
}

/** Objects on the floor, by square (the object part of a square's thing list). */
export class FloorItems {
  private readonly bySquare = new Map<string, FloorItem[]>()

  at(x: number, y: number): readonly FloorItem[] {
    return this.bySquare.get(`${x},${y}`) ?? []
  }

  /** F0267_MOVE_GetMoveResult_CPSCE for an object dropped onto a square: it goes on top of the pile. */
  add(x: number, y: number, cell: number, item: Item): void {
    const key = `${x},${y}`
    const list = this.bySquare.get(key) ?? []
    list.push({ item, cell })
    this.bySquare.set(key, list)
  }

  /** Take a given object off a square. */
  remove(x: number, y: number, item: Item): void {
    const list = this.bySquare.get(`${x},${y}`)
    const index = list?.findIndex((f) => f.item === item) ?? -1
    if (index >= 0) list!.splice(index, 1)
  }

  /** Take the top object of a cell's pile (the last one dropped there), if any. */
  removeTop(x: number, y: number, cell: number): Item | null {
    const list = this.bySquare.get(`${x},${y}`)
    if (!list) return null
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].cell === cell) return list.splice(i, 1)[0].item
    }
    return null
  }

  *all(): Iterable<{ x: number; y: number } & FloorItem> {
    for (const [key, list] of this.bySquare) {
      const [x, y] = key.split(',').map(Number)
      for (const floorItem of list) yield { x, y, ...floorItem }
    }
  }
}
