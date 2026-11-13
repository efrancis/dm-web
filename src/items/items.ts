import { ARMOUR_INFO, CHARGE_COUNT_TO_TORCH_TYPE, JUNK_WEIGHTS, OBJECT_INFO, OBJECT_NAMES, WEAPON_INFO } from '../data/tables.ts'

/**
 * Objects (DUNGEON.C / OBJECT.C): weapons, armour, scrolls, potions,
 * chests and junk. An item is identified like a DM THING by its thing
 * type and its type within it (WEAPON.Type, ARMOUR.Type, POTION.Type,
 * CONTAINER.Type, JUNK.Type; scrolls have no type).
 */

/** DEFS.H C05_THING_TYPE_WEAPON .. C10_THING_TYPE_JUNK. */
export const ThingType = { Weapon: 5, Armour: 6, Scroll: 7, Potion: 8, Container: 9, Junk: 10 } as const
export type ThingType = (typeof ThingType)[keyof typeof ThingType]

export interface Item {
  readonly thingType: ThingType
  /** Changes only for potions: drunk, or filled by a spell or at a fountain. */
  type: number
  /**
   * WEAPON.ChargeCount (0-15) / JUNK.ChargeCount (0-3). Absent = 0. A
   * torch's light power, which burns down (F0338); 1 while an Illumulet or
   * Jewel Symal is worn at the neck (F0300 / F0301).
   */
  chargeCount?: number
  /** WEAPON.Cursed / ARMOUR.Cursed: from the dungeon file, or dropped by an Animated Armour (F0186). */
  cursed?: boolean
  /** WEAPON.Poisoned (only from the dungeon file). */
  poisoned?: boolean
  /** WEAPON.Broken / ARMOUR.Broken (only from the dungeon file). */
  broken?: boolean
  /** WEAPON.Lit: only for torches, set while held in a hand (F0300 / F0301). */
  lit?: boolean
  /** POTION.Power (0-255): how strong a potion is, 40 per power rune (F0412). Absent = 0. */
  power?: number
  /**
   * DoNotDiscard: F0165 never recycles the object. Set on every object of
   * the dungeon file, cleared when a torch burns out (F0338); objects made
   * during the game start without it (F0166 clears new things).
   */
  doNotDiscard?: boolean
  /** A scroll's text (its TEXT, F0168 with C2_TEXT_TYPE_SCROLL): lines separated by '\n'. */
  readonly text?: string
  /** SCROLL.Closed: rolled up, except while in a champion's action hand (F0300 / F0301). */
  closed?: boolean
  /** CONTAINER.Slot: a chest's objects, first first. While the chest is open its slots hold them (items/chest.ts). */
  contents?: Item[]
}

/** DEFS.H weapon types used so far. */
export const WeaponType = { Torch: 2, Dagger: 8, Falchion: 9, Sword: 10, SamuraiSword: 13, Axe: 18, Club: 23, Arrow: 27, Slayer: 28, Rock: 30, PoisonDart: 31, ThrowingStar: 32 } as const
/** C25_JUNK_BOULDER. */
const JUNK_BOULDER = 25

/**
 * F0167_DUNGEON_GetObjectForProjectileLauncherOrObjectGenerator's choice
 * for a launcher's object type (C054 rock, C128 boulder, C051 arrow, C052
 * Slayer, C055 poison dart, C056 throwing star, C032 dagger, C004-C007
 * torch); null for any other type. BUG0_65: a torch made so is unlit and
 * has no charges.
 */
export function launcherObject(type: number): Item | null {
  if (type >= ICON_TORCH_UNLIT && type <= ICON_TORCH_LIT) return weapon(WeaponType.Torch)
  switch (type) {
    case 54:
      return weapon(WeaponType.Rock)
    case 128:
      return { thingType: ThingType.Junk, type: JUNK_BOULDER }
    case 51:
      return weapon(WeaponType.Arrow)
    case 52:
      return weapon(WeaponType.Slayer)
    case 55:
      return weapon(WeaponType.PoisonDart)
    case 56:
      return weapon(WeaponType.ThrowingStar)
    case 32:
      return weapon(WeaponType.Dagger)
    default:
      return null
  }
}

/** C000 / C001 / C002 / C023 / C069 / C127_OBJECT_INFO_INDEX_FIRST_*. */
const SCROLL_INFO_INDEX = 0
const FIRST_CONTAINER_INFO_INDEX = 1
const FIRST_POTION_INFO_INDEX = 2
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
    case ThingType.Potion:
      return FIRST_POTION_INFO_INDEX + item.type
    case ThingType.Junk:
      return FIRST_JUNK_INFO_INDEX + item.type
    case ThingType.Scroll:
      return SCROLL_INFO_INDEX
    case ThingType.Container:
      return FIRST_CONTAINER_INFO_INDEX + item.type
  }
}

/** The item for an object info index, as F0186 decodes fixed possessions. */
export function itemFromObjectInfoIndex(index: number): Item {
  if (index >= FIRST_JUNK_INFO_INDEX) return { thingType: ThingType.Junk, type: index - FIRST_JUNK_INFO_INDEX }
  if (index >= FIRST_ARMOUR_INFO_INDEX) return { thingType: ThingType.Armour, type: index - FIRST_ARMOUR_INFO_INDEX }
  if (index >= FIRST_WEAPON_INFO_INDEX) return { thingType: ThingType.Weapon, type: index - FIRST_WEAPON_INFO_INDEX }
  if (index >= FIRST_POTION_INFO_INDEX) return { thingType: ThingType.Potion, type: index - FIRST_POTION_INFO_INDEX }
  if (index === SCROLL_INFO_INDEX) return { thingType: ThingType.Scroll, type: 0, text: '', closed: true }
  return { thingType: ThingType.Container, type: index - FIRST_CONTAINER_INFO_INDEX, contents: [] }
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

/** C000_ICON_JUNK_COMPASS_NORTH .. C003_ICON_JUNK_COMPASS_WEST: + the party direction. */
export const ICON_COMPASS_NORTH = 0
export const ICON_COMPASS_WEST = 3

/** G0308_i_PartyDirection, which the compass shows: set once by the game. */
let compassParty: { readonly direction: number } = { direction: 0 }
export function setCompassParty(party: { readonly direction: number }): void {
  compassParty = party
}

/** C030_ICON_SCROLL_SCROLL_OPEN: + 1 for a closed scroll. */
export const ICON_SCROLL_OPEN = 30
/** C144_ICON_CONTAINER_CHEST_CLOSED: + 1 is the open chest. */
export const ICON_CHEST_CLOSED = 144

/** C004_ICON_WEAPON_TORCH_UNLIT .. C007_ICON_WEAPON_TORCH_LIT. */
export const ICON_TORCH_UNLIT = 4
export const ICON_TORCH_LIT = 7
/** C008_ICON_JUNK_WATER (an empty waterskin), C009_ICON_JUNK_WATERSKIN (a full one), C010_ICON_JUNK_JEWEL_SYMAL_UNEQUIPPED, C012_ICON_JUNK_ILLUMULET_UNEQUIPPED: the next icon is the full / worn one. */
export const ICON_WATER = 8
export const ICON_WATERSKIN = 9
export const ICON_JEWEL_SYMAL_UNEQUIPPED = 10
export const ICON_ILLUMULET_UNEQUIPPED = 12
/** C014 Flamitt, C016 Eye of Time, C018 Stormring, C020 Staff of Claws, C023 Bolt Blade / Storm, C025 Fury / Ra Blade: _EMPTY, the next icon is charged. */
const ICONS_EMPTY_CHARGED_WEAPON: readonly number[] = [14, 16, 18, 20, 23, 25]

/** Whether F0032 gives one of the torch types (as F0337, F0338 and F0300 / F0301 test it). */
export const isTorch = (item: Item | null): item is Item => {
  if (!item) return false
  const type = objectType(item)
  return type >= ICON_TORCH_UNLIT && type <= ICON_TORCH_LIT
}

/**
 * F0033_OBJECT_GetIconIndex: a lit torch shows how much it has burnt, a
 * full waterskin, a worn Illumulet or Jewel Symal, a charged weapon and a
 * closed scroll have their own icon, and the compass points where the
 * party faces.
 */
export function iconIndex(item: Item): number {
  const icon = objectInfo(item).iconIndex
  const charges = item.chargeCount ?? 0
  if (icon === ICON_COMPASS_NORTH) return icon + compassParty.direction
  if (icon === ICON_TORCH_UNLIT) return item.lit ? icon + CHARGE_COUNT_TO_TORCH_TYPE[charges] : icon
  if (icon === ICON_WATER || icon === ICON_JEWEL_SYMAL_UNEQUIPPED || icon === ICON_ILLUMULET_UNEQUIPPED) return charges ? icon + 1 : icon
  if (ICONS_EMPTY_CHARGED_WEAPON.includes(icon)) return charges ? icon + 1 : icon
  if (icon === ICON_SCROLL_OPEN) return item.closed ? icon + 1 : icon
  return icon
}

/** G0352_apc_ObjectNames. */
export const itemName = (item: Item) => OBJECT_NAMES[iconIndex(item)]

/** DEFS.H potion types (POTION.Type) with effects in 3.6. */
export const PotionType = {
  Ven: 3,
  Ros: 6,
  Ku: 7,
  Dane: 8,
  Neta: 9,
  Antivenin: 10,
  Mon: 11,
  Ya: 12,
  Ee: 13,
  Vi: 14,
  WaterFlask: 15,
  FulBomb: 19,
  EmptyFlask: 20,
} as const

/** C01_JUNK_WATERSKIN. */
const JUNK_WATERSKIN = 1

/** C05_JUNK_BONES: the bones a dead champion leaves (F0319); JUNK.ChargeCount is the champion's index. */
export const JUNK_CHAMPION_BONES = 5
/** C147_ICON_JUNK_CHAMPION_BONES. */
export const ICON_CHAMPION_BONES = 147

export const isChampionBones = (item: Item | null): item is Item => item !== null && iconIndex(item) === ICON_CHAMPION_BONES

/**
 * The name F0034_OBJECT_DrawLeaderHandObjectName shows for an object in
 * hand: a champion's bones are named after them. BUG7_00: the English
 * name has no space between the champion's name and BONES.
 */
export function leaderHandObjectName(item: Item, championNames: readonly string[]): string {
  return isChampionBones(item) ? `${championNames[item.chargeCount ?? 0]}${itemName(item)}` : itemName(item)
}

/** The name F0342_INVENTORY_DrawPanel_Object writes in the object description panel (here with the space). */
export function panelObjectName(item: Item, championNames: readonly string[]): string {
  return isChampionBones(item) ? `${championNames[item.chargeCount ?? 0]} ${itemName(item)}` : itemName(item)
}

export const weaponInfo = (item: Item) => (item.thingType === ThingType.Weapon ? WEAPON_INFO[item.type] : undefined)

/** Port of F0140_DUNGEON_GetObjectWeight, in tenths of a kilo. */
export function itemWeight(item: Item | null): number {
  if (!item) return 0
  switch (item.thingType) {
    case ThingType.Weapon:
      return WEAPON_INFO[item.type].weight
    case ThingType.Armour:
      return ARMOUR_INFO[item.type].weight
    case ThingType.Potion:
      // A potion weighs 0.3 kg, an empty flask 0.1 kg.
      return item.type === PotionType.EmptyFlask ? 1 : 3
    case ThingType.Junk:
      // Water weighs 0.2 kg per charge.
      return JUNK_WEIGHTS[item.type] + (item.type === JUNK_WATERSKIN ? (item.chargeCount ?? 0) << 1 : 0)
    case ThingType.Scroll:
      return 1
    case ThingType.Container:
      // A chest weighs 5 kg with what is in it.
      return 50 + (item.contents ?? []).reduce((weight, content) => weight + itemWeight(content), 0)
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

  /** Empty every square (before loading a saved game). */
  clear(): void {
    this.bySquare.clear()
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
