import { random, scaledProduct } from '../core/random.ts'
import { ARMOUR_INFO } from '../data/tables.ts'
import { type Item, ThingType, itemWeight, weaponInfo } from '../items/items.ts'
import { isPartyResting } from './rest.ts'
import { type Champion, Slot, Statistic, getSkillLevel } from './champion.ts'

/**
 * Champion statistics as the game uses them in combat and movement
 * (CHAMPION.C F0306-F0313), ported from Dungeon Master for Amiga 3.6.
 */

/** Port of F0306_CHAMPION_GetStaminaAdjustedValue: below half stamina, values shrink towards half. */
export function staminaAdjustedValue(champion: Champion, value: number): number {
  const halfMaximumStamina = champion.maximumStamina >> 1
  if (champion.currentStamina < halfMaximumStamina) {
    value >>= 1
    return value + Math.trunc((value * champion.currentStamina) / halfMaximumStamina)
  }
  return value
}

/** Port of F0309_CHAMPION_GetMaximumLoad (without Elven Boots), rounded up to a multiple of 10. */
export function getMaximumLoad(champion: Champion): number {
  let maximumLoad = staminaAdjustedValue(champion, (champion.statistics[Statistic.Strength].current << 3) + 100)
  if (champion.wounds) {
    maximumLoad -= maximumLoad >> (champion.wounds & (1 << Slot.Legs) ? 2 : 3)
  }
  maximumLoad += 9
  return maximumLoad - (maximumLoad % 10)
}

/**
 * Port of F0310_CHAMPION_GetMovementTicks (without Boots of Speed): 2 ticks
 * per step, 3 above 5/8 of the maximum load, more when overloaded; wounded
 * feet slow the champion down further. (BUG0_72: a load exactly at the
 * maximum counts as overloaded.)
 */
export function getMovementTicks(champion: Champion): number {
  const maximumLoad = getMaximumLoad(champion)
  let ticks: number
  let woundTicks: number
  if (maximumLoad > champion.load) {
    ticks = champion.load << 3 > maximumLoad * 5 ? 3 : 2
    woundTicks = 1
  } else {
    ticks = 4 + Math.trunc(((champion.load - maximumLoad) << 2) / maximumLoad)
    woundTicks = 2
  }
  if (champion.wounds & (1 << Slot.Feet)) ticks += woundTicks
  return ticks
}


/**
 * Port of F0307_CHAMPION_GetStatisticAdjustedAttack: the attack scaled by
 * (170 - statistic) / 128, or an eighth of it when the statistic is above
 * 154: Vitality, Anti-fire and Anti-magic reduce attacks.
 */
export function statisticAdjustedAttack(champion: Champion, statistic: number, attack: number): number {
  const factor = 170 - champion.statistics[statistic].current
  if (factor < 16) return attack >> 3
  return scaledProduct(attack, 7, factor)
}

/**
 * Port of F0308_CHAMPION_IsLucky. A champion with no luck left is never
 * lucky; otherwise the test is against twice their luck. Each test nudges
 * the luck: down when lucky, up when not, within its minimum and maximum.
 */
export function isLucky(champion: Champion, percentage: number): boolean {
  if (random(2) && random(100) > percentage) return true
  const luck = champion.statistics[Statistic.Luck]
  const lucky = luck.current > 0 && random(luck.current << 1) > percentage
  luck.current = Math.min(Math.max(luck.current + (lucky ? -2 : 2), luck.minimum), luck.maximum)
  return lucky
}

/** Port of F0311_CHAMPION_GetDexterity: dexterity reduced by load (to no less than 2) and halved while resting, randomised, 1-100. */
export function getDexterity(champion: Champion): number {
  let dexterity = random(8) + champion.statistics[Statistic.Dexterity].current
  dexterity -= Math.trunc(((dexterity >> 1) * champion.load) / getMaximumLoad(champion))
  dexterity = Math.max(2, dexterity)
  if (isPartyResting()) dexterity >>= 1
  return Math.min(Math.max(dexterity >> 1, 1 + random(8)), 100 - random(8))
}

/** DEFS.H weapon classes and the skills F0312 uses with them. */
const CLASS_SWING_WEAPON = 0
const CLASS_DAGGER_AND_AXES = 2
const CLASS_FIRST_BOW = 16
const CLASS_FIRST_MAGIC_WEAPON = 112
const SKILL_SWING = 4
const SKILL_THROW = 10
const SKILL_SHOOT = 11

/**
 * Port of F0312_CHAMPION_GetStrength: how hard a champion hits with what is
 * in `slot`. Strength plus 0-15, plus or minus for the object's weight
 * compared to a sixteenth of the champion's maximum load (light objects
 * hit weakly, very heavy ones are unwieldy); a weapon adds its own strength
 * and twice the champion's level in the skill its class uses (Swing for
 * swords and axes, Throw, Shoot). Stamina adjusted, halved for a wounded
 * hand, then halved into 0-100.
 */
export function getStrength(champion: Champion, slot: number): number {
  let strength = random(16) + champion.statistics[Statistic.Strength].current
  const item = champion.slots[slot]
  const weight = itemWeight(item)
  const oneSixteenthMaximumLoad = getMaximumLoad(champion) >> 4
  if (weight <= oneSixteenthMaximumLoad) {
    strength += weight - 12
  } else {
    const loadThreshold = oneSixteenthMaximumLoad + ((oneSixteenthMaximumLoad - 12) >> 1)
    if (weight <= loadThreshold) strength += (weight - oneSixteenthMaximumLoad) >> 1
    else strength -= (weight - loadThreshold) << 1
  }
  const info = item && weaponInfo(item)
  if (info) {
    strength += info.strength
    let skillLevel = 0
    if (info.class === CLASS_SWING_WEAPON || info.class === CLASS_DAGGER_AND_AXES) skillLevel = getSkillLevel(champion, SKILL_SWING)
    if (info.class !== CLASS_SWING_WEAPON && info.class < CLASS_FIRST_BOW) skillLevel += getSkillLevel(champion, SKILL_THROW)
    if (info.class >= CLASS_FIRST_BOW && info.class < CLASS_FIRST_MAGIC_WEAPON) skillLevel += getSkillLevel(champion, SKILL_SHOOT)
    strength += skillLevel << 1
  }
  strength = staminaAdjustedValue(champion, strength)
  if (champion.wounds & (1 << slot)) strength >>= 1
  return Math.min(Math.max(strength >> 1, 0), 100)
}

/** MASK0x8000_USE_SHARP_DEFENSE, or'ed into F0313's wound index. */
export const USE_SHARP_DEFENSE = 0x8000

/** G0050_auc_Graphic562_WoundDefenseFactor: how much a shield in hand protects each body part (ready hand .. feet). */
const WOUND_DEFENSE_FACTORS = [5, 5, 4, 6, 3, 1]
/** ARMOUR_INFO.Attributes: MASK0x0007_SHARP_DEFENSE and MASK0x0080_IS_A_SHIELD. */
const ARMOUR_SHARP_DEFENSE = 0x0007
const ARMOUR_IS_A_SHIELD = 0x0080

/** The ARMOUR_INFO of an object if it is armour (or a shield). */
function armourInfo(item: Item | null): (typeof ARMOUR_INFO)[number] | null {
  return item?.thingType === ThingType.Armour ? ARMOUR_INFO[item.type] : null
}

/**
 * Port of F0143_DUNGEON_GetArmourDefense: against sharp attacks an armour
 * protects (4 + its sharp defense, 0-7) / 8 as well.
 */
function armourDefense(info: (typeof ARMOUR_INFO)[number], sharp: boolean): number {
  return sharp ? scaledProduct(info.defense, 3, (info.attributes & ARMOUR_SHARP_DEFENSE) + 4) : info.defense
}

/**
 * Port of F0313_CHAMPION_GetWoundDefense: shields in either hand protect every body part, by the
 * strength of the hand holding them plus their defense, a part-specific
 * share (twice as much for the hand holding it); then a random share of
 * vitality (halved against sharp attacks), the defense of the action
 * being recovered from (Parry, Block...), a Ya potion's shield, the
 * party's shield (Ya Ir) and the armour worn on that body part; less if it is already wounded, halved
 * into 0-100.
 */
export function getWoundDefense(champion: Champion, woundIndex: number, partyShieldDefense = 0): number {
  const sharp = (woundIndex & USE_SHARP_DEFENSE) !== 0
  woundIndex &= ~USE_SHARP_DEFENSE
  let armourShieldDefense = 0
  for (const slot of [Slot.ReadyHand, Slot.ActionHand]) {
    const info = armourInfo(champion.slots[slot])
    if (info && info.attributes & ARMOUR_IS_A_SHIELD) {
      armourShieldDefense += ((getStrength(champion, slot) + armourDefense(info, sharp)) * WOUND_DEFENSE_FACTORS[woundIndex]) >> (slot === woundIndex ? 4 : 5)
    }
  }
  let defense = random((champion.statistics[Statistic.Vitality].current >> 3) + 1)
  if (sharp) defense >>= 1
  defense += champion.actionDefense + champion.shieldDefense + partyShieldDefense + armourShieldDefense
  if (woundIndex > Slot.ActionHand) {
    const info = armourInfo(champion.slots[woundIndex])
    if (info) defense += armourDefense(info, sharp)
  }
  if (champion.wounds & (1 << woundIndex)) defense -= 8 + random(4)
  if (isPartyResting()) defense >>= 1
  return Math.min(Math.max(defense >> 1, 0), 100)
}

