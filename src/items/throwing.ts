import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { random } from '../core/random.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { NO_CHAMPION, type Party, normalizeDirection } from '../dungeon/party.ts'
import type { Projectiles } from '../dungeon/projectiles.ts'
import { Slot, equip, getSkillLevel } from '../party/champion.ts'
import { disableAction } from '../party/championActions.ts'
import { getStrength } from '../party/championStats.ts'
import { decrementStamina } from '../party/championTime.ts'
import { type ExperienceContext, addSkillExperience } from '../party/experience.ts'
import { type Item, itemWeight, weaponInfo } from './items.ts'
import { removeObjectFromLeaderHand } from './leaderHand.ts'

/** C10_SKILL_THROW. */
const SKILL_THROW = 10
/** C012_CLASS_POISON_DART: weapon classes up to this one are made for throwing. */
const LAST_THROWING_CLASS = 12

/** Port of F0305_CHAMPION_GetThrowingStaminaCost: half the weight (1-10), plus more for heavy objects. */
export function throwingStaminaCost(item: Item): number {
  let weight = itemWeight(item) >> 1
  let cost = Math.min(Math.max(weight, 1), 10)
  while ((weight -= 10) > 0) cost += weight >> 1
  return cost
}

export interface ThrowContext {
  readonly party: Party
  readonly engine: TickEngine
  readonly projectiles: Projectiles
  readonly experience: ExperienceContext
}

/** CM1_SLOT_LEADER_HAND: throw the object in the leader's hand instead of a slot's. */
export const LEADER_HAND = -1

/**
 * Port of F0328_CHAMPION_IsObjectThrown: a champion throws the object in one
 * of their slots, or the leader the object in their hand (LEADER_HAND),
 * from the left or right side of the party (0 / 1). Its strength is the
 * champion's as if the object were in their action hand, plus a throwing
 * weapon's kinetic energy and the Throw skill; skilled throwers throw
 * harder, further and more accurately. Throwing costs stamina by weight,
 * disables the champion's action hand for 4 ticks and teaches the Throw
 * skill. For 4 ticks the party can't step in the direction of the throw.
 * Returns false if there was nothing to throw.
 */
export function throwObject(ctx: ThrowContext, championIndex: number, slot: number, side: 0 | 1): boolean {
  const { party } = ctx
  const champion = party.champions[championIndex]
  let item: Item | null
  let kineticEnergy: number
  if (slot === LEADER_HAND) {
    if (!party.leaderHandObject) return false
    item = removeObjectFromLeaderHand(party)!
    // F0312 reads the thrown object as if it were in the action hand.
    const actionHandItem = champion.slots[Slot.ActionHand]
    champion.slots[Slot.ActionHand] = item
    kineticEnergy = getStrength(champion, Slot.ActionHand)
    champion.slots[Slot.ActionHand] = actionHandItem
  } else {
    kineticEnergy = getStrength(champion, slot)
    item = champion.slots[slot]
    if (!item) return false
    // F0300_CHAMPION_GetObjectRemovedFromSlot.
    equip(champion, slot, null, itemWeight)
  }

  requestPlaySound(Sound.CombatAttack, party.mapIndex, party.x, party.y, SoundMode.PlayIfPrioritized)
  decrementStamina(champion, throwingStaminaCost(item))
  disableAction(ctx.engine, party, championIndex, 4)
  let experience = 8
  let weaponKineticEnergy = 1
  const info = weaponInfo(item)
  if (info) {
    experience += 4
    if (info.class <= LAST_THROWING_CLASS) experience += (weaponKineticEnergy = info.kineticEnergy) >> 2
  }
  addSkillExperience(ctx.experience, championIndex, SKILL_THROW, experience)
  kineticEnergy += weaponKineticEnergy
  const skillLevel = getSkillLevel(champion, SKILL_THROW)
  kineticEnergy += random(16) + (kineticEnergy >> 1) + skillLevel
  const attack = Math.min(Math.max((skillLevel << 3) + random(32), 40), 200)
  const stepEnergy = Math.max(5, 11 - skillLevel)
  ctx.projectiles.create(item, party.mapIndex, party.x, party.y, normalizeDirection(party.direction + side), party.direction, kineticEnergy, attack, stepEnergy)
  // Keep the party from running into the object for a few ticks.
  party.projectileDisabledMovementTicks = 4
  party.lastProjectileDisabledMovementDirection = party.direction
  return true
}

/** Port of F0329_CHAMPION_IsLeaderHandObjectThrown. */
export function throwLeaderHandObject(ctx: ThrowContext, side: 0 | 1): boolean {
  if (ctx.party.leaderIndex === NO_CHAMPION) return false
  return throwObject(ctx, ctx.party.leaderIndex, LEADER_HAND, side)
}
