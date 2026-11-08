import { random } from '../core/random.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { ICON_WATER, type Item, PotionType, ThingType, iconIndex, itemWeight, objectInfo } from '../items/items.ts'
import { removeObjectFromLeaderHand } from '../items/leaderHand.ts'
import { type Champion, Statistic } from './champion.ts'
import { unpoisonChampion } from './poison.ts'

/**
 * Eating and drinking (PANEL.C F0349_INVENTORY_ProcessCommand70_ClickOnMouth):
 * the object in the leader's hand, put to the mouth of the champion whose
 * inventory is open. Food is eaten up; a waterskin with water left gives a
 * drink and loses a charge; a potion works and leaves an empty flask.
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

/** A water flask's drink (C15_POTION_WATER_FLASK). */
const WATER_PER_FLASK = 1600
/** F0348 (CHANGE3_13): no statistic goes above 170 by drinking. */
const MAXIMUM_STATISTIC = 170
/** C13_POTION_EE_POTION: mana can't go above 900 by drinking. */
const MAXIMUM_POTION_MANA = 900

export type MouthResult = 'nothing' | 'drank' | 'ate'

/** EVENT.B.Defense of each pending C72_EVENT_CHAMPION_SHIELD goes when it expires. */
export function registerPotionEvents(engine: TickEngine, party: Party): void {
  engine.timeline.on(EventType.ChampionShield, ({ payload }) => {
    const champion = party.champions[payload.championIndex]
    if (champion) champion.shieldDefense -= payload.defense
  })
}

/**
 * Port of F0348_INVENTORY_AdjustStatisticCurrentValue for the potions'
 * increases: above 120 the gain is halved (CHANGE2_14), above 150 halved
 * again (CHANGE3_13), plus 1; never beyond 170.
 */
function raiseStatistic(champion: Champion, statistic: number, delta: number): void {
  const value = champion.statistics[statistic]
  if (value.current > 120) {
    delta >>= 1
    if (value.current > 150) delta >>= 1
    delta++
  }
  value.current += Math.min(delta, MAXIMUM_STATISTIC - value.current)
}

/**
 * The potion part of F0349: each type works with the potion's power
 * (POTION.Power, 0-255). Ros, Ku, Dane and Neta raise dexterity, strength,
 * wisdom and vitality; Mon gives stamina and Vi health (a share of the
 * maximum, more for stronger potions), Vi also heals wounds; Ya shields
 * the champion for a while (C72); Ee gives mana; a water flask a long
 * drink. Antivenin cures poison (F0323). Potions without
 * an effect (bombs aren't drinkable) just empty.
 */
function drinkPotion(engine: TickEngine, party: Party, championIndex: number, potion: Item): void {
  const champion = party.champions[championIndex]
  const power = potion.power ?? 0
  const counter = Math.trunc((511 - power) / (32 + Math.trunc((power + 1) / 8))) >> 1
  let adjustedPower = Math.trunc(power / 25) + 8
  switch (potion.type) {
    case PotionType.Ros:
      raiseStatistic(champion, Statistic.Dexterity, adjustedPower)
      break
    case PotionType.Ku:
      raiseStatistic(champion, Statistic.Strength, Math.trunc(power / 35) + 5)
      break
    case PotionType.Dane:
      raiseStatistic(champion, Statistic.Wisdom, adjustedPower)
      break
    case PotionType.Neta:
      raiseStatistic(champion, Statistic.Vitality, adjustedPower)
      break
    case PotionType.Antivenin:
      unpoisonChampion(engine, party, championIndex)
      break
    case PotionType.Mon:
      champion.currentStamina += Math.min(champion.maximumStamina - champion.currentStamina, Math.trunc(champion.maximumStamina / counter))
      break
    case PotionType.Ya: {
      adjustedPower += adjustedPower >> 1
      if (champion.shieldDefense > 50) adjustedPower >>= 2
      champion.shieldDefense += adjustedPower
      engine.timeline.add({
        tickToExecute: engine.gameTime + adjustedPower * adjustedPower,
        eventType: EventType.ChampionShield,
        priority: championIndex,
        payload: { championIndex, defense: adjustedPower },
      })
      break
    }
    case PotionType.Ee: {
      let mana = Math.min(MAXIMUM_POTION_MANA, champion.currentMana + adjustedPower + (adjustedPower - 8))
      if (mana > champion.maximumMana) mana -= (mana - Math.max(champion.currentMana, champion.maximumMana)) >> 1
      champion.currentMana = mana
      break
    }
    case PotionType.Vi: {
      let healWoundIterations = Math.max(1, Math.trunc(power / 42))
      champion.currentHealth += Math.trunc(champion.maximumHealth / counter)
      const wounds = champion.wounds
      if (wounds) {
        // At least one wound heals, unless 10 tries all fail.
        let tries = 10
        do {
          for (let i = 0; i < healWoundIterations; i++) champion.wounds &= random(65536)
          healWoundIterations = 1
        } while (wounds === champion.wounds && --tries)
      }
      break
    }
    case PotionType.WaterFlask:
      champion.water = Math.min(champion.water + WATER_PER_FLASK, MAXIMUM_FOOD_OR_WATER)
      break
  }
  potion.type = PotionType.EmptyFlask
  champion.currentStamina = Math.min(champion.currentStamina, champion.maximumStamina)
  champion.currentHealth = Math.min(champion.currentHealth, champion.maximumHealth)
}

/**
 * Port of F0349 with an object in hand: nothing happens without a mouth
 * object (or with an empty waterskin, or while a candidate is on trial).
 * `releaseThing`: eaten food leaves the dungeon (its record becomes unused).
 */
export function putToMouth(engine: TickEngine, party: Party, championIndex: number, releaseThing: (thingType: ThingType) => void): MouthResult {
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
  if (held.thingType === ThingType.Potion) {
    // The flask stays in hand, lighter (BUG0_49: it keeps the potion's power).
    const weight = itemWeight(held)
    drinkPotion(engine, party, championIndex, held)
    if (party.leaderIndex !== NO_CHAMPION) party.champions[party.leaderIndex].load += itemWeight(held) - weight
    return 'drank'
  }
  removeObjectFromLeaderHand(party)
  releaseThing(held.thingType)
  if (icon >= ICON_APPLE && icon < ICON_IRON_KEY) champion.food = Math.min(champion.food + FOOD_AMOUNTS[icon - ICON_APPLE], MAXIMUM_FOOD_OR_WATER)
  return 'ate'
}
