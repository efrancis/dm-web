import type { EventType, TimelineEvent } from '../core/timeline.ts'
import type { Direction } from '../dungeon/party.ts'
import { LIGHT_POWER_TO_LIGHT_AMOUNT } from '../data/tables.ts'
import { isPartyResting } from './rest.ts'
import { closeChest, getOpenChest } from '../items/chest.ts'
import { ICON_ILLUMULET_UNEQUIPPED, ICON_JEWEL_SYMAL_UNEQUIPPED, type Item, ThingType, isTorch, objectType } from '../items/items.ts'

/**
 * Champion record: the gameplay subset of ReDMCSB's CHAMPION struct (DEFS.H).
 * Values use DM's internal units, so formulas can be ported unchanged.
 */
export interface Champion {
  /** Up to 7 characters. */
  name: string
  /** Up to 19 characters; shown after the name on the inventory screen. */
  title: string
  /** MASK0x0010_MALE in CHAMPION.Attributes. */
  gender: Gender
  /** Index into graphic #26 (CHAMPION_PORTRAITS), as set by the mirror's sensor. */
  portraitIndex: number
  /** Absolute cell in the party square: 0 NW, 1 NE, 2 SE, 3 SW. */
  cell: number
  /** Facing, used for the champion icon at the top right. */
  direction: Direction
  currentHealth: number
  maximumHealth: number
  /** In tenths: the UI shows stamina / 10 (F0290). */
  currentStamina: number
  maximumStamina: number
  currentMana: number
  maximumMana: number
  /** Range -1024..2047. Below 0 the panel bar turns yellow, below -512 red (F0344). */
  food: number
  water: number
  /** Indexed by Statistic. */
  statistics: StatisticValue[]
  /** Experience per skill, indexed by Skill (0-3 base classes, 4-19 hidden skills). */
  skillExperience: number[]
  /** Bit n set = the body part of slot n (0-5: hands, head, torso, legs, feet) is wounded. */
  wounds: number
  /** Indexed by Slot: the object in each, if any (only the hands are used so far). */
  slots: (Item | null)[]
  /**
   * CHAMPION.Symbols: runes keyed so far (0-23, see magic/runes.ts), power
   * rune first. At most 4.
   */
  symbols: number[]
  /**
   * CHAMPION.SymbolStep (0-3): which set of 6 runes the spell area offers.
   * Normally symbols.length, but it wraps to 0 after the fourth rune.
   */
  symbolStep: number
  /** CHAMPION.Load, in tenths of a kilo: the weight of everything carried (see equip()). */
  load: number
  /** CHAMPION.Skills[].TemporaryExperience: recent practice, which counts toward skill levels and fades (F0331). */
  temporaryExperience: number[]
  /** G2016_ai_SkillRecentlyUpgraded: base skills that gained a level since the champion's skills were last looked at. */
  skillRecentlyUpgraded: boolean[]
  /** CHAMPION.ActionDefense: defense added by the action being recovered from (e.g. Parry). */
  actionDefense: number
  /** CHAMPION.ShieldDefense: defense from Ya potions, until their C72 events take it back (F0349). */
  shieldDefense: number
  /** CHAMPION.PoisonEventCount: the champion's pending C75 events; poisoned while not 0 (F0322). */
  poisonEventCount: number
  /** CHAMPION.ActionIndex: the last action performed, until its cooldown ends (C0xFF_ACTION_NONE). */
  actionIndex: number
  /**
   * MASK0x0008_DISABLE_ACTION: the champion is recovering from an action or
   * spell and their action hand can't be used (its icon is shaded).
   */
  actionDisabled: boolean
  /** CHAMPION.EnableActionEventIndex: the C11 event that ends the cooldown. */
  enableActionEvent: TimelineEvent<typeof EventType.EnableChampionAction> | null
  /** The damage F0623 shows on the status box (0: none), until its C12 event (CHAMPION.HideDamageReceivedEventIndex). */
  damageShown: number
  hideDamageReceivedEvent: TimelineEvent<typeof EventType.HideDamageReceived> | null
  /** G0409_ai_ChampionPendingDamage: damage to apply at the end of the tick (F0320). */
  pendingDamage: number
  /** G0410_ai_ChampionPendingWounds: wound bits to add at the end of the tick. */
  pendingWounds: number
  /** CHAMPION.MaximumDamageReceived this tick, and where the blow came from: the champion turns that way (F0390). */
  maximumDamageReceived: number
  directionMaximumDamageReceived: Direction
}

export type Gender = 'male' | 'female'

/** CHAMPION.Statistics[i] = { C0_MAXIMUM, C1_CURRENT, C2_MINIMUM }. */
export interface StatisticValue {
  maximum: number
  current: number
  minimum: number
}

/** DEFS.H C0_STATISTIC_LUCK .. C6_STATISTIC_ANTIFIRE. */
export const Statistic = {
  Luck: 0,
  Strength: 1,
  Dexterity: 2,
  Wisdom: 3,
  Vitality: 4,
  AntiMagic: 5,
  AntiFire: 6,
} as const
export type Statistic = (typeof Statistic)[keyof typeof Statistic]

/** DEFS.H C00_SKILL_FIGHTER .. C03_SKILL_WIZARD (4-19 are hidden sub-skills). */
export const Skill = { Fighter: 0, Ninja: 1, Priest: 2, Wizard: 3 } as const

/**
 * Port of F0303_CHAMPION_GetSkillLevel, without object modifiers (the
 * Firestaff, pendants, ...). Temporary experience counts unless
 * `ignoreTemporaryExperience`. A hidden skill (4-19) averages its experience
 * with its base class; level 1 below 500, +1 per doubling. While the party
 * rests every skill is level 1.
 */
export function getSkillLevel(champion: Champion, skill: number, ignoreTemporaryExperience = false): number {
  if (isPartyResting()) return 1
  const total = (s: number) => champion.skillExperience[s] + (ignoreTemporaryExperience ? 0 : champion.temporaryExperience[s])
  let experience = total(skill)
  if (skill > Skill.Wizard) {
    experience = (experience + total((skill - 4) >> 2)) >> 1
  }
  let level = 1
  while (experience >= 500) {
    experience >>= 1
    level++
  }
  return level
}

/** DEFS.H C00_SLOT_READY_HAND .. C29_SLOT_BACKPACK_LINE1_9. */
export const Slot = {
  ReadyHand: 0,
  ActionHand: 1,
  Head: 2,
  Torso: 3,
  Legs: 4,
  Feet: 5,
  Pouch2: 6,
  QuiverLine2_1: 7,
  QuiverLine1_2: 8,
  QuiverLine2_2: 9,
  Neck: 10,
  Pouch1: 11,
  QuiverLine1_1: 12,
  BackpackLine1_1: 13,
  BackpackLine2_2: 14,
  BackpackLine2_3: 15,
  BackpackLine2_4: 16,
  BackpackLine2_5: 17,
  BackpackLine2_6: 18,
  BackpackLine2_7: 19,
  BackpackLine2_8: 20,
  BackpackLine2_9: 21,
  BackpackLine1_2: 22,
  BackpackLine1_3: 23,
  BackpackLine1_4: 24,
  BackpackLine1_5: 25,
  BackpackLine1_6: 26,
  BackpackLine1_7: 27,
  BackpackLine1_8: 28,
  BackpackLine1_9: 29,
} as const
export type Slot = (typeof Slot)[keyof typeof Slot]
export const SLOT_COUNT = 30

/** F0279_CHAMPION_GetDecodedValue: base-16 digits written as 'A'-'P'. */
function decodeValue(s: string): number {
  let v = 0
  for (const ch of s) v = (v << 4) + (ch.charCodeAt(0) - 65)
  return v
}

export interface MirrorPlacement {
  portraitIndex: number
  cell: number
  direction: Direction
  food: number
  water: number
}

/**
 * Build a champion from a Hall of Champions mirror record, as
 * F0280_CHAMPION_AddCandidateChampionToParty decodes it. Fields are separated
 * by '|' (the decoded text's line breaks):
 *
 *   NAME|TITLE1|TITLE2|G|hhhhssssmmmm|LLSSDDWWVVAAFF|16 skill levels
 *
 * hhhh/ssss/mmmm = health, stamina (tenths), mana; then 7 statistics of 2
 * digits each; then one level per hidden skill (experience = 125 << level).
 * In the game food and water start at 1500 + random(256).
 */
/** G0039 light amount an Illumulet worn at the neck adds to the party's magical light (light power 2). */
const ILLUMULET_LIGHT_AMOUNT = LIGHT_POWER_TO_LIGHT_AMOUNT[2]

/**
 * Put an item in a slot (or empty it), keeping CHAMPION.Load up to date,
 * with what F0300 / F0301 do to the objects: a torch goes out when it
 * leaves a hand and is lit when put in one; a scroll unrolls in the action
 * hand and rolls up when it leaves it, and an open chest leaving the action
 * hand is closed; an Illumulet or Jewel Symal
 * gets charge 1 while worn at the neck (its "equipped" icon), 0 when taken
 * off. Returns the change in the party's magical light amount (an
 * Illumulet put on or taken off), for the caller to add to
 * Party.magicalLightAmount; 0 for every slot but the neck.
 */
export function equip(champion: Champion, slot: number, item: Item | null, weight: (item: Item | null) => number): number {
  const previous = champion.slots[slot]
  // F0300 closes an open chest leaving the action hand before taking its weight: its list is up to date again.
  if (slot === Slot.ActionHand && previous && previous === getOpenChest()) closeChest()
  champion.load += weight(item) - weight(previous)
  champion.slots[slot] = item
  if (slot <= Slot.ActionHand) {
    if (previous && isTorch(previous)) previous.lit = false
    if (item && isTorch(item)) item.lit = true
    if (slot === Slot.ActionHand) {
      if (previous?.thingType === ThingType.Scroll) previous.closed = true
      if (item?.thingType === ThingType.Scroll) item.closed = false
    }
    return 0
  }
  if (slot !== Slot.Neck) return 0
  let lightChange = 0
  if (previous && isWornAtNeck(previous)) {
    previous.chargeCount = 0
    if (objectType(previous) === ICON_ILLUMULET_UNEQUIPPED) lightChange -= ILLUMULET_LIGHT_AMOUNT
  }
  if (item && isWornAtNeck(item)) {
    item.chargeCount = 1
    if (objectType(item) === ICON_ILLUMULET_UNEQUIPPED) lightChange += ILLUMULET_LIGHT_AMOUNT
  }
  return lightChange
}

/** The objects F0300 / F0301 change at the neck: Illumulet and Jewel Symal. */
const isWornAtNeck = (item: Item) => objectType(item) === ICON_ILLUMULET_UNEQUIPPED || objectType(item) === ICON_JEWEL_SYMAL_UNEQUIPPED

export function championFromMirrorText(text: string, placement: MirrorPlacement): Champion {
  const [name, title1, title2, gender, vitals, stats, skills] = text.split('|')
  const statistics = Array.from({ length: 7 }, (_, i) => {
    // F0280: every statistic is at least 30 and has a minimum of 30.
    const value = Math.max(30, decodeValue(stats.slice(i * 2, i * 2 + 2)))
    return { maximum: value, current: value, minimum: 30 }
  })
  const skillExperience = new Array<number>(20).fill(0)
  for (let i = 0; i < 16; i++) {
    const level = skills.charCodeAt(i) - 65
    if (level > 0) skillExperience[4 + i] = 125 << level
  }
  // Each base class is the sum of its four hidden skills (4-7, 8-11, ...).
  for (let base = 0; base < 4; base++) {
    for (let k = 0; k < 4; k++) skillExperience[base] += skillExperience[(base + 1) * 4 + k]
  }
  const health = decodeValue(vitals.slice(0, 4))
  const stamina = decodeValue(vitals.slice(4, 8))
  const mana = decodeValue(vitals.slice(8, 12))
  return {
    name,
    title: title1 + title2,
    gender: gender === 'M' ? 'male' : 'female',
    portraitIndex: placement.portraitIndex,
    cell: placement.cell,
    direction: placement.direction,
    currentHealth: health,
    maximumHealth: health,
    currentStamina: stamina,
    maximumStamina: stamina,
    currentMana: mana,
    maximumMana: mana,
    food: placement.food,
    water: placement.water,
    statistics,
    skillExperience,
    wounds: 0,
    slots: new Array<Item | null>(SLOT_COUNT).fill(null),
    symbols: [],
    symbolStep: 0,
    load: 0,
    temporaryExperience: new Array<number>(20).fill(0),
    skillRecentlyUpgraded: [false, false, false, false],
    actionDefense: 0,
    shieldDefense: 0,
    poisonEventCount: 0,
    actionIndex: 255,
    actionDisabled: false,
    enableActionEvent: null,
    damageShown: 0,
    hideDamageReceivedEvent: null,
    pendingDamage: 0,
    pendingWounds: 0,
    maximumDamageReceived: 0,
    directionMaximumDamageReceived: placement.direction,
  }
}
