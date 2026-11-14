import { random } from '../core/random.ts'
import { CHAMPION_COLORS, TEXTS } from '../data/tables.ts'
import type { Party } from '../dungeon/party.ts'
import { Skill, Statistic, getSkillLevel } from './champion.ts'

/** What F0304 needs from the rest of the game. */
export interface ExperienceContext {
  readonly party: Party
  /** G0313_ul_GameTime. */
  readonly gameTime: () => number
  /** MAP.C.Difficulty: deeper levels teach faster. */
  readonly mapDifficulty: () => number
  /** F0047_TEXT_MESSAGEAREA_PrintMessage, for the level-up announcement. */
  readonly messages: { printLineFeed(): void; printMessage(color: number, text: string): void }
}

/** C61_TEXT .. C68_TEXT: the level-up message around the champion's name, 2 per base skill. */
const TEXT_FIRST_LEVEL_GAINED = 61
const SKILL_SWING = 4
const SKILL_SHOOT = 11

/**
 * Port of F0304_CHAMPION_AddSkillExperience. Experience goes to the skill
 * and, for hidden skills, its base class too; it also adds temporary
 * experience (recent practice). Combat skills learn half as fast with no
 * creature attacking in the last 150 ticks, twice as fast with one in the
 * last 25, and everything is multiplied by the map difficulty.
 *
 * Gaining a base-class level raises statistics by class: fighters get
 * strength, ninjas dexterity, priests and wizards wisdom, mana and
 * anti-magic; everyone gets health, stamina and, sometimes, vitality and
 * anti-fire. The message area announces it in the champion's colour,
 * and the skill shows light green in the inventory until the champion's
 * skills have been looked at (G2016_ai_SkillRecentlyUpgraded).
 */
export function addSkillExperience(ctx: ExperienceContext, championIndex: number, skill: number, experience: number): void {
  const { party } = ctx
  const gameTime = ctx.gameTime()
  const combatSkill = skill >= SKILL_SWING && skill <= SKILL_SHOOT
  if (combatSkill && party.lastCreatureAttackTime < gameTime - 150) experience >>= 1
  if (!experience) return
  const difficulty = ctx.mapDifficulty()
  if (difficulty) experience *= difficulty
  const champion = party.champions[championIndex]
  const baseSkill = skill >= SKILL_SWING ? (skill - SKILL_SWING) >> 2 : skill
  const levelBefore = getSkillLevel(champion, baseSkill, true, true)
  if (skill >= SKILL_SWING && party.lastCreatureAttackTime > gameTime - 25) experience <<= 1
  champion.skillExperience[skill] += experience
  if (champion.temporaryExperience[skill] < 32000) champion.temporaryExperience[skill] += Math.min(Math.max(experience >> 3, 1), 100)
  if (skill >= SKILL_SWING) champion.skillExperience[baseSkill] += experience
  let levelAfter = getSkillLevel(champion, baseSkill, true, true)
  if (levelAfter <= levelBefore) return

  const baseSkillLevel = levelAfter
  const minorIncrease = random(2)
  const majorIncrease = 1 + random(2)
  let vitalityAmount = random(2)
  if (baseSkill !== Skill.Priest) vitalityAmount &= levelAfter // Only on odd levels.
  const stats = champion.statistics
  stats[Statistic.Vitality].maximum += vitalityAmount
  let staminaAmount = champion.maximumStamina
  stats[Statistic.AntiFire].maximum += random(2) & ~levelAfter // Only on even levels.
  const addMana = () => {
    champion.maximumMana = Math.min(champion.maximumMana + Math.min(random(4), baseSkillLevel - 1), 900)
    stats[Statistic.AntiMagic].maximum += random(4)
  }
  switch (baseSkill) {
    case Skill.Fighter:
      staminaAmount >>= 4
      levelAfter *= 3
      stats[Statistic.Strength].maximum += majorIncrease
      stats[Statistic.Dexterity].maximum += minorIncrease
      break
    case Skill.Ninja:
      staminaAmount = Math.trunc(staminaAmount / 21)
      levelAfter <<= 1
      stats[Statistic.Strength].maximum += minorIncrease
      stats[Statistic.Dexterity].maximum += majorIncrease
      break
    case Skill.Wizard:
      staminaAmount >>= 5
      champion.maximumMana += levelAfter + (levelAfter >> 1)
      stats[Statistic.Wisdom].maximum += majorIncrease
      addMana()
      break
    case Skill.Priest:
      staminaAmount = Math.trunc(staminaAmount / 25)
      champion.maximumMana += levelAfter
      levelAfter += (levelAfter + 1) >> 1
      stats[Statistic.Wisdom].maximum += minorIncrease
      addMana()
      break
  }
  champion.maximumHealth = Math.min(champion.maximumHealth + levelAfter + random((levelAfter >> 1) + 1), 999)
  champion.maximumStamina = Math.min(champion.maximumStamina + staminaAmount + random((staminaAmount >> 1) + 1), 9999)

  champion.skillRecentlyUpgraded[baseSkill] = true
  const color = CHAMPION_COLORS[championIndex]
  ctx.messages.printLineFeed()
  ctx.messages.printMessage(color, TEXTS[TEXT_FIRST_LEVEL_GAINED + baseSkill * 2])
  ctx.messages.printMessage(color, champion.name)
  ctx.messages.printMessage(color, TEXTS[TEXT_FIRST_LEVEL_GAINED + baseSkill * 2 + 1])
}
