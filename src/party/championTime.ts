import { random, scaledProduct } from '../core/random.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import type { Dungeon } from '../dungeon/mockMap.ts'
import type { Mover } from '../dungeon/move.ts'
import { NO_CHAMPION, type Party, isCandidate } from '../dungeon/party.ts'
import { type Item, JUNK_CHAMPION_BONES, ThingType, itemWeight } from '../items/items.ts'
import type { ObjectPool } from '../items/objectPool.ts'
import { type Champion, Skill, Slot, Statistic, equip, getSkillLevel } from './champion.ts'
import { USE_SHARP_DEFENSE, getWoundDefense, statisticAdjustedAttack } from './championStats.ts'
import { unpoisonChampion } from './poison.ts'
import { fadeScents } from './scents.ts'
import { isPartyResting, wakeUp } from './rest.ts'
import { setLeader } from './partyActions.ts'

/**
 * Time-based champion upkeep: stamina, food, water, regeneration and the
 * damage pipeline (CHAMPION.C).
 */

/**
 * F0002_MAIN_GameLoop_CPSDF calls F0331 on game ticks that are multiples
 * of 64, or of 16 while the party rests (CHANGE3_00_IMPROVEMENT).
 */
export const isTimeEffectsTick = (gameTime: number) => !(gameTime & (isPartyResting() ? 15 : 63))

/** DEFS.H attack types (C0_ATTACK_NORMAL ..). */
export const AttackType = {
  Normal: 0,
  Fire: 1,
  Self: 2,
  Blunt: 3,
  Sharp: 4,
  Magic: 5,
  Psychic: 6,
  Lightning: 7,
} as const

/** The party whose shields (G0407_s_Party) protect the champions F0321 hurts: set once by the game. */
let shieldingParty: Pick<Party, 'shieldDefense' | 'spellShieldDefense' | 'fireShieldDefense'> = { shieldDefense: 0, spellShieldDefense: 0, fireShieldDefense: 0 }
export function setShieldingParty(party: Party): void {
  shieldingParty = party
}

/**
 * Port of F0321_CHAMPION_AddPendingDamageAndWounds_GetDamage. Normal attacks
 * land as they are. Other attacks are reduced by the average defense of the
 * body parts they may wound (`allowedWounds`, bit n = slot n; the party
 * shield helps), and strong blows may wound one or more of those parts; the
 * spell shield takes its defense off magic attacks, the fire shield off fire
 * attacks. Damage and wounds are applied at the end of the tick
 * (applyPendingDamage). Any damage but a Normal attack's wakes the party.
 */
export function addPendingDamage(champion: Champion, attack: number, allowedWounds = 0, attackType: number = AttackType.Normal): number {
  if (attack <= 0 || !champion.currentHealth) return 0
  if (attackType !== AttackType.Normal) {
    let woundCount = 0
    let defense = 0
    for (let wound = 0; wound <= 5; wound++) {
      if (!(allowedWounds & (1 << wound))) continue
      woundCount++
      defense += getWoundDefense(champion, wound | (attackType === AttackType.Sharp ? USE_SHARP_DEFENSE : 0), shieldingParty.shieldDefense)
    }
    if (woundCount) defense = Math.trunc(defense / woundCount)
    switch (attackType) {
      case AttackType.Psychic: {
        const wisdomFactor = 115 - champion.statistics[Statistic.Wisdom].current
        attack = wisdomFactor <= 0 ? 0 : scaledProduct(attack, 6, wisdomFactor)
        break
      }
      case AttackType.Magic:
        attack = statisticAdjustedAttack(champion, Statistic.AntiMagic, attack) - shieldingParty.spellShieldDefense
        break
      case AttackType.Fire:
        attack = statisticAdjustedAttack(champion, Statistic.AntiFire, attack) - shieldingParty.fireShieldDefense
        attack = scaledProduct(attack, 6, 130 - defense)
        break
      case AttackType.Self:
        // A Ninja's skill helps against bumping into walls and falling.
        attack = scaledProduct(attack, 6, 130 - ((defense >> 1) + getSkillLevel(champion, Skill.Ninja)))
        break
      default:
        attack = scaledProduct(attack, 6, 130 - defense)
    }
    if (attack <= 0) return 0
    // A blow stronger than a vitality-based threshold wounds; each doubling may wound again.
    let threshold = statisticAdjustedAttack(champion, Statistic.Vitality, random(128) + 10)
    if (attack > threshold) {
      do {
        champion.pendingWounds |= (1 << random(8)) & allowedWounds
      } while (attack > (threshold <<= 1) && threshold)
    }
    wakeUp()
  }
  champion.pendingDamage += attack
  return attack
}

/**
 * Port of F0325_CHAMPION_DecrementStamina. Stamina can't go below 0: half
 * of any shortfall is taken from health instead (exhaustion).
 */
/**
 * Port of F0324_CHAMPION_DamageAll_GetDamagedChampionCount: every champion
 * takes the attack, give or take an eighth (at least 1). Returns how many
 * were hurt.
 */
export function damageAllChampions(party: Party, attack: number, allowedWounds: number, attackType: number): number {
  if (!attack) return 0
  let spread = (attack >> 3) + 1
  attack -= spread
  spread <<= 1
  let damaged = 0
  party.champions.forEach((champion, index) => {
    // F0321 spares the candidate on trial.
    if (!isCandidate(party, index) && addPendingDamage(champion, Math.max(1, attack + random(spread)), allowedWounds, attackType)) damaged++
  })
  return damaged
}

export function decrementStamina(champion: Champion, decrement: number): void {
  const stamina = (champion.currentStamina -= decrement)
  if (stamina <= 0) {
    champion.currentStamina = 0
    addPendingDamage(champion, -stamina >> 1)
  } else if (stamina > champion.maximumStamina) {
    champion.currentStamina = champion.maximumStamina
  }
}

/** What a champion's death changes besides the party: their objects and bones go on the floor (F0318, F0319). */
export interface DeathContext {
  readonly party: Party
  /** F0319 cures a dead champion's poison (F0323). */
  readonly engine: TickEngine
  readonly dungeon: Dungeon
  readonly mover: Mover
  readonly objects: ObjectPool
  /** G0506_ui_ActingChampionOrdinal - 1, and F0388_MENUS_ClearActingChampion. */
  readonly actingChampion: () => number
  readonly clearActingChampion: () => void
}

/** Port of F0320_CHAMPION_ApplyAndDrawPendingDamageAndWounds. */
export function applyPendingDamage(ctx: DeathContext): void {
  ctx.party.champions.forEach((champion, index) => {
    const damage = champion.pendingDamage
    if (!damage) return
    champion.pendingDamage = 0
    if (!champion.currentHealth) return
    champion.wounds |= champion.pendingWounds
    champion.pendingWounds = 0
    const health = champion.currentHealth - damage
    if (health <= 0) {
      killChampion(ctx, index)
      return
    }
    champion.currentHealth = health
    // F0623 shows the damage on the status box for 5 ticks; more damage meanwhile shows instead and starts them again.
    champion.damageShown = damage
    const { timeline } = ctx.engine
    if (champion.hideDamageReceivedEvent) timeline.delete(champion.hideDamageReceivedEvent)
    champion.hideDamageReceivedEvent = timeline.add({
      tickToExecute: ctx.engine.gameTime + DAMAGE_SHOWN_TICKS,
      eventType: EventType.HideDamageReceived,
      priority: index,
      payload: { championIndex: index },
    })
  })
}

/** F0320: how long the damage received shows on a status box. */
const DAMAGE_SHOWN_TICKS = 5

/** Port of F0254_TIMELINE_ProcessEvent12_HideDamageReceived. */
export function registerHideDamageEvents(engine: TickEngine, party: Party): void {
  engine.timeline.on(EventType.HideDamageReceived, ({ payload }) => {
    const champion = party.champions[payload.championIndex]
    if (!champion) return
    champion.hideDamageReceivedEvent = null
    champion.damageShown = 0
  })
}

/** G0057_ai_Graphic562_SlotDropOrder: the order F0318 drops a dead champion's objects in. */
const SLOT_DROP_ORDER: readonly number[] = [
  Slot.Feet, Slot.Legs, Slot.QuiverLine2_2, Slot.QuiverLine1_2, Slot.QuiverLine2_1, Slot.QuiverLine1_1, Slot.Pouch2, Slot.Pouch1, Slot.Torso,
  Slot.BackpackLine1_1, Slot.BackpackLine2_2, Slot.BackpackLine2_3, Slot.BackpackLine2_4, Slot.BackpackLine2_5, Slot.BackpackLine2_6,
  Slot.BackpackLine2_7, Slot.BackpackLine2_8, Slot.BackpackLine2_9, Slot.BackpackLine1_2, Slot.BackpackLine1_3, Slot.BackpackLine1_4,
  Slot.BackpackLine1_5, Slot.BackpackLine1_6, Slot.BackpackLine1_7, Slot.BackpackLine1_8, Slot.BackpackLine1_9, Slot.Neck, Slot.Head,
  Slot.ReadyHand, Slot.ActionHand,
]

/**
 * Port of F0318_CHAMPION_DropAllObjects: everything the champion carries
 * falls onto their cell of the party's square, through F0267 (floor
 * sensors notice, a lit torch goes out, an Illumulet stops shining).
 */
function dropAllObjects(ctx: DeathContext, index: number): void {
  const { party } = ctx
  const champion = party.champions[index]
  for (const slot of SLOT_DROP_ORDER) {
    const item = champion.slots[slot]
    if (!item) continue
    party.magicalLightAmount += equip(champion, slot, null, itemWeight)
    ctx.mover.placeObject(item, party.mapIndex, party.x, party.y, champion.cell)
  }
}

/**
 * Port of F0319_CHAMPION_Kill. The champion drops everything they carry,
 * then their bones (JUNK C05_JUNK_BONES, never discarded, ChargeCount =
 * the champion's index) appear in their cell, if a junk record is left
 * (F0166 keeps 3 for bones). They lose their runes, face the party's
 * direction and their status box shows them dead. Leadership and
 * spellcasting pass to the first living champion. Returns true when the
 * whole party is dead (G0303_B_PartyDead); BUG0_43: a candidate on trial
 * in a mirror counts as alive. Death also cures poison.
 */
export function killChampion(ctx: DeathContext, index: number): boolean {
  const { party } = ctx
  const champion = party.champions[index]
  if (index === ctx.actingChampion()) ctx.clearActingChampion()
  champion.currentHealth = 0
  // F0355 with C04_CHAMPION_CLOSE_INVENTORY.
  if (party.inventoryIndex === index) party.inventoryIndex = NO_CHAMPION
  dropAllObjects(ctx, index)
  if (ctx.objects.getUnusedThing(ThingType.Junk, ctx.dungeon, party, true)) {
    const bones: Item = { thingType: ThingType.Junk, type: JUNK_CHAMPION_BONES, doNotDiscard: true, chargeCount: index }
    ctx.mover.placeObject(bones, party.mapIndex, party.x, party.y, champion.cell)
  }
  champion.symbolStep = 0
  champion.symbols = []
  champion.direction = party.direction
  champion.maximumDamageReceived = 0
  if (champion.poisonEventCount) unpoisonChampion(ctx.engine, party, index)
  const alive = party.champions.findIndex((c) => c.currentHealth)
  if (alive === -1) return true
  if (index === party.leaderIndex) setLeader(party, alive)
  if (index === party.magicCasterIndex) party.magicCasterIndex = alive
  return false
}

/**
 * The champion part of F0390_MENUS_RefreshActionAreaAndSetChampionDirectionMaximumDamageReceived,
 * run every tick: a champion (other than the leader and the one choosing an
 * action) turns toward whatever hit them hardest since the last tick.
 */
export function turnChampionsTowardAttackers(party: Party, actingChampionIndex: number): void {
  party.champions.forEach((champion, index) => {
    if (index !== party.leaderIndex && index !== actingChampionIndex && champion.maximumDamageReceived && champion.direction !== champion.directionMaximumDamageReceived) {
      champion.direction = champion.directionMaximumDamageReceived
    }
    champion.maximumDamageReceived = 0
  })
}

export const isPartyDead = (party: Party) => party.champions.length > 0 && party.champions.every((c) => !c.currentHealth)

/**
 * Port of F0331_CHAMPION_ApplyTimeEffects_CPSF, run every 64 ticks (16
 * while resting). For each living champion:
 *
 *   - mana regenerates (costing stamina) when a pseudo-random criterion
 *     derived from the game time is under wisdom + wizard + priest levels;
 *   - food and water are used up, and stamina recovers while they are not
 *     negative: faster at low stamina and the longer the party has stood
 *     still (over 80 and 250 ticks). Below -512 food or water, stamina
 *     drains instead; at 0 stamina, health suffers (F0325);
 *   - health regenerates if stamina is at least a quarter full, by the
 *     same time criterion against vitality;
 *   - every 256 ticks, statistics drift one point back towards their maximum;
 *   - champions turned by an attack face the party's direction again.
 *
 * While the party rests (CHANGE3_00_IMPROVEMENT) mana, stamina and health
 * come back twice as fast per pass, statistics drift every 64 ticks and
 * champions stay turned toward their attackers.
 *
 * Recent practice (temporary experience) fades by one point per skill.
 * First, the party's scents fade (scents.ts). Not modelled: the Ekkhard Cross.
 */
export function applyTimeEffects(party: Party, gameTime: number): void {
  if (!party.champions.length) return
  fadeScents(party)
  const timeCriteria = ((gameTime & 0x0080) + ((gameTime & 0x0100) >> 2) + ((gameTime & 0x0040) << 2)) >> 2
  for (const [index, champion] of party.champions.entries()) {
    // The candidate on trial is left out.
    if (!champion.currentHealth || isCandidate(party, index)) continue
    regenerateMana(champion, timeCriteria)
    for (let skill = 0; skill < champion.temporaryExperience.length; skill++) {
      if (champion.temporaryExperience[skill] > 0) champion.temporaryExperience[skill]--
    }
    useFoodAndWater(champion, gameTime - party.lastMovementTime)
    if (
      champion.currentHealth < champion.maximumHealth &&
      champion.currentStamina >= champion.maximumStamina >> 2 &&
      timeCriteria < champion.statistics[Statistic.Vitality].current + 12
    ) {
      let healthGain = (champion.maximumHealth >> 7) + 1
      if (isPartyResting()) healthGain <<= 1
      champion.currentHealth += Math.min(healthGain, champion.maximumHealth - champion.currentHealth)
    }
    if (!(gameTime & (isPartyResting() ? 63 : 255))) {
      for (const statistic of champion.statistics) {
        if (statistic.current < statistic.maximum) statistic.current++
        else if (statistic.current > statistic.maximum) statistic.current -= Math.trunc(statistic.current / statistic.maximum)
      }
    }
    // Champions turned toward an attacker face forward again once the fighting stops.
    if (!isPartyResting() && champion.direction !== party.direction && party.lastCreatureAttackTime < gameTime - 60) {
      champion.direction = party.direction
      champion.maximumDamageReceived = 0
    }
  }
}

/**
 * The mana part of F0331 (CHANGE3_00_IMPROVEMENT): a 40th of the maximum
 * plus 1, twice the 40th while resting, each point costing stamina (less
 * for skilled casters).
 */
function regenerateMana(champion: Champion, criteria: number): void {
  if (champion.currentMana >= champion.maximumMana) {
    if (champion.currentMana > champion.maximumMana) champion.currentMana--
    return
  }
  const magicLevels = getSkillLevel(champion, Skill.Wizard) + getSkillLevel(champion, Skill.Priest)
  if (criteria >= champion.statistics[Statistic.Wisdom].current + magicLevels) return
  const staminaPerMana = Math.max(7, 16 - magicLevels)
  let manaGain = Math.trunc(champion.maximumMana / 40)
  if (isPartyResting()) manaGain <<= 1
  manaGain++
  decrementStamina(champion, manaGain * staminaPerMana)
  champion.currentMana += Math.min(manaGain, champion.maximumMana - champion.currentMana)
}

/**
 * The food, water and stamina part of F0331. Each pass of the loop eats and
 * drinks a little and recovers some stamina; more passes run the lower the
 * stamina is (4, +2 for every halving below the maximum), stopping once
 * stamina would be full.
 */
function useFoodAndWater(champion: Champion, ticksSinceMovement: number): void {
  let cycleCount = 4
  let magnitude = champion.maximumStamina
  while (champion.currentStamina < (magnitude >>= 1)) cycleCount += 2
  let staminaLoss = 0
  let staminaAmount = Math.min(Math.max((champion.maximumStamina >> 8) - 1, 1), 6)
  if (isPartyResting()) staminaAmount <<= 1
  if (ticksSinceMovement > 80) {
    staminaAmount++
    if (ticksSinceMovement > 250) staminaAmount++
  }
  do {
    const staminaAboveHalf = cycleCount <= 4
    if (champion.food < -512) {
      if (staminaAboveHalf) {
        staminaLoss += staminaAmount
        champion.food -= 2
      }
    } else {
      if (champion.food >= 0) staminaLoss -= staminaAmount
      champion.food -= staminaAboveHalf ? 2 : cycleCount >> 1
    }
    if (champion.water < -512) {
      if (staminaAboveHalf) {
        staminaLoss += staminaAmount
        champion.water -= 1
      }
    } else {
      if (champion.water >= 0) staminaLoss -= staminaAmount
      champion.water -= staminaAboveHalf ? 1 : cycleCount >> 2
    }
    cycleCount--
  } while (cycleCount && champion.currentStamina - staminaLoss < champion.maximumStamina)
  decrementStamina(champion, staminaLoss)
  champion.food = Math.max(champion.food, -1024)
  champion.water = Math.max(champion.water, -1024)
}
