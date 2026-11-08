/**
 * Generates src/data/tables.ts, the game's data tables, from the Amiga DM
 * 3.6 (A36M) source and GRAPHICS.DAT:
 *
 *   npm run port-a36m-tables
 *   node tools/port-a36m-tables.ts [preprocessed A36M source dir] [Graphics.DAT]
 *
 * Defaults: ../ReDMCSB_pp/A36M (tools/redmcsb-pp.py output) and
 * ../data-a36m/Graphics.DAT. 3.6 initialises these tables in its source:
 * each one is read from its C initialiser, with DEFS.H's #define constants resolved. The
 * object names, action names and texts are 3.6's English ones, graphics
 * #694, #699 and #700.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'

const sourceDir = process.argv[2] ?? fileURLToPath(new URL('../../ReDMCSB_pp/A36M/', import.meta.url))
const datPath = process.argv[3] ?? fileURLToPath(new URL('../../data-a36m/Graphics.DAT', import.meta.url))
const output = fileURLToPath(new URL('../src/data/tables.ts', import.meta.url))

const read = (file: string) => readFileSync(join(sourceDir, file), 'latin1').replace(/\r/g, '')

/* ------------------------------------------------------- C initialisers */

type Value = number | Value[]

const defineSources = new Map<string, string>()
for (const m of read('DEFS.H').matchAll(/^#define\s+(\w+)[ \t]+([^\n]*?)\s*(?:\/\*.*)?$/gm)) defineSources.set(m[1], m[2])
// COMPILE.H: the null pointer some initialisers end with (G0060's sound buffers).
defineSources.set('NULL', '0')
const defines = new Map<string, number>()

/** Evaluate a constant C expression: numbers, character literals, DEFS.H constants and operators. */
function evaluate(expression: string): number {
  const js = expression
    .replace(/'(\\?.)'/gs, (_, c: string) => String(c === '\\0' ? 0 : c.length === 2 ? { n: 10, t: 9, '\\': 92, "'": 39 }[c[1]]! : c.charCodeAt(0)))
    .replace(/\b(0x[0-9a-f]+|\d+)[lu]+\b/gi, '$1')
    .replace(/\b[A-Za-z_]\w*\b/g, (name) => String(define(name)))
  if (!/^[\s\d()x a-fA-F+\-*/%|&^~<>]*$/.test(js)) throw new Error(`Can't evaluate ${expression}`)
  return Function(`return (${js})`)() as number
}

function define(name: string): number {
  let value = defines.get(name)
  if (value === undefined) {
    const source = defineSources.get(name)
    if (source === undefined) throw new Error(`Unknown constant ${name}`)
    value = evaluate(source)
    defines.set(name, value)
  }
  return value
}

/** The initialiser of global `name` (declared in `file`), as nested arrays. */
function initializer(file: string, name: string): Value[] {
  const source = read(file).replace(/\/\*.*?\*\//gs, '')
  const start = new RegExp(`^[\\w ]+\\b${name}\\b[^=;\\n]*=\\s*\\{`, 'm').exec(source)
  if (!start) throw new Error(`${name} isn't initialised in ${file}`)
  let i = start.index + start[0].length
  const parse = (): Value[] => {
    const items: Value[] = []
    let expression = ''
    const flush = () => {
      if (expression.trim()) items.push(evaluate(expression))
      expression = ''
    }
    while (i < source.length) {
      const c = source[i++]
      if (c === "'") {
        const end = source.indexOf("'", source[i] === '\\' ? i + 2 : i + 1)
        expression += source.slice(i - 1, end + 1)
        i = end + 1
      } else if (c === '{') items.push(parse())
      else if (c === ',') flush()
      else if (c === '}') {
        flush()
        return items
      } else expression += c
    }
    throw new Error(`Unterminated initialiser for ${name}`)
  }
  return parse()
}

const flat = (file: string, name: string) => initializer(file, name) as number[]
const rows = (file: string, name: string) => initializer(file, name) as number[][]

/** The NUL-terminated strings of a char[n][m] table. */
const strings = (table: number[][]) => table.map((chars) => String.fromCharCode(...chars.slice(0, (chars.indexOf(0) + 1 || chars.length + 1) - 1)))

/* --------------------------------------------------------------- Output */

const hex = (v: number, digits = 4) => `0x${v.toString(16).padStart(digits, '0')}`
const list = (values: readonly (number | string)[]) => `[${values.join(', ')}]`
const quote = (s: string) => `'${s.replace(/[\\']/g, '\\$&').replace(/[^ -~]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)}'`
/** One object literal per row, from the given field names (null skips a column) and formatters. */
const objects = (table: number[][], fields: readonly (string | null)[], format: Record<string, (v: number) => string> = {}) =>
  table.map((row) => `  { ${fields.flatMap((f, k) => (f ? [`${f}: ${(format[f] ?? String)(row[k])}`] : [])).join(', ')} },`).join('\n')

const dat = new GraphicsDat(new Uint8Array(readFileSync(datPath)))
/** F0758: the n-th NUL-terminated string of a text graphic (English). */
const texts = (graphic: number) => new TextDecoder('latin1').decode(dat.raw(graphic)).split('\0')
/** M564_GRAPHIC_OBJECT_NAMES / C699_GRAPHIC_ACTION_NAMES. */
const objectNames = texts(694).slice(0, 199)
const actionNames = texts(699).slice(0, 44)
/** C700_GRAPHIC_TEXTS, read by F0758_TranslateLanguage (the last string is the empty one after the final NUL). */
const gameTexts = texts(700).slice(0, -1)

const fixedPossessions = [...read('DUNGEON.C').matchAll(/\b(G\d+_aui_Graphic559_FixedPossessionsCreature(\d+)\w*)\[/g)]
  .filter((m, k, all) => all.findIndex((n) => n[1] === m[1]) === k)
  .map((m) => `${Number(m[2])}: ${list(flat('DUNGEON.C', m[1]).filter((v) => v !== 0).map((v) => hex(v)))}`)

const creatureAspects = rows('DUNVIEW.C', 'G0219_as_Graphic558_CreatureAspects').map(([first, , coordinateSetTransparentColor, replacementColorSets]) => [
  first,
  coordinateSetTransparentColor >> 4,
  coordinateSetTransparentColor & 15,
  replacementColorSets,
])

const out = `/**
 * Dungeon Master's data tables, from the Amiga 3.6 (A36M) source, where
 * they are initialised in DATA.C, DUNGEON.C, DUNVIEW.C and MENU.C.
 * GENERATED by tools/port-a36m-tables.ts: do not edit by hand.
 */

/**
 * G3088_aui_Palette_TopAndBottomScreen (PALETTE.C): the colours of screen
 * rows 0-32 and 169-199, and of the middle rows when they don't show the
 * dungeon (inventory, dialogs). Amiga $0RGB.
 */
export const INTERFACE_PALETTE: readonly number[] = ${list(flat('PALETTE.C', 'G3088_aui_Palette_TopAndBottomScreen').map((v) => hex(v, 3)))}
/** G3197_pui_ColorPalette: colours 16-31, the mouse pointer sprites' (colour 0 is transparent there). */
export const POINTER_PALETTE: readonly number[] = ${list(flat('PALETTE.C', 'G3197_pui_ColorPalette').map((v) => hex(v, 3)))}
/** G0046_auc_Graphic562_ChampionColor: light green, yellow, red, blue. */
export const CHAMPION_COLORS: readonly number[] = ${list(flat('DATA.C', 'G0046_auc_Graphic562_ChampionColor'))}
/** G2362_auc_PaletteChanges_Invisibility (CHAMDRAW.C): an invisible party's champion icons (F0622); colours 3, 5 and 10 become black. */
export const INVISIBILITY_PALETTE_CHANGES: readonly number[] = ${list(flat('CHAMDRAW.C', 'G2362_auc_PaletteChanges_Invisibility'))}
/** G0498_auc_Graphic560_PaletteChanges_ActionAreaObjectIcon: action icons are black silhouettes on cyan. */
export const ACTION_AREA_ICON_PALETTE: readonly number[] = ${list(flat('ACTIDRAW.C', 'G0498_auc_Graphic560_PaletteChanges_ActionAreaObjectIcon'))}
/**
 * G0042 / G0043 Bitmap_ArrowPointer / HandPointer (IO.C): 32 x 18 sprite
 * images, 4 bit planes one after the other, each 18 rows of 2 words (F1036).
 */
export const ARROW_POINTER: readonly number[] = ${list(flat('IO.C', 'G0042_auc_Graphic562_Bitmap_ArrowPointer'))}
export const HAND_POINTER: readonly number[] = ${list(flat('IO.C', 'G0043_auc_Graphic562_Bitmap_HandPointer'))}
/**
 * G2052_as_MousePointerScreenRegions: x, y, width, height, pointer (0
 * arrow, 1 hand) and champion ordinal (+ 8 on the name strip). The arrow
 * replaces the hand over a champion's status box only while that
 * champion's inventory is open, or over the name if it isn't.
 */
export const POINTER_SCREEN_REGIONS: readonly (readonly number[])[] = ${list(rows('IO.C', 'G2052_as_MousePointerScreenRegions').map(list))}

/** C700_GRAPHIC_TEXTS (English), by DEFS.H C<nn>_ text index. */
export const TEXTS: readonly string[] = ${list(gameTexts.map(quote))}

/** G0039_ai_Graphic562_LightPowerToLightAmount. */
export const LIGHT_POWER_TO_LIGHT_AMOUNT: readonly number[] = ${list(flat('DATA.C', 'G0039_ai_Graphic562_LightPowerToLightAmount'))}
/** G0040_ai_Graphic562_PaletteIndexToLightAmount: the light amount each dungeon view palette needs, brightest (0) to darkest (5). */
export const PALETTE_INDEX_TO_LIGHT_AMOUNT: readonly number[] = ${list(flat('DATA.C', 'G0040_ai_Graphic562_PaletteIndexToLightAmount'))}
/** G0029_auc_Graphic562_ChargeCountToTorchType: added to C004_ICON_WEAPON_TORCH_UNLIT for a lit torch with that many charges (F0033). */
export const CHARGE_COUNT_TO_TORCH_TYPE: readonly number[] = ${list(flat('DATA.C', 'G0029_auc_Graphic562_ChargeCountToTorchType'))}
/** G0038_ai_Graphic562_SlotMasks: which objects fit each slot (30 champion slots, then 8 chest slots). */
export const SLOT_MASKS: readonly number[] = ${list(flat('DATA.C', 'G0038_ai_Graphic562_SlotMasks').map((v) => hex(v & 0xffff)))}
/** G0024_auc_Graphic562_WoundProbabilityIndexToWoundMask. */
export const WOUND_MASKS: readonly number[] = ${list(flat('DATA.C', 'G0024_auc_Graphic562_WoundProbabilityIndexToWoundMask'))}
/** G0023_aac_Graphic562_OrderedCellsToAttack: the order in which a creature picks the cells to attack. */
export const ORDERED_CELLS_TO_ATTACK: readonly (readonly number[])[] = ${list(rows('DATA.C', 'G0023_aac_Graphic562_OrderedCellsToAttack').map(list))}

/**
 * G0060_as_Graphic562_Sounds: per sound index (C00_SOUND_* .. C34_SOUND_*),
 * the graphic holding its samples, its rate (F0709 plays it at Amiga period
 * 72800 / period) and its priority (F0064's tie-break between pending sounds).
 */
export const SOUNDS: readonly { graphicIndex: number; period: number; priority: number }[] = [
${objects(rows('DATA.C', 'G0060_as_Graphic562_Sounds'), ['graphicIndex', null, 'period', 'priority', null, null, null, null])}
]
/** G2003_aauc_CreatureSounds: by CREATURE_INFO.attackSoundOrdinal - 1, the attack sound and the movement sound (-1: none). */
export const CREATURE_SOUNDS: readonly (readonly [number, number])[] = ${list(rows('DUNGEON.C', 'G2003_aauc_CreatureSounds').map(list))}
/**
 * G1028_aauc_DistanceToSoundVolume (SOUND.C, F0505): the Amiga channel volume
 * (0-64) of one ear, by row 12 + squares behind the party (negative: ahead)
 * and column 12 + squares toward that ear's side (negative: the other side).
 */
export const DISTANCE_TO_SOUND_VOLUME: readonly (readonly number[])[] = [
${rows('SOUND.C', 'G1028_aauc_DistanceToSoundVolume').map((r) => `  ${list(r)},`).join('\n')}
]

/** G0485_aauc_Graphic560_SymbolBaseManaCost: per rune row (power, element, form, class/alignment), per rune. */
export const SYMBOL_BASE_MANA_COST: readonly (readonly number[])[] = [
${rows('MENU.C', 'G0485_aauc_Graphic560_SymbolBaseManaCost').map((r) => `  ${list(r)},`).join('\n')}
]
/** G0486_auc_Graphic560_SymbolManaCostMultiplier: by power rune. */
export const SYMBOL_MANA_COST_MULTIPLIER: readonly number[] = ${list(flat('MENU.C', 'G0486_auc_Graphic560_SymbolManaCostMultiplier'))}
/** G0487_as_Graphic560_Spells. Attributes: bits 15-10 duration, 9-4 type, 3-0 kind. */
export const SPELLS: readonly { symbols: number; baseRequiredSkillLevel: number; skillIndex: number; attributes: number }[] = [
${objects(rows('MENU.C', 'G0487_as_Graphic560_Spells'), ['symbols', 'baseRequiredSkillLevel', 'skillIndex', 'attributes'], { symbols: (v) => hex(v, 8), attributes: (v) => hex(v) })}
]

/** C699_GRAPHIC_ACTION_NAMES (English). */
export const ACTION_NAMES: readonly string[] = ${list(actionNames.map(quote))}
/** G0491_auc_Graphic560_ActionDisabledTicks. */
export const ACTION_DISABLED_TICKS: readonly number[] = ${list(flat('MENU.C', 'G0491_auc_Graphic560_ActionDisabledTicks'))}
/** G0493_auc_Graphic560_ActionHitProbability. */
export const ACTION_HIT_PROBABILITY: readonly number[] = ${list(flat('MENU.C', 'G0493_auc_Graphic560_ActionHitProbability'))}
/** G0492_auc_Graphic560_ActionDamageFactor. */
export const ACTION_DAMAGE_FACTOR: readonly number[] = ${list(flat('MENU.C', 'G0492_auc_Graphic560_ActionDamageFactor'))}
/** G0495_ac_Graphic560_ActionDefense. */
export const ACTION_DEFENSE: readonly number[] = ${list(flat('MENU.C', 'G0495_ac_Graphic560_ActionDefense'))}
/** G0494_auc_Graphic560_ActionStamina. */
export const ACTION_STAMINA: readonly number[] = ${list(flat('MENU.C', 'G0494_auc_Graphic560_ActionStamina'))}
/** G0496_auc_Graphic560_ActionSkillIndex. */
export const ACTION_SKILL_INDEX: readonly number[] = ${list(flat('MENU.C', 'G0496_auc_Graphic560_ActionSkillIndex'))}
/** G0497_auc_Graphic560_ActionExperienceGain. */
export const ACTION_EXPERIENCE_GAIN: readonly number[] = ${list(flat('MENU.C', 'G0497_auc_Graphic560_ActionExperienceGain'))}
/**
 * G0489_as_Graphic560_ActionSets: three action indices (255: none), the
 * properties of the last two (bit 7: uses a charge, bits 6-0: minimum skill
 * level), and an unused byte.
 */
export const ACTION_SETS: readonly (readonly number[])[] = [
${rows('MENU.C', 'G0489_as_Graphic560_ActionSets').map((r) => `  ${list(r)},`).join('\n')}
]

export interface CreatureInfoEntry {
  readonly aspectIndex: number
  readonly attackSoundOrdinal: number
  readonly attributes: number
  readonly graphicInfo: number
  readonly movementTicks: number
  readonly attackTicks: number
  readonly defense: number
  readonly baseHealth: number
  readonly attack: number
  readonly poisonAttack: number
  readonly dexterity: number
  readonly ranges: number
  readonly properties: number
  readonly resistances: number
  readonly animationTicks: number
  readonly woundProbabilities: number
  readonly attackType: number
}

/** G0243_as_Graphic559_CreatureInfo, by creature type. */
export const CREATURE_INFO: readonly CreatureInfoEntry[] = [
${objects(
  rows('DUNGEON.C', 'G0243_as_Graphic559_CreatureInfo'),
  ['aspectIndex', 'attackSoundOrdinal', 'attributes', 'graphicInfo', 'movementTicks', 'attackTicks', 'defense', 'baseHealth', 'attack', 'poisonAttack', 'dexterity', null, 'ranges', 'properties', 'resistances', 'animationTicks', 'woundProbabilities', 'attackType'],
  Object.fromEntries(['attributes', 'graphicInfo', 'ranges', 'properties', 'resistances', 'animationTicks', 'woundProbabilities'].map((f) => [f, (v: number) => hex(v)])),
)}
]
/**
 * G0219_as_Graphic558_CreatureAspects: first bitmap (relative to
 * M618_GRAPHIC_FIRST_CREATURE), coordinate set and transparent colour
 * (M071 / M072), replacement colour sets for colours 9 (bits 3-0) and 10
 * (bits 7-4). The 3.6 bitmaps carry their own sizes.
 */
export const CREATURE_ASPECTS: readonly { firstNativeBitmapRelativeIndex: number; coordinateSet: number; transparentColor: number; replacementColorSetIndices: number }[] = [
${objects(creatureAspects, ['firstNativeBitmapRelativeIndex', 'coordinateSet', 'transparentColor', 'replacementColorSetIndices'], { replacementColorSetIndices: (v) => hex(v, 2) })}
]
/** G0245-G0253 FixedPossessionsCreature*: what a dying creature of each type leaves (bit 15: only sometimes). */
export const CREATURE_FIXED_POSSESSIONS: Readonly<Record<number, readonly number[]>> = { ${fixedPossessions.join(', ')} }

/** G0237_as_Graphic559_ObjectInfo: icon, aspect, action set and allowed slots of each object. */
export const OBJECT_INFO: readonly { iconIndex: number; aspectIndex: number; actionSetIndex: number; allowedSlots: number }[] = [
${objects(rows('DUNGEON.C', 'G0237_as_Graphic559_ObjectInfo'), ['iconIndex', 'aspectIndex', 'actionSetIndex', 'allowedSlots'], { allowedSlots: (v) => hex(v) })}
]
/** G0238_as_Graphic559_WeaponInfo. */
export const WEAPON_INFO: readonly { weight: number; class: number; strength: number; kineticEnergy: number; attributes: number }[] = [
${objects(rows('DUNGEON.C', 'G0238_as_Graphic559_WeaponInfo'), ['weight', 'class', 'strength', 'kineticEnergy', 'attributes'], { attributes: (v) => hex(v) })}
]
/** G0239_as_Graphic559_ArmourInfo. */
export const ARMOUR_INFO: readonly { weight: number; defense: number; attributes: number }[] = [
${objects(rows('DUNGEON.C', 'G0239_as_Graphic559_ArmourInfo'), ['weight', 'defense', 'attributes'], { attributes: (v) => hex(v, 2) })}
]
/** G0241_auc_Graphic559_JunkInfo: the weight of each junk type. */
export const JUNK_WEIGHTS: readonly number[] = ${list(flat('DUNGEON.C', 'G0241_auc_Graphic559_JunkInfo'))}
/**
 * G0209_as_Graphic558_ObjectAspects: first bitmap (relative to
 * M612_GRAPHIC_FIRST_OBJECT), graphic info (bit 0: flipped on the right,
 * bit 4: alcove image) and coordinate set.
 */
export const OBJECT_ASPECTS: readonly { firstNativeBitmapRelativeIndex: number; graphicInfo: number; coordinateSet: number }[] = [
${objects(rows('DUNVIEW.C', 'G0209_as_Graphic558_ObjectAspects'), ['firstNativeBitmapRelativeIndex', null, 'graphicInfo', 'coordinateSet'])}
]
/** M564_GRAPHIC_OBJECT_NAMES (English), by icon. */
export const OBJECT_NAMES: readonly string[] = ${list(objectNames.map(quote))}

/** G0254_as_Graphic559_DoorInfo, by door type. */
export const DOOR_INFO: readonly { attributes: number; defense: number }[] = [
${objects(rows('DUNGEON.C', 'G0254_as_Graphic559_DoorInfo'), ['attributes', 'defense'])}
]
/** G0192_auc_Graphic558_AlcoveOrnamentIndices: the wall ornaments that are alcoves. */
export const ALCOVE_ORNAMENT_INDICES: readonly number[] = ${list(flat('DUNVIEW.C', 'G0192_auc_Graphic558_AlcoveOrnamentIndices'))}
/** G0193_ai_Graphic558_FountainOrnamentIndices: the wall ornaments that are fountains. */
export const FOUNTAIN_ORNAMENT_INDICES: readonly number[] = ${list(flat('DUNVIEW.C', 'G0193_ai_Graphic558_FountainOrnamentIndices'))}

/**
 * G0255_aac_Graphic559_MessageAndScrollEscapeReplacementStrings: F0168
 * expands code 30 + n in messages and scrolls. 3.6 maps ? and ! (and new
 * entries) to the codes of its font's extra characters.
 */
export const MESSAGE_ESCAPE_STRINGS: readonly string[] = ${list(strings(rows('DUNGEON.C', 'G0255_aac_Graphic559_MessageAndScrollEscapeReplacementStrings')).map(quote))}
/** G0256_aac_Graphic559_EscapeReplacementCharacters: F0168 expands code 29 + n. */
export const ESCAPE_CHARACTERS: readonly string[] = ${list(strings(rows('DUNGEON.C', 'G0256_aac_Graphic559_EscapeReplacementCharacters')).map(quote))}
/** G0257_aac_Graphic559_InscriptionEscapeReplacementStrings: code 30 + n in wall inscriptions, in inscription font codes. */
export const INSCRIPTION_ESCAPE_STRINGS: readonly (readonly number[])[] = ${list(rows('DUNGEON.C', 'G0257_aac_Graphic559_InscriptionEscapeReplacementStrings').map((r) => list(r.slice(0, (r.indexOf(0) + 1 || r.length + 1) - 1))))}
`

writeFileSync(output, out)
console.log(`Wrote ${output}`)
