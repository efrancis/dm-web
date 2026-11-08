import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { type DungeonMap, Element, getDoor, getSquareType, isDoorDestroyedByAttack } from '../dungeon/mockMap.ts'
import { type Party, normalizeDirection, relativeSquare } from '../dungeon/party.ts'
import { ExplosionType, type Projectiles } from '../dungeon/projectiles.ts'
import { createLightEvent, lightAmount } from '../magic/light.ts'
import { castSpellOrFireShield } from '../magic/partySpells.ts'
import { shootSpellProjectile } from '../magic/spells.ts'
import { random } from '../core/random.ts'
import { ThingType, itemWeight, objectInfo } from '../items/items.ts'
import { throwObject } from '../items/throwing.ts'
import {
  ACTION_DAMAGE_FACTOR,
  ACTION_DEFENSE,
  ACTION_DISABLED_TICKS,
  ACTION_EXPERIENCE_GAIN,
  ACTION_HIT_PROBABILITY,
  ACTION_NAMES,
  ACTION_SETS,
  ACTION_SKILL_INDEX,
  ACTION_STAMINA,
} from '../data/tables.ts'
import { type Champion, Slot, equip, getSkillLevel } from './champion.ts'
import { getStrength } from './championStats.ts'
import { decrementStamina } from './championTime.ts'
import { type ExperienceContext, addSkillExperience } from './experience.ts'

/** DEFS.H action indices used so far. */
export const Action = {
  Block: 1,
  Chop: 2,
  BlowHorn: 4,
  Punch: 6,
  Kick: 7,
  WarCry: 8,
  Stab: 9,
  Swing: 13,
  StabAlt: 14,
  Thrust: 15,
  Jab: 16,
  Parry: 17,
  Hack: 18,
  Berzerk: 19,
  Disrupt: 24,
  Melee: 25,
  Slash: 28,
  Cleave: 29,
  Bash: 30,
  Stun: 31,
  Fireball: 20,
  Dispell: 21,
  Lightning: 23,
  Invoke: 27,
  Spellshield: 33,
  Fireshield: 34,
  Light: 38,
  Window: 39,
  Spit: 40,
  Throw: 42,
} as const

/** C16_SKILL_FIRE .. C19_SKILL_WATER, C03_SKILL_WIZARD: actions of these skills cost mana. */
const SKILL_FIRE = 16
const SKILL_WATER = 19
const SKILL_WIZARD = 3

/** F0407: melee actions that bash a closed door ahead instead of attacking. */
const DOOR_BASHING_ACTIONS: readonly number[] = [Action.Bash, Action.Hack, Action.Berzerk, Action.Kick, Action.Swing, Action.Chop]
/** F0407: actions that attack the creature ahead (F0402). */
const MELEE_ACTIONS: readonly number[] = [
  ...DOOR_BASHING_ACTIONS,
  Action.Disrupt,
  Action.Jab,
  Action.Parry,
  Action.StabAlt,
  Action.Stab,
  Action.Stun,
  Action.Thrust,
  Action.Melee,
  Action.Slash,
  Action.Cleave,
  Action.Punch,
]

/** F0407: actions that cast a projectile spell (F0327). */
const SPELL_PROJECTILE_ACTIONS: readonly number[] = [Action.Lightning, Action.Dispell, Action.Fireball, Action.Spit, Action.Invoke]

/** Port of F0405_MENUS_DecrementCharges: the action hand's weapon, armour or junk loses a charge, if it has any. */
function decrementCharges(champion: Champion): void {
  const item = champion.slots[Slot.ActionHand]
  if (item && (item.thingType === ThingType.Weapon || item.thingType === ThingType.Armour || item.thingType === ThingType.Junk) && item.chargeCount) item.chargeCount--
}

/** C0xFF_ACTION_NONE. */
const ACTION_NONE = 255
/** F0389: with nothing in the action hand, a champion has action set 2 (Punch, Kick, War Cry). */
const EMPTY_HAND_ACTION_SET = 2
const MASK_ACTION_REQUIRES_CHARGE = 0x80

export const actionName = (action: number) => ACTION_NAMES[action] ?? ''

/**
 * Port of F0330_CHAMPION_DisableAction: grey out the champion's action hand
 * for `ticks` ticks. A new cooldown on top of a running one doesn't simply
 * replace it: the longer of the two is extended by half the other.
 */
export function disableAction(engine: TickEngine, party: Party, championIndex: number, ticks: number): void {
  const champion = party.champions[championIndex]
  const { timeline, gameTime } = engine
  let enableTime = gameTime + ticks
  const current = champion.enableActionEvent
  if (current) {
    const currentTime = current.tickToExecute
    enableTime = enableTime >= currentTime ? enableTime + ((currentTime - gameTime) >> 1) : currentTime + (ticks >> 1)
    timeline.delete(current)
  }
  champion.actionDisabled = true
  champion.enableActionEvent = engine.schedule(enableTime - gameTime, EventType.EnableChampionAction, { championIndex }, championIndex)
}

/**
 * F0253_TIMELINE_ProcessEvent11Part1_EnableChampionAction, registered on the
 * engine's timeline: the action hand is usable again, and the defense the
 * last action gave (or took) goes away.
 */
export function registerChampionActionEvents(engine: TickEngine, party: Party): void {
  engine.timeline.on(EventType.EnableChampionAction, ({ payload }) => {
    const champion = party.champions[payload.championIndex]
    champion.enableActionEvent = null
    champion.actionDisabled = false
    if (champion.actionIndex !== ACTION_NONE) champion.actionDefense -= ACTION_DEFENSE[champion.actionIndex]
    champion.actionIndex = ACTION_NONE
    if (payload.refillSlot !== undefined) moveWeaponFromQuiverToSlot(champion, payload.refillSlot)
  })
}

/** F0259's search order: the quiver's first slot, then its other three. */
const QUIVER_REFILL_SLOTS = [Slot.QuiverLine1_1, Slot.QuiverLine2_1, Slot.QuiverLine1_2, Slot.QuiverLine2_2]

/**
 * Port of F0259_TIMELINE_ProcessEvent11Part2_MoveWeaponFromQuiverToSlot (and
 * F0258): if the slot is still empty, the first weapon found in the quiver
 * moves into it, so a champion can throw a stack of daggers one by one.
 */
function moveWeaponFromQuiverToSlot(champion: Champion, slot: number): void {
  if (champion.slots[slot]) return
  for (const quiverSlot of QUIVER_REFILL_SLOTS) {
    const item = champion.slots[quiverSlot]
    if (item?.thingType !== ThingType.Weapon) continue
    equip(champion, quiverSlot, null, itemWeight)
    equip(champion, slot, item, itemWeight)
    return
  }
}

/**
 * F0389: the action set of what the champion holds in the action hand (set 2,
 * Punch / Kick / War Cry, when empty), or null if the object has no actions.
 */
export function actionSetIndex(champion: Champion): number | null {
  const item = champion.slots[Slot.ActionHand]
  if (!item) return EMPTY_HAND_ACTION_SET
  return objectInfo(item).actionSetIndex || null
}

/**
 * Port of F0383_MENUS_SetActionList for the champion's action hand: the
 * first action always, the others if the champion's skill is high enough
 * (and the object has charges, for actions that need them: none do yet,
 * as charges are not modelled).
 */
export function getActionList(champion: Champion): number[] {
  const setIndex = actionSetIndex(champion)
  if (setIndex === null) return []
  const set = ACTION_SETS[setIndex]
  const list = [set[0]]
  for (let i = 1; i < 3; i++) {
    const action = set[i]
    if (action === ACTION_NONE) continue
    const properties = set[i + 2]
    if (properties & MASK_ACTION_REQUIRES_CHARGE) continue
    if (getSkillLevel(champion, ACTION_SKILL_INDEX[action]) >= properties) list.push(action)
  }
  return list
}

/** What melee actions need from the creature system (F0402's target). */
export interface MeleeTargets {
  meleeAttack(championIndex: number, hitProbability: number, damageFactor: number, skillIndex: number): number | 'cantReach' | null
}

/** F0407's result: whether it ends the tick, and what the action area shows (G0513_i_ActionDamage). */
export interface ActionResult {
  readonly performed: boolean
  readonly damage: number | 'cantReach' | null
}

/**
 * Port of F0407_MENUS_IsActionPerformed for melee and empty-hand actions,
 * with F0391's defense change. Every action costs stamina, disables the
 * action hand for its G0491_auc_Graphic560_ActionDisabledTicks (defending
 * actions like Parry raise the champion's defense meanwhile) and teaches
 * its skill.
 *
 *   - Melee actions attack the creature in front of the champion (F0402,
 *     F0231); a back-row champion behind another one can't reach. With
 *     nothing to hit, cooldown and experience are halved. Swing, Chop,
 *     Kick, Bash, Hack and Berzerk at a closed door bash it instead, for 6
 *     ticks: the champion's strength may break it 2 ticks later (F0232).
 *   - War Cry would frighten creatures (F0401, not modelled yet).
 *   - Throw turns the champion to face ahead and throws the action hand's
 *     object (F0328) from the party's side the champion stands on. Once the
 *     action is enabled again the hand is refilled from the quiver (F0259).
 *   - Lightning, Dispell, Fireball, Spit and Invoke cast a projectile
 *     spell (F0327) for 7 - skill level mana (weaker with less mana);
 *     Spellshield and Fireshield shield the party for 280 ticks (F0403,
 *     4 mana); Window gives a short Thieves Eye; Light a magic light.
 *     These use up a charge of the action hand's object (F0405).
 *   - Other actions (Shoot, Heal, Freeze Life, Fluxcage...) only cost
 *     stamina and time for now.
 *
 * A performed action ends the tick early (F0371).
 */
export function performAction(
  engine: TickEngine,
  map: DungeonMap,
  party: Party,
  targets: MeleeTargets,
  projectiles: Projectiles,
  experience: ExperienceContext,
  championIndex: number,
  action: number,
): ActionResult {
  const champion = party.champions[championIndex]
  if (!champion?.currentHealth) return { performed: false, damage: null }
  // F0391: the action's defense applies until its cooldown ends (F0253).
  champion.actionDefense += ACTION_DEFENSE[action]
  const target = relativeSquare(champion.direction, 1, 0, party.x, party.y)
  let disabledTicks = ACTION_DISABLED_TICKS[action]
  const stamina = ACTION_STAMINA[action] + random(2)
  const skill = ACTION_SKILL_INDEX[action]
  let experienceGain = ACTION_EXPERIENCE_GAIN[action]
  let performed = true
  let damage: ActionResult['damage'] = null

  // Fire, air, earth, water and wizard actions cost 7 mana less the skill level (at least 1).
  let requiredMana = (skill >= SKILL_FIRE && skill <= SKILL_WATER) || skill === SKILL_WIZARD ? 7 - Math.min(6, getSkillLevel(champion, skill)) : 0

  const bashesClosedDoor =
    DOOR_BASHING_ACTIONS.includes(action) &&
    getSquareType(map, target.x, target.y) === Element.Door &&
    getDoor(map, target.x, target.y)!.closed === 1
  if (bashesClosedDoor) {
    requestPlaySound(Sound.CombatAttack, party.mapIndex, party.x, party.y, SoundMode.PlayIfPrioritized)
    disabledTicks = 6
    isDoorDestroyedByAttack(engine, map, target.x, target.y, getStrength(champion, Slot.ActionHand), false, 2)
    requestPlaySound(Sound.WoodenThud, party.mapIndex, party.x, party.y, SoundMode.PlayOneTickLater)
  } else if (MELEE_ACTIONS.includes(action)) {
    // F0402 starts with the swing's sound, hit or miss.
    requestPlaySound(Sound.CombatAttack, party.mapIndex, party.x, party.y, SoundMode.PlayIfPrioritized)
    damage = targets.meleeAttack(championIndex, ACTION_HIT_PROBABILITY[action], ACTION_DAMAGE_FACTOR[action], skill)
    if (damage === null || damage === 'cantReach') {
      performed = false
      experienceGain >>= 1
      disabledTicks >>= 1
    }
  } else if (action === Action.BlowHorn) {
    requestPlaySound(Sound.BlowHorn, map.index, target.x, target.y, SoundMode.PlayImmediately)
    // F0401_MENUS_IsGroupFrightenedByAction: not modelled yet.
    performed = false
  } else if (action === Action.WarCry) {
    requestPlaySound(Sound.WarCry, map.index, target.x, target.y, SoundMode.PlayImmediately)
    // F0401_MENUS_IsGroupFrightenedByAction: not modelled yet.
    performed = false
  } else if (SPELL_PROJECTILE_ACTIONS.includes(action)) {
    // Lightning, Dispell, Fireball, Spit, Invoke (a random spell, mostly fireballs).
    let kineticEnergy: number = action === Action.Lightning ? 180 : action === Action.Spit ? 250 : 150
    let type: ExplosionType = action === Action.Lightning ? ExplosionType.LightningBolt : action === Action.Dispell ? ExplosionType.HarmNonMaterial : ExplosionType.Fireball
    if (action === Action.Invoke) {
      kineticEnergy = random(128) + 100
      type = ([ExplosionType.PoisonBolt, ExplosionType.PoisonCloud, ExplosionType.HarmNonMaterial] as const)[random(6)] ?? ExplosionType.Fireball
    }
    // F0406_MENUS_SetChampionDirectionToPartyDirection.
    champion.direction = party.direction
    // Short of mana, the spell is weaker and takes what mana is left.
    if (champion.currentMana < requiredMana) {
      kineticEnergy = Math.max(2, Math.trunc((champion.currentMana * kineticEnergy) / requiredMana))
      requiredMana = champion.currentMana
    }
    // F0327_CHAMPION_IsProjectileSpellCast.
    if (champion.currentMana < requiredMana) {
      performed = false
      experienceGain >>= 1
    } else {
      champion.currentMana -= requiredMana
      shootSpellProjectile(party, projectiles, champion, type, kineticEnergy)
    }
    decrementCharges(champion)
  } else if (action === Action.Spellshield || action === Action.Fireshield) {
    // F0403 with mana: 280 ticks of shield (half as long, and a failure, with under 4 mana).
    if (!castSpellOrFireShield(engine, party, champion, action === Action.Spellshield, 280, true)) {
      experienceGain >>= 2
      disabledTicks >>= 1
    } else {
      decrementCharges(champion)
    }
  } else if (action === Action.Window) {
    // A short Thieves Eye: 5 to 12 + skill level ticks.
    party.thievesEyeCount++
    engine.schedule(random(getSkillLevel(champion, skill) + 8) + 5, EventType.ThievesEye, {})
    decrementCharges(champion)
  } else if (action === Action.Light) {
    party.magicalLightAmount += lightAmount(2)
    createLightEvent(engine, -2, 2500)
    decrementCharges(champion)
  } else if (action === Action.Throw) {
    // F0406_MENUS_SetChampionDirectionToPartyDirection.
    champion.direction = party.direction
    // Champions in the right-hand cells throw from the right.
    const side = champion.cell === normalizeDirection(party.direction + 1) || champion.cell === normalizeDirection(party.direction + 2) ? 1 : 0
    performed = throwObject({ party, engine, projectiles, experience }, championIndex, Slot.ActionHand, side)
    // F0328 scheduled the cooldown; Throw adds none (it would reset the refill, as F0330 does).
    if (performed) champion.enableActionEvent!.payload.refillSlot = Slot.ActionHand
  }

  if (disabledTicks) disableAction(engine, party, championIndex, disabledTicks)
  if (stamina) decrementStamina(champion, stamina)
  if (experienceGain) addSkillExperience(experience, championIndex, skill, experienceGain)
  champion.actionIndex = action
  return { performed, damage }
}
