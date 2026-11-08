import { CREATURE_INFO } from '../data/tables.ts'

/** DEFS.H creature types (C00_CREATURE_.. ), with their Dungeon Master names. */
export const CreatureType = {
  GiantScorpion: 0,
  SwampSlime: 1,
  Giggler: 2,
  WizardEye: 3,
  PainRat: 4,
  Ruster: 5,
  Screamer: 6,
  Rockpile: 7,
  Ghost: 8,
  StoneGolem: 9,
  Mummy: 10,
  BlackFlame: 11,
  Skeleton: 12,
  Couatl: 13,
  Vexirk: 14,
  MagentaWorm: 15,
  Trolin: 16,
  GiantWasp: 17,
  AnimatedArmour: 18,
  Materializer: 19,
  WaterElemental: 20,
  Oitu: 21,
  Demon: 22,
  LordChaos: 23,
  RedDragon: 24,
  LordOrder: 25,
  GreyLord: 26,
} as const
export type CreatureType = (typeof CreatureType)[keyof typeof CreatureType]

export const CREATURE_NAMES: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(CreatureType).map(([name, type]) => [type, name.replace(/([a-z])([A-Z])/g, '$1 $2')]),
)

/** CREATURE_INFO Attributes bit 0-1 (MASK0x0003_SIZE): how much of a square one creature fills. */
export const CreatureSize = { Quarter: 0, Half: 1, Full: 2 } as const

/** C255_IMMOBILE in CREATURE_INFO.MovementTicks. */
export const IMMOBILE = 255

/** Attributes flags (DEFS.H MASK0x0004_SIDE_ATTACK ..). */
export const CreatureAttribute = {
  SideAttack: 0x0004,
  PreferBackRow: 0x0008,
  AttackAnyChampion: 0x0010,
  Levitation: 0x0020,
  NonMaterial: 0x0040,
  /** MASK0x0400_KEEP_THROWN_SHARP_WEAPONS: daggers, arrows... thrown at the creature stay with its group. */
  KeepThrownSharpWeapons: 0x0400,
  SeeInvisible: 0x0800,
  NightVision: 0x1000,
  Archenemy: 0x2000,
} as const

/** GraphicInfo flags (DEFS.H MASK0x0004_FLIP_NON_ATTACK ..). */
export const CreatureGraphic = {
  FlipNonAttack: 0x0004,
  Side: 0x0008,
  Back: 0x0010,
  Attack: 0x0020,
  FlipAttack: 0x0200,
  FlipDuringAttack: 0x0400,
} as const

export type CreatureInfo = (typeof CREATURE_INFO)[number]

export const creatureInfo = (type: number): CreatureInfo => CREATURE_INFO[type]

/** Decoded fields (DEFS.H M051-M064 and the masks above). */
export const creatureSize = (info: CreatureInfo) => info.attributes & 0x0003
/** M051_CREATURE_HEIGHT: compared with a vertical door's state to see if the creature fits under it. */
export const creatureHeight = (info: CreatureInfo) => (info.attributes >> 7) & 0x0003
export const sightRange = (info: CreatureInfo) => info.ranges & 0x000f
export const smellRange = (info: CreatureInfo) => (info.ranges >> 8) & 0x000f
/** M056_ATTACK_RANGE: 1 for melee, more for creatures that cast spells. */
export const attackRange = (info: CreatureInfo) => info.ranges >> 12
export const fearResistance = (info: CreatureInfo) => (info.properties >> 4) & 0x000f
/** M059_WARINESS: wary creatures (10+) don't step into teleporters to maps they can't live on. */
export const wariness = (info: CreatureInfo) => info.properties >> 12
/** M062/M063/M064 animation timings. */
export const nextBehaviorUpdateAfterAttackTicks = (info: CreatureInfo) => info.animationTicks & 0x000f
export const nextNonAttackAspectUpdateTicks = (info: CreatureInfo) => (info.animationTicks >> 4) & 0x000f
export const nextAttackAspectUpdateTicks = (info: CreatureInfo) => (info.animationTicks >> 8) & 0x000f
/** M052/M053: how far a creature's bitmap may jitter from its position. */
export const maximumHorizontalOffset = (info: CreatureInfo) => (info.graphicInfo >> 12) & 0x0003
export const maximumVerticalOffset = (info: CreatureInfo) => (info.graphicInfo >> 14) & 0x0003
export const hasAttribute = (info: CreatureInfo, mask: number) => (info.attributes & mask) !== 0
