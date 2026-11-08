import type { TickEngine } from '../core/tickEngine.ts'
import type { Party } from '../dungeon/party.ts'
import type { Dungeon } from '../dungeon/mockMap.ts'
import type { Mover } from '../dungeon/move.ts'
import type { ObjectPool } from '../items/objectPool.ts'
import { castFootprints, castInvisibility, castPartyShield, castSpellOrFireShield, castThievesEye } from './partySpells.ts'
import type { ExplosionType, Projectiles } from '../dungeon/projectiles.ts'
import { type Champion, Slot, Statistic, equip, getSkillLevel } from '../party/champion.ts'
import { type Item, ThingType, iconIndex, itemWeight } from '../items/items.ts'
import { disableAction } from '../party/championActions.ts'
import { type ExperienceContext, addSkillExperience } from '../party/experience.ts'
import { SPELLS, SYMBOL_BASE_MANA_COST, SYMBOL_MANA_COST_MULTIPLIER, TEXTS } from '../data/tables.ts'
import type { MessageArea } from '../ui/messageArea.ts'
import { createLightEvent, lightAmount } from './light.ts'
import { FIRST_SYMBOL_CHARACTER, SYMBOL_STEP_COUNT, SymbolStep, runeOf } from './runes.ts'

/** C195_ICON_POTION_EMPTY_FLASK. */
const ICON_EMPTY_FLASK = 195

/** DEFS.H C1_SPELL_KIND_POTION .. C3_SPELL_KIND_OTHER. */
export const SpellKind = { Potion: 1, Projectile: 2, Other: 3 } as const

/** DEFS.H C0_SPELL_TYPE_OTHER_LIGHT .. C8_SPELL_TYPE_OTHER_FIRESHIELD. */
export const OtherSpellType = {
  Light: 0,
  Darkness: 1,
  ThievesEye: 2,
  Invisibility: 3,
  PartyShield: 4,
  MagicTorch: 5,
  Footprints: 6,
  Zokathra: 7,
  FireShield: 8,
} as const

export interface Spell {
  /** Name from the Dungeon Master manual (not in the game data). */
  readonly name: string
  /** Runes after the power rune, e.g. [FUL, IR] for Fireball. */
  readonly runes: readonly number[]
  readonly baseRequiredSkillLevel: number
  readonly skillIndex: number
  /** M067_SPELL_KIND. */
  readonly kind: number
  /** M068_SPELL_TYPE: potion type, explosion type or OtherSpellType, by kind. */
  readonly type: number
  /** M069_SPELL_DISABLED_TICKS: ticks the caster's actions are disabled for. */
  readonly duration: number
}

/** Names for G0487_as_Graphic560_Spells, in table order. */
const SPELL_NAMES = [
  'Party Shield',
  'Magic Footprints',
  'Invisibility',
  'Poison Cloud',
  "Thieves' Eye",
  'Lightning Bolt',
  'Light',
  'Magic Torch',
  'Fireball',
  'Ku Potion (Strength)',
  'Fire Shield',
  'Harm Non-Material',
  'Poison Bolt',
  'Darkness',
  'Open Door',
  'Ya Potion (Shield)',
  'Mon Potion (Stamina)',
  'Dane Potion (Wisdom)',
  'Neta Potion (Vitality)',
  'Vi Potion (Health)',
  'Antivenin',
  'Ros Potion (Dexterity)',
  'Ee Potion (Mana)',
  'Ven Potion (Poison)',
  'Zokathra',
] as const

/** The 25 spells of G0487 (data/tables.ts), decoded. */
export const SPELL_TABLE: readonly Spell[] = SPELLS.map((s, i) => {
  const runes: number[] = []
  for (let shift = 16; shift >= 0; shift -= 8) {
    const character = (s.symbols >> shift) & 0xff
    if (character) runes.push(character - FIRST_SYMBOL_CHARACTER)
  }
  return {
    name: SPELL_NAMES[i],
    runes,
    baseRequiredSkillLevel: s.baseRequiredSkillLevel,
    skillIndex: s.skillIndex,
    kind: s.attributes & 0x000f,
    type: (s.attributes >> 4) & 0x003f,
    duration: (s.attributes >> 10) & 0x003f,
  }
})

/** What casting a spell needs to touch. */
export interface MagicContext {
  readonly party: Party
  readonly engine: TickEngine
  readonly projectiles: Projectiles
  readonly messages: MessageArea
  readonly experience: ExperienceContext
  /** For Zokathra: the junk record it takes (F0166), and the floor it may fall on (F0267). */
  readonly dungeon: Dungeon
  readonly objects: ObjectPool
  readonly mover: Mover
}

/** C51_JUNK_ZOKATHRA. */
const JUNK_ZOKATHRA = 51

/**
 * F0399's mana cost for rune `index` of the champion's current symbol step:
 * the base cost, scaled after the first step by the power rune's
 * multiplier (in eighths, rounded down).
 */
export function symbolManaCost(champion: Champion, index: number): number {
  const step = champion.symbolStep
  const cost = SYMBOL_BASE_MANA_COST[step][index]
  if (step === SymbolStep.Power) return cost
  return (cost * SYMBOL_MANA_COST_MULTIPLIER[champion.symbols[0]]) >> 3
}

/**
 * Port of F0399_MENUS_AddChampionSymbol: pay for and key rune `index` (0-5)
 * of the current step. Does nothing if the champion lacks the mana. After
 * the fourth rune the step wraps to power, and the next rune starts over.
 */
export function addChampionSymbol(champion: Champion, index: number): boolean {
  const step = champion.symbolStep
  const cost = symbolManaCost(champion, index)
  if (cost > champion.currentMana) return false
  champion.currentMana -= cost
  champion.symbols.length = step
  champion.symbols.push(runeOf(step, index))
  champion.symbolStep = (step + 1) % SYMBOL_STEP_COUNT
  return true
}

/** Port of F0400_MENUS_DeleteChampionSymbol. The mana is not refunded. */
export function deleteChampionSymbol(champion: Champion): void {
  if (!champion.symbols.length) return
  champion.symbolStep = (champion.symbolStep + SYMBOL_STEP_COUNT - 1) % SYMBOL_STEP_COUNT
  champion.symbols.length = champion.symbolStep
}

/**
 * Port of F0409_MENUS_GetSpellFromSymbols: match the runes after the power
 * rune against the spell table. A lone power rune is never a spell.
 */
export function getSpellFromSymbols(symbols: readonly number[]): Spell | null {
  if (symbols.length < 2) return null
  const key = symbols.slice(1).join(',')
  return SPELL_TABLE.find((spell) => spell.runes.join(',') === key) ?? null
}

/** F0412 results (DEFS.H C0_SPELL_CAST_FAILURE ..). */
export const SpellCastResult = { Failure: 0, Success: 1, FailureNeedsFlask: 3 } as const
export type SpellCastResult = (typeof SpellCastResult)[keyof typeof SpellCastResult]

/** F0410 failure types. */
const SpellFailure = { NeedsMorePractice: 0, MeaninglessSpell: 1, NeedsFlaskInHand: 10 } as const
type SpellFailure = (typeof SpellFailure)[keyof typeof SpellFailure]

const COLOR_CYAN = 4
/** C51_TEXT-C58_TEXT: each failure message is a prefix, the champion's name and the rest. */
const Text = { NeedsMoreWizardPractice: 51, NeedsMorePriestPractice: 53, MeaninglessSpell: 55, NeedsFlaskInHand: 57 } as const
/** C03_SKILL_WIZARD. */
const SKILL_WIZARD = 3

/** M003_RANDOM: 0 .. n - 1. */
const random = (n: number) => Math.floor(Math.random() * n)

/** Port of F0410_MENUS_PrintSpellFailureMessage, with the 3.6 texts. */
function printSpellFailureMessage(messages: MessageArea, champion: Champion, failure: SpellFailure, skillIndex: number): void {
  let text: number
  if (failure === SpellFailure.NeedsMorePractice) {
    const baseSkill = skillIndex > SKILL_WIZARD ? (skillIndex - 4) >> 2 : skillIndex
    text = baseSkill === SKILL_WIZARD ? Text.NeedsMoreWizardPractice : Text.NeedsMorePriestPractice
  } else text = failure === SpellFailure.MeaninglessSpell ? Text.MeaninglessSpell : Text.NeedsFlaskInHand
  messages.printLineFeed()
  messages.printMessage(COLOR_CYAN, TEXTS[text])
  messages.printMessage(COLOR_CYAN, champion.name)
  messages.printMessage(COLOR_CYAN, TEXTS[text + 1])
}

/**
 * Port of F0412_MENUS_GetChampionSpellCastResult. The keyed runes' mana is
 * already spent, so a failed spell fizzles and wastes it.
 *
 * Each missing skill level is a wisdom roll that can fail with "needs more
 * practice" (which still teaches a little). A successful spell teaches its
 * skill and disables the caster's action hand for the spell's duration
 * (F0330). A potion spell fills an empty flask in hand. Not modelled yet:
 * the effects of party shield, fire shield,
 * invisibility, thieves' eye, footprints and Zokathra (cast, but do nothing).
 */
export function castChampionSpell(ctx: MagicContext, championIndex: number): SpellCastResult {
  const { party, messages } = ctx
  if (championIndex >= party.champions.length) return SpellCastResult.Failure
  const champion = party.champions[championIndex]
  if (!champion.currentHealth) return SpellCastResult.Failure

  const spell = getSpellFromSymbols(champion.symbols)
  if (!spell) {
    printSpellFailureMessage(messages, champion, SpellFailure.MeaninglessSpell, 0)
    return SpellCastResult.Failure
  }
  /** Symbols[0] - '_': 1 (LO) .. 6 (MON). */
  const powerOrdinal = champion.symbols[0] + 1
  const requiredSkillLevel = spell.baseRequiredSkillLevel + powerOrdinal
  // Harder spells, and more powerful castings, teach more.
  const experience =
    random(8) + (requiredSkillLevel << 4) + (((powerOrdinal - 1) * spell.baseRequiredSkillLevel) << 3) + requiredSkillLevel * requiredSkillLevel
  let skillLevel = getSkillLevel(champion, spell.skillIndex)
  if (skillLevel < requiredSkillLevel) {
    const wisdom = champion.statistics[Statistic.Wisdom].current
    for (let missing = requiredSkillLevel - skillLevel; missing > 0; missing--) {
      if (random(128) > Math.min(wisdom + 15, 115)) {
        addSkillExperience(ctx.experience, championIndex, spell.skillIndex, experience >> (requiredSkillLevel - skillLevel))
        printSpellFailureMessage(messages, champion, SpellFailure.NeedsMorePractice, spell.skillIndex)
        return SpellCastResult.Failure
      }
    }
  }

  switch (spell.kind) {
    case SpellKind.Potion: {
      // F0411_MENUS_GetEmptyFlaskInHand: the action hand's, else the ready hand's.
      const flask = [champion.slots[Slot.ActionHand], champion.slots[Slot.ReadyHand]].find((item) => item && iconIndex(item) === ICON_EMPTY_FLASK)
      if (!flask) {
        printSpellFailureMessage(messages, champion, SpellFailure.NeedsFlaskInHand, 0)
        return SpellCastResult.FailureNeedsFlask
      }
      const emptyWeight = itemWeight(flask)
      flask.type = spell.type
      flask.power = random(16) + powerOrdinal * 40
      champion.load += itemWeight(flask) - emptyWeight
      break
    }
    case SpellKind.Projectile:
      champion.direction = party.direction
      if (spell.type === 4 /* C4_SPELL_TYPE_PROJECTILE_OPEN_DOOR */) skillLevel <<= 1
      castProjectileSpell(ctx, champion, spell.type as ExplosionType, clamp(21, (powerOrdinal + 2) * (4 + (skillLevel << 1)), 255))
      break
    case SpellKind.Other:
      castOtherSpell(ctx, championIndex, spell.type, powerOrdinal, (powerOrdinal + 1) << 2)
  }
  addSkillExperience(ctx.experience, championIndex, spell.skillIndex, experience)
  disableAction(ctx.engine, party, championIndex, spell.duration)
  return SpellCastResult.Success
}

/**
 * F0327_CHAMPION_IsProjectileSpellCast + F0326_CHAMPION_ShootProjectile.
 * Champions with more maximum mana launch spells that lose less energy per
 * step. The projectile starts in the front cell on the caster's side.
 * The party then can't step in the projectile's direction for 4 ticks, so
 * it doesn't run into it (CHANGE8_07_FIX).
 */
function castProjectileSpell(ctx: MagicContext, champion: Champion, type: ExplosionType, kineticEnergy: number): void {
  shootSpellProjectile(ctx.party, ctx.projectiles, champion, type, kineticEnergy)
}

/** The launching part of F0327 + F0326, also for weapons' spell actions (F0407). */
export function shootSpellProjectile(party: Party, projectiles: Projectiles, champion: Champion, type: ExplosionType, kineticEnergy: number): void {
  let stepEnergy = 10 - Math.min(8, champion.maximumMana >> 3)
  if (kineticEnergy < stepEnergy << 2) {
    kineticEnergy += 3
    stepEnergy--
  }
  shootProjectile(party, projectiles, champion, type, kineticEnergy, 90, stepEnergy)
}

/**
 * Port of F0326_CHAMPION_ShootProjectile: a spell or object leaves the
 * front cell on the champion's side, the way the champion faces; the
 * party then can't step that way for 4 ticks (CHANGE8_07_FIX).
 */
export function shootProjectile(party: Party, projectiles: Projectiles, champion: Champion, thing: ExplosionType | Item, kineticEnergy: number, attack: number, stepEnergy: number): void {
  const direction = champion.direction
  const cell = ((((champion.cell - direction + 1) & 2) >> 1) + direction) & 3
  projectiles.create(thing, party.mapIndex, party.x, party.y, cell, direction, kineticEnergy, attack, stepEnergy)
  party.projectileDisabledMovementTicks = 4
  party.lastProjectileDisabledMovementDirection = direction
}

/**
 * F0412, C3_SPELL_KIND_OTHER: light and darkness; the party shield; the
 * fire shield, of power squared + 100 ticks (F0403, no mana); Zokathra,
 * an object that goes in an empty hand, or else falls at the party's feet.
 */
function castOtherSpell(ctx: MagicContext, championIndex: number, type: number, powerOrdinal: number, spellPower: number): void {
  const { party, engine } = ctx
  const champion = party.champions[championIndex]
  switch (type) {
    case OtherSpellType.PartyShield:
      castPartyShield(engine, party, spellPower)
      break
    case OtherSpellType.Footprints:
      castFootprints(engine, party, powerOrdinal, spellPower)
      break
    case OtherSpellType.ThievesEye:
      castThievesEye(engine, party, spellPower)
      break
    case OtherSpellType.Invisibility:
      castInvisibility(engine, party, spellPower)
      break
    case OtherSpellType.FireShield:
      castSpellOrFireShield(engine, party, champion, false, spellPower * spellPower + 100, false)
      break
    case OtherSpellType.Zokathra: {
      if (!ctx.objects.getUnusedThing(ThingType.Junk, ctx.dungeon, party)) break
      const zokathra: Item = { thingType: ThingType.Junk, type: JUNK_ZOKATHRA }
      const slot = !champion.slots[Slot.ReadyHand] ? Slot.ReadyHand : !champion.slots[Slot.ActionHand] ? Slot.ActionHand : null
      if (slot !== null) party.magicalLightAmount += equip(champion, slot, zokathra, itemWeight)
      else ctx.mover.placeObject(zokathra, party.mapIndex, party.x, party.y, 0)
      break
    }
    case OtherSpellType.Light: {
      const lightPower = (spellPower >> 1) - 1
      party.magicalLightAmount += lightAmount(lightPower)
      createLightEvent(engine, -lightPower, 10000 + ((spellPower - 8) << 9))
      break
    }
    case OtherSpellType.MagicTorch: {
      const lightPower = (spellPower >> 2) + 1
      party.magicalLightAmount += lightAmount(lightPower)
      createLightEvent(engine, -lightPower, 2000 + ((spellPower - 3) << 7))
      break
    }
    case OtherSpellType.Darkness: {
      const lightPower = spellPower >> 2
      party.magicalLightAmount -= lightAmount(lightPower)
      createLightEvent(engine, lightPower, 98)
      break
    }
  }
}

/** F0026_MAIN_GetBoundedValue. */
const clamp = (min: number, value: number, max: number) => Math.min(Math.max(value, min), max)

/**
 * Port of F0408_MENUS_GetClickOnSpellCastResult: cast the magic caster's
 * runes, then clear them, unless the spell failed for want of a flask.
 */
export function castMagicCasterSpell(ctx: MagicContext): SpellCastResult {
  const casterIndex = ctx.party.magicCasterIndex
  const champion = ctx.party.champions[casterIndex]
  const result = castChampionSpell(ctx, casterIndex)
  if (result === SpellCastResult.FailureNeedsFlask) return SpellCastResult.Failure
  champion.symbols = []
  champion.symbolStep = 0
  return result
}
