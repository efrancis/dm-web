import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { ICON_WATER, type Item, ThingType, iconIndex, itemWeight, objectInfo } from '../items/items.ts'
import { removeObjectFromLeaderHand } from '../items/leaderHand.ts'

/**
 * Eating and drinking (PANEL.C F0349_INVENTORY_ProcessCommand70_ClickOnMouth):
 * the object in the leader's hand, put to the mouth of the champion whose
 * inventory is open. Food is eaten up; a waterskin with water left gives a
 * drink and loses a charge. Potions aren't objects in dm-web yet.
 */

/** G0242_ai_Graphic559_FoodAmounts: Apple, Corn, Bread, Cheese, Screamer Slice, Worm Round, Drumstick, Dragon Steak. */
const FOOD_AMOUNTS = [500, 600, 650, 820, 550, 350, 990, 1400]
/** C168_ICON_JUNK_APPLE .. C176_ICON_JUNK_IRON_KEY: the food icons. */
const ICON_APPLE = 168
const ICON_IRON_KEY = 176
/** C009_ICON_JUNK_WATERSKIN (the full one). */
const ICON_WATERSKIN = ICON_WATER + 1
/** OBJECT_INFO.AllowedSlots MASK0x0001_MOUTH. */
const MASK_MOUTH = 0x0001
/** What a drink of water (800) and food can bring Water and Food up to. */
const WATER_PER_DRINK = 800
const MAXIMUM_FOOD_OR_WATER = 2048

export type MouthResult = 'nothing' | 'drank' | 'ate'

/**
 * Port of F0349 with an object in hand: nothing happens without a mouth
 * object (or with an empty waterskin, or while a candidate is on trial).
 * `releaseThing`: eaten food leaves the dungeon (its record becomes unused).
 */
export function putToMouth(party: Party, championIndex: number, releaseThing: (thingType: ThingType) => void): MouthResult {
  const held: Item | null = party.leaderHandObject
  if (!held || party.candidateIndex !== NO_CHAMPION) return 'nothing'
  if (!(objectInfo(held).allowedSlots & MASK_MOUTH)) return 'nothing'
  const champion = party.champions[championIndex]
  const icon = iconIndex(held)
  if (icon >= ICON_WATER && icon <= ICON_WATERSKIN) {
    if (!held.chargeCount) return 'nothing'
    const weight = itemWeight(held)
    champion.water = Math.min(champion.water + WATER_PER_DRINK, MAXIMUM_FOOD_OR_WATER)
    held.chargeCount--
    // The leader carries the lighter waterskin.
    if (party.leaderIndex !== NO_CHAMPION) party.champions[party.leaderIndex].load += itemWeight(held) - weight
    return 'drank'
  }
  removeObjectFromLeaderHand(party)
  releaseThing(held.thingType)
  if (icon >= ICON_APPLE && icon < ICON_IRON_KEY) champion.food = Math.min(champion.food + FOOD_AMOUNTS[icon - ICON_APPLE], MAXIMUM_FOOD_OR_WATER)
  return 'ate'
}
