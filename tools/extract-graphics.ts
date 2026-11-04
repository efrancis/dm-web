/**
 * Regenerates src/ui/graphicsData.ts from an Atari ST Dungeon Master
 * GRAPHICS.DAT:
 *
 *   npm run extract-graphics            (reads ../data/GRAPHICS.DAT)
 *   node tools/extract-graphics.ts <path-to-GRAPHICS.DAT>
 *
 * Graphic numbers follow ReDMCSB's DEFS.H. Offsets inside graphics #558 and
 * #562 (palettes, tables), and of the globals in #560 and
 * #561, were located in this game version's data by content; ReDMCSB's
 * declaration order does not match it (this version stores those globals in
 * reverse order).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { GraphicsDat } from '../src/data/graphicsDat.ts'

const input = process.argv[2] ?? fileURLToPath(new URL('../../data/GRAPHICS.DAT', import.meta.url))
const output = fileURLToPath(new URL('../src/ui/graphicsData.ts', import.meta.url))
const dat = new GraphicsDat(new Uint8Array(readFileSync(input)))

const G562 = dat.raw(562)
/** G021_aaui_Graphic562_Palette_DungeonView: 6 palettes, brightest first. Palette 0 is also the interface palette. */
const PALETTE_OFFSET = 1278
/** G038_ai_Graphic562_SlotMasks: 38 words, one per slot (30 champion slots, 8 chest slots). */
const SLOT_MASKS_OFFSET = 788
/** G045 / G044: palette changes for the held-object pointer's shadow and silhouette (colour * 10). */
const POINTER_SHADOW_PALETTE_OFFSET = 448
const POINTER_ICON_PALETTE_OFFSET = 464
const DUNGEON_VIEW_PALETTE_COUNT = 6
/** G040_ai_Graphic562_PaletteIndexToLightAmount (6 words) and G039_ai_Graphic562_LightPowerToLightAmount (16 words). */
const PALETTE_INDEX_TO_LIGHT_AMOUNT_OFFSET = 744
const LIGHT_POWER_TO_LIGHT_AMOUNT_OFFSET = 756

const G558 = dat.raw(558)
/** G199 / G198 PaletteChanges_DoorButtonAndWallOrnament_D2 / _D3 (stored as colour * 10). */
const ORNAMENT_PALETTE_D2_OFFSET = 3090
const ORNAMENT_PALETTE_D3_OFFSET = 3106
const paletteChanges = (offset: number) => Array.from(G558.subarray(offset, offset + 16), (v) => v / 10)

/** Graphic #558 creature drawing tables (located by content, like the rest of #558). */
const CREATURE_COORDINATE_SETS_OFFSET = 264 // G224 [3][11][5][2]
const CREATURE_SHIFT_SETS_OFFSET = 594 // G223 [3][8] signed
const CREATURE_PALETTE_D2_OFFSET = 618 // G222, stored as colour * 10
const CREATURE_PALETTE_D3_OFFSET = 634 // G221
const CREATURE_ASPECTS_OFFSET = 832 // G219, 27 x 12 bytes
const CREATURE_REPLACEMENT_COLOR_SETS_OFFSET = 650 // G220, 13 x (6 words + 2 bytes)
const CREATURE_REPLACEMENT_COLOR_SET_COUNT = 13
const CREATURE_TYPE_COUNT = 27

/** G243_as_Graphic559_CreatureInfo: 27 CREATURE_INFO records of 26 bytes. */
const G559 = dat.raw(559)
const CREATURE_INFO_OFFSET = 676
/** G024_ac_Graphic562_WoundProbabilityIndexToWoundMask (4) then G023_aac_Graphic562_OrderedCellsToAttack (8 x 4). */
const WOUND_MASKS_OFFSET = 1240
const ORDERED_CELLS_TO_ATTACK_OFFSET = 1244

/** Graphic #559 object tables (stored in reverse declaration order, after G243). */
const OBJECT_INFO_OFFSET = 1958 // G237, 180 x 6 bytes
const OBJECT_INFO_COUNT = 180
const WEAPON_INFO_OFFSET = 1682 // G238, 46 x 6 bytes
const WEAPON_INFO_COUNT = 46
const ARMOUR_INFO_OFFSET = 1450 // G239, 58 x 4 bytes (3 + padding)
const ARMOUR_INFO_COUNT = 58
const JUNK_WEIGHTS_OFFSET = 1394 // G241, 53 bytes
const JUNK_WEIGHTS_COUNT = 53
/** G256 (32 x 2 bytes) then G255 (32 x 8): text escape replacements, zero-padded strings. */
const ESCAPE_CHARACTERS_OFFSET = 260
const MESSAGE_ESCAPE_STRINGS_OFFSET = 324
/** G254_as_Graphic559_DoorInfo: 4 door sets of { Attributes, Defense } bytes. */
const DOOR_INFO_OFFSET = 580
/** G245-G253 fixed possessions, by creature type: zero-terminated word lists. */
const FIXED_POSSESSIONS_OFFSETS: Record<number, number> = { 12: 662, 9: 658, 16: 654, 18: 640, 7: 630, 4: 624, 6: 618, 15: 610, 24: 588 }
/** C556_GRAPHIC_OBJECT_NAMES: 199 names, the last letter of each with bit 7 set. */
const OBJECT_NAME_COUNT = 199

/** Graphic #558 floor object tables. */
const OBJECT_ASPECTS_OFFSET = 1642 // G209, 85 x 6 bytes
const OBJECT_ASPECT_COUNT = 85
const OBJECT_COORDINATE_SETS_OFFSET = 1156 // G218 [3][10][5][2]
const OBJECT_PILE_SHIFTS_OFFSET = 1456 // G217 [16][2]
const FLOOR_PALETTE_D2_OFFSET = 1502 // G214
const FLOOR_PALETTE_D3_OFFSET = 1518 // G213

const G560 = dat.raw(560)
/** G487_as_Graphic560_Spells (25 x 8 bytes), G486 (6 bytes) and G485 (4 x 6 bytes), stored back to back. */
const SPELLS_OFFSET = 1026
const SPELL_COUNT = 25
const SYMBOL_MANA_COST_MULTIPLIER_OFFSET = 1226
const SYMBOL_BASE_MANA_COST_OFFSET = 1232
/**
 * The action tables, G498 back to G489 (each 44 entries, one per action):
 * G498 palette changes (16), G497 experience gain, G496 skill index, G495
 * defense, G494 stamina, G493 hit probability, G492 damage factor, G491
 * disabled ticks, G490 names (300 bytes of NUL-terminated strings), G489
 * action sets (8 bytes each).
 */
const ACTION_COUNT = 44
const ACTION_AREA_ICON_PALETTE_OFFSET = 48
const ACTION_EXPERIENCE_GAIN_OFFSET = 64
const ACTION_SKILL_INDEX_OFFSET = 108
const ACTION_STAMINA_OFFSET = 196
const ACTION_DISABLED_TICKS_OFFSET = 328
const ACTION_HIT_PROBABILITY_OFFSET = 240
const ACTION_DAMAGE_FACTOR_OFFSET = 284
/** G503 (small) and G502 (medium) damage boxes, before the menu boxes. */
const DAMAGE_BOXES_OFFSET = 8
const ACTION_NAMES_OFFSET = 372
const ACTION_NAMES_LENGTH = 300
const ACTION_SETS_OFFSET = 672
const ACTION_SET_COUNT = 44
/** G501, G500, G499: the action menu's box for 1, 2 and 3 actions (BOX_WORDs, stored before G498). */
const ACTION_MENU_BOXES_OFFSET = 24
const bytes560 = (offset: number, count: number) => Array.from(G560.subarray(offset, offset + count))

const G561 = dat.raw(561)
/** G454_as_Graphic561_MouseInput_SpellArea: 8 MOUSE_INPUT entries (command, x1, x2, y1, y2, button). */
const SPELL_AREA_MOUSE_INPUT_OFFSET = 876
const SPELL_AREA_MOUSE_INPUT_COUNT = 8
/** G453_as_Graphic561_MouseInput_ActionAreaIcons (4) and G452_..._ActionAreaNames (4). */
const ACTION_AREA_ICONS_MOUSE_INPUT_OFFSET = 984
const ACTION_AREA_NAMES_MOUSE_INPUT_OFFSET = 1044
/** G462_as_Graphic561_Box_ObjectPiles: 4 BOX_BYTEs (x1, x2, y1, y2). */
const OBJECT_PILE_BOXES_OFFSET = 472

/** Big-endian word `index` of `bytes`, starting at `offset`. */
const word = (bytes: Uint8Array, offset: number, index = 0) => (bytes[offset + index * 2] << 8) | bytes[offset + index * 2 + 1]
const words = (bytes: Uint8Array, offset: number, count: number) => Array.from({ length: count }, (_, i) => word(bytes, offset, i))
/** `count` zero-padded C strings of `size` bytes each. */
const cStrings = (bytes: Uint8Array, offset: number, count: number, size: number) =>
  Array.from({ length: count }, (_, i) => String.fromCharCode(...bytes.subarray(offset + i * size, offset + (i + 1) * size)).replace(/\0.*$/s, ''))

/**
 * Graphic #558 pit frames: G160 (ceiling pit D0R) back to G140 (floor pit
 * D3L), 8-byte FRAMEs (destination box x1, x2, y1, y2, source byte width,
 * height, source x, y), stored in reverse declaration order.
 */
const PIT_FRAMES_OFFSET = 4292
/** G163_as_Graphic558_Frame_Walls: 14 FRAMEs (Box, ByteWidth, Height, X, Y), by view square C00_D3C .. C13_D3L2. */
const WALL_FRAMES_OFFSET = 4172
const WALL_FRAME_COUNT = 14
const PIT_FRAME_COUNT = 21
/** G188_as_Graphic558_FieldAspects: 12 FIELD_ASPECTs of 8 bytes, by view square. */
const FIELD_ASPECTS_OFFSET = 3236
/**
 * More of graphic #558, in reverse declaration order like the rest: the
 * stairs frames G139 (StairsSide_D0R) .. G110 (StairsUpFront_D3L), the
 * door frame FRAMEs G178 .. G164, the DOOR_FRAMES (10 FRAMEs each) G187 .. G179.
 */
const STAIRS_FRAMES_OFFSET = 4460
const STAIRS_FRAME_COUNT = 30
const DOOR_FRAME_FRAMES_OFFSET = 4052
const DOOR_FRAME_FRAME_COUNT = 15
const DOOR_FRAMES_OFFSET = 3332
const DOOR_FRAMES_COUNT = 9
/** G109_s_Graphic558_Box_ChampionPortraitOnWall (BOX_BYTE). */
const CHAMPION_PORTRAIT_ON_WALL_OFFSET = 4700
/** G190 [12], G191 [9], G192 [3], G193 (one word), G194 [60], G195 [9], G196 [12] (byte arrays start on even offsets). */
const WALL_ORNAMENT_DERIVED_INCREMENT_OFFSET = 3222
const FLOOR_ORNAMENT_BITMAP_INCREMENTS_OFFSET = 3212
const ALCOVE_ORNAMENT_INDICES_OFFSET = 3208
const FOUNTAIN_ORNAMENT_INDEX_OFFSET = 3206
const WALL_ORNAMENT_COORDINATE_SET_INDICES_OFFSET = 3146
const FLOOR_ORNAMENT_COORDINATE_SET_INDICES_OFFSET = 3136
const DOOR_ORNAMENT_COORDINATE_SET_INDICES_OFFSET = 3124
/** G200 / G201 PaletteChanges_DoorOrnament_D3 / _D2 (colour * 10). */
const DOOR_ORNAMENT_PALETTE_D3_OFFSET = 3074
const DOOR_ORNAMENT_PALETTE_D2_OFFSET = 3058
/** G202 Box_WallPatchBehindInscription, G203 InscriptionLineY [4], G204 UnreadableInscriptionBoxY2 [15]. */
const WALL_PATCH_BEHIND_INSCRIPTION_OFFSET = 3054
const INSCRIPTION_LINE_Y_OFFSET = 3050
const UNREADABLE_INSCRIPTION_Y2_OFFSET = 3034
/** G205 [8][13][6], G206 [3][9][6], G207 [4][3][6] coordinate sets: [x1, x2, y1, y2, byteWidth, height]. */
const WALL_ORNAMENT_COORDINATE_SETS_OFFSET = 2410
const FLOOR_ORNAMENT_COORDINATE_SETS_OFFSET = 2248
const DOOR_ORNAMENT_COORDINATE_SETS_OFFSET = 2176
/** G257_aac_Graphic559_InscriptionEscapeReplacementStrings: 32 strings of 8 bytes, in inscription font codes. */
const INSCRIPTION_ESCAPE_STRINGS_OFFSET = 4

const dungeonViewPalettes = Array.from({ length: DUNGEON_VIEW_PALETTE_COUNT }, (_, p) => words(G562, PALETTE_OFFSET + p * 32, 16))
const palette = dungeonViewPalettes[0]

const spells = Array.from({ length: SPELL_COUNT }, (_, i) => {
  const offset = SPELLS_OFFSET + i * 8
  const symbols = (word(G560, offset) << 16) | word(G560, offset, 1)
  return { symbols: symbols >>> 0, baseRequiredSkillLevel: G560[offset + 4], skillIndex: G560[offset + 5], attributes: word(G560, offset + 6) }
})
const mouseInput = (offset: number, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const [command, x1, x2, y1, y2] = words(G561, offset + i * 12, 5)
    return { command, x1, x2, y1, y2 }
  })
const mouseInputLines = (inputs: ReturnType<typeof mouseInput>) =>
  inputs.map((m) => `  { command: ${m.command}, box: { x1: ${m.x1}, x2: ${m.x2}, y1: ${m.y1}, y2: ${m.y2} } },`)
const MOUSE_INPUT_TYPE = 'readonly { command: number; box: { x1: number; x2: number; y1: number; y2: number } }[]'

const signedWord = (w: number) => (w > 32767 ? w - 65536 : w)

/** A flat object of numbers as a TypeScript literal. */
const record = (o: Record<string, number>) => `{ ${Object.entries(o).map(([k, v]) => `${k}: ${v}`).join(', ')} }`
const objectInfo = Array.from({ length: OBJECT_INFO_COUNT }, (_, k) => {
  const o = OBJECT_INFO_OFFSET + k * 6
  return { iconIndex: signedWord(word(G559, o)), aspectIndex: G559[o + 2], actionSetIndex: G559[o + 3], allowedSlots: word(G559, o + 4) }
})
const objectAspects = Array.from({ length: OBJECT_ASPECT_COUNT }, (_, k) => {
  const o = OBJECT_ASPECTS_OFFSET + k * 6
  return { firstNativeBitmapRelativeIndex: G558[o], byteWidth: G558[o + 2], height: G558[o + 3], graphicInfo: G558[o + 4], coordinateSet: G558[o + 5] }
})
const objectNames: string[] = []
{
  const names = dat.raw(556)
  let i = 0
  for (let n = 0; n < OBJECT_NAME_COUNT; n++) {
    let name = ''
    while (!(names[i] & 0x80)) name += String.fromCharCode(names[i++])
    name += String.fromCharCode(names[i++] & 0x7f)
    objectNames.push(name)
  }
}
const fixedPossessions = Object.entries(FIXED_POSSESSIONS_OFFSETS).map(([type, offset]) => {
  const list: number[] = []
  for (let i = 0; word(G559, offset, i); i++) list.push(word(G559, offset, i))
  return [Number(type), list] as const
})

const signed = (b: number) => (b > 127 ? b - 256 : b)
const creatureInfo = Array.from({ length: CREATURE_TYPE_COUNT }, (_, k) => {
  const o = CREATURE_INFO_OFFSET + k * 26
  return {
    aspectIndex: G559[o],
    attackSoundOrdinal: G559[o + 1],
    attributes: word(G559, o + 2),
    graphicInfo: word(G559, o + 4),
    movementTicks: G559[o + 6],
    attackTicks: G559[o + 7],
    defense: G559[o + 8],
    baseHealth: G559[o + 9],
    attack: G559[o + 10],
    poisonAttack: G559[o + 11],
    dexterity: G559[o + 12],
    ranges: word(G559, o + 14),
    properties: word(G559, o + 16),
    resistances: word(G559, o + 18),
    animationTicks: word(G559, o + 20),
    woundProbabilities: word(G559, o + 22),
    attackType: G559[o + 24],
  }
})
const creatureAspects = Array.from({ length: CREATURE_TYPE_COUNT }, (_, k) => {
  const o = CREATURE_ASPECTS_OFFSET + k * 12
  return {
    firstNativeBitmapRelativeIndex: word(G558, o),
    byteWidthFront: G558[o + 4],
    heightFront: G558[o + 5],
    byteWidthSide: G558[o + 6],
    heightSide: G558[o + 7],
    byteWidthAttack: G558[o + 8],
    heightAttack: G558[o + 9],
    coordinateSet: G558[o + 10] >> 4,
    transparentColor: G558[o + 10] & 15,
    replacementColorSetIndices: G558[o + 11],
  }
})

const actionNames = new TextDecoder('latin1').decode(G560.subarray(ACTION_NAMES_OFFSET, ACTION_NAMES_OFFSET + ACTION_NAMES_LENGTH)).split('\0').slice(0, ACTION_COUNT)
const actionSets = Array.from({ length: ACTION_SET_COUNT }, (_, i) => bytes560(ACTION_SETS_OFFSET + i * 8, 6))


const hex3 = (v: number) => `0x${v.toString(16).padStart(3, '0')}`
const hex8 = (v: number) => `0x${v.toString(16).padStart(8, '0')}`
const lines = [
  '/**',
  ' * Tables and palettes extracted from GRAPHICS.DAT (Atari ST Dungeon Master).',
  ' * GENERATED by tools/extract-graphics.ts: do not edit by hand.',
  ' *',
  ' * The bitmaps themselves are PNGs in public/assets/ (tools/dump-sprites.ts, src/data/graphics.ts).',
  ' */',
  '/**',
  ' * 16-colour interface palette from graphic #562, as 12-bit ST RGB ($0RGB,',
  ' * 3 bits per channel). Entries match DEFS.H C00_COLOR_BLACK .. C15_COLOR_WHITE.',
  ' */',
  `export const ST_PALETTE: readonly number[] = [${palette.map(hex3).join(', ')}]`,
  '',
  '/**',
  ' * Palette changes applied when wall ornaments and door buttons are shrunk',
  ' * for distant views (F129): G199 for D2, G198 for D3, from graphic #558.',
  ' */',
  `export const ORNAMENT_PALETTE_D2: readonly number[] = [${paletteChanges(ORNAMENT_PALETTE_D2_OFFSET).join(', ')}]`,
  `export const ORNAMENT_PALETTE_D3: readonly number[] = [${paletteChanges(ORNAMENT_PALETTE_D3_OFFSET).join(', ')}]`,
  '',
  '/**',
  ' * G021_aaui_Graphic562_Palette_DungeonView: the dungeon view palette for each',
  ' * light level, brightest (0) to darkest (5). Same format as ST_PALETTE.',
  ' */',
  'export const DUNGEON_VIEW_PALETTES: readonly (readonly number[])[] = [',
  ...dungeonViewPalettes.map((p) => `  [${p.map(hex3).join(', ')}],`),
  ']',
  '',
  '/** G039_ai_Graphic562_LightPowerToLightAmount, graphic #562. */',
  `export const LIGHT_POWER_TO_LIGHT_AMOUNT: readonly number[] = [${words(G562, LIGHT_POWER_TO_LIGHT_AMOUNT_OFFSET, 16).join(', ')}]`,
  '/** G040_ai_Graphic562_PaletteIndexToLightAmount: minimum light amount for each palette index, graphic #562. */',
  `export const PALETTE_INDEX_TO_LIGHT_AMOUNT: readonly number[] = [${words(G562, PALETTE_INDEX_TO_LIGHT_AMOUNT_OFFSET, DUNGEON_VIEW_PALETTE_COUNT).join(', ')}]`,
  '',
  '/** G485_aauc_Graphic560_SymbolBaseManaCost[symbol step][symbol index], graphic #560. */',
  'export const SYMBOL_BASE_MANA_COST: readonly (readonly number[])[] = [',
  ...[0, 1, 2, 3].map((step) => `  [${Array.from(G560.subarray(SYMBOL_BASE_MANA_COST_OFFSET + step * 6, SYMBOL_BASE_MANA_COST_OFFSET + step * 6 + 6)).join(', ')}],`),
  ']',
  '/** G486_auc_Graphic560_SymbolManaCostMultiplier, indexed by power symbol, in eighths. */',
  `export const SYMBOL_MANA_COST_MULTIPLIER: readonly number[] = [${Array.from(G560.subarray(SYMBOL_MANA_COST_MULTIPLIER_OFFSET, SYMBOL_MANA_COST_MULTIPLIER_OFFSET + 6)).join(', ')}]`,
  '',
  '/**',
  ' * G487_as_Graphic560_Spells, graphic #560. `symbols` packs up to four symbol',
  " * characters (96 + 6 * step + index), first symbol in the top byte; it is 0",
  ' * when the spell does not include a power symbol (true of every spell).',
  ' * `attributes`: bits 15-10 duration, 9-4 type, 3-0 kind (M67-M69).',
  ' */',
  'export const SPELLS: readonly { symbols: number; baseRequiredSkillLevel: number; skillIndex: number; attributes: number }[] = [',
  ...spells.map((sp) => `  { symbols: ${hex8(sp.symbols)}, baseRequiredSkillLevel: ${sp.baseRequiredSkillLevel}, skillIndex: ${sp.skillIndex}, attributes: 0x${sp.attributes.toString(16)} },`),
  ']',
  '',
  '/** G454_as_Graphic561_MouseInput_SpellArea, graphic #561: command and screen box (left button only). */',
  `export const SPELL_AREA_MOUSE_INPUT: ${MOUSE_INPUT_TYPE} = [`,
  ...mouseInputLines(mouseInput(SPELL_AREA_MOUSE_INPUT_OFFSET, SPELL_AREA_MOUSE_INPUT_COUNT)),
  ']',
  '/** G453_as_Graphic561_MouseInput_ActionAreaIcons, graphic #561: one action icon per champion. */',
  `export const ACTION_AREA_ICONS_MOUSE_INPUT: ${MOUSE_INPUT_TYPE} = [`,
  ...mouseInputLines(mouseInput(ACTION_AREA_ICONS_MOUSE_INPUT_OFFSET, 4)),
  ']',
  '/** G452_as_Graphic561_MouseInput_ActionAreaNames, graphic #561: pass, then actions 0-2 of the menu. */',
  `export const ACTION_AREA_NAMES_MOUSE_INPUT: ${MOUSE_INPUT_TYPE} = [`,
  ...mouseInputLines(mouseInput(ACTION_AREA_NAMES_MOUSE_INPUT_OFFSET, 4)),
  ']',
  '',
  '/** G490_ac_Graphic560_ActionNames, indexed by action (DEFS.H C000_ACTION_N ..). */',
  `export const ACTION_NAMES: readonly string[] = [${actionNames.map((n) => `'${n}'`).join(', ')}]`,
  '/** G491_auc_Graphic560_ActionDisabledTicks: how long an action greys out the action hand. */',
  `export const ACTION_DISABLED_TICKS: readonly number[] = [${bytes560(ACTION_DISABLED_TICKS_OFFSET, ACTION_COUNT).join(', ')}]`,
  '/** G493_auc_Graphic560_ActionHitProbability. */',
  `export const ACTION_HIT_PROBABILITY: readonly number[] = [${bytes560(ACTION_HIT_PROBABILITY_OFFSET, ACTION_COUNT).join(', ')}]`,
  '/** G492_auc_Graphic560_ActionDamageFactor, in 32nds. */',
  `export const ACTION_DAMAGE_FACTOR: readonly number[] = [${bytes560(ACTION_DAMAGE_FACTOR_OFFSET, ACTION_COUNT).join(', ')}]`,
  '/** G503 and G502: where F385 shows small (<= 15) and medium (16-40) damage; big damage uses G499. */',
  'export const ACTION_DAMAGE_BOXES: readonly { x1: number; x2: number; y1: number; y2: number }[] = [',
  ...[0, 1].map((i) => {
    const [x1, x2, y1, y2] = words(G560, DAMAGE_BOXES_OFFSET + i * 8, 4)
    return `  { x1: ${x1}, x2: ${x2}, y1: ${y1}, y2: ${y2} },`
  }),
  ']',
  '/** G495_ac_Graphic560_ActionDefense: added to the champion\'s defense while the action\'s cooldown runs. */',
  `export const ACTION_DEFENSE: readonly number[] = [${bytes560(152, ACTION_COUNT).map(signed).join(', ')}]`,
  '/** G494_auc_Graphic560_ActionStamina. */',
  `export const ACTION_STAMINA: readonly number[] = [${bytes560(ACTION_STAMINA_OFFSET, ACTION_COUNT).join(', ')}]`,
  '/** G496_auc_Graphic560_ActionSkillIndex. */',
  `export const ACTION_SKILL_INDEX: readonly number[] = [${bytes560(ACTION_SKILL_INDEX_OFFSET, ACTION_COUNT).join(', ')}]`,
  '/** G497_auc_Graphic560_ActionExperienceGain. */',
  `export const ACTION_EXPERIENCE_GAIN: readonly number[] = [${bytes560(ACTION_EXPERIENCE_GAIN_OFFSET, ACTION_COUNT).join(', ')}]`,
  '/**',
  ' * G489_as_Graphic560_ActionSets: three action indices (255 = none), then',
  ' * their properties (bit 7: requires charges, bits 6-0: minimum skill level).',
  ' */',
  'export const ACTION_SETS: readonly (readonly number[])[] = [',
  ...actionSets.map((set) => `  [${set.join(', ')}],`),
  ']',
  '/**',
  ' * G498_auc_Graphic560_PaletteChanges_ActionAreaObjectIcon (stored as colour * 10):',
  ' * every colour becomes black except the darkest grey background, which turns cyan.',
  ' */',
  `export const ACTION_AREA_ICON_PALETTE: readonly number[] = [${bytes560(ACTION_AREA_ICON_PALETTE_OFFSET, 16).map((v) => v / 10).join(', ')}]`,
  '/** G501, G500, G499: where the action menu (graphic #10) is blitted for 1, 2 and 3 actions. */',
  'export const ACTION_MENU_BOXES: readonly { x1: number; x2: number; y1: number; y2: number }[] = [',
  ...[0, 1, 2].map((i) => {
    const [x1, x2, y1, y2] = words(G560, ACTION_MENU_BOXES_OFFSET + i * 8, 4)
    return `  { x1: ${x1}, x2: ${x2}, y1: ${y1}, y2: ${y2} },`
  }),
  ']',
]
lines.push(
  '',
  '/**',
  ' * G243_as_Graphic559_CreatureInfo, indexed by creature type (DEFS.H C00_CREATURE_.. ).',
  ' * Bit fields are decoded in creatures/creatureInfo.ts.',
  ' */',
  'export const CREATURE_INFO = [',
  ...creatureInfo.map((c) => `  ${record(c)},`),
  '] as const',
  '',
  '/** G219_as_Graphic558_CreatureAspects: bitmap sizes (ByteWidth = half the pixel width), coordinate set, transparent colour. */',
  'export const CREATURE_ASPECTS = [',
  ...creatureAspects.map((c) => `  ${record(c)},`),
  '] as const',
  '',
  '/**',
  ' * G224_aaaauc_Graphic558_CreatureCoordinateSets[set][view square][view cell] = [x, y]:',
  ' * centre x and bottom y. View squares D3C, D3L, D3R, D2C .. D1R, D0L, D0R (D0C is',
  ' * skipped); view cells front-left, front-right, back-right, back-left, then centred',
  ' * (also used as front row / centre column for half-square creatures). y = 0: not visible.',
  ' */',
  'export const CREATURE_COORDINATE_SETS: readonly (readonly (readonly (readonly [number, number])[])[])[] = [',
  ...[0, 1, 2].map((set) => {
    const squares = Array.from({ length: 11 }, (_, sq) => {
      const cells = Array.from({ length: 5 }, (_, cell) => {
        const o = CREATURE_COORDINATE_SETS_OFFSET + ((set * 11 + sq) * 5 + cell) * 2
        return `[${G558[o]}, ${G558[o + 1]}]`
      })
      return `[${cells.join(', ')}]`
    })
    return `  [\n    ${squares.join(',\n    ')},\n  ],`
  }),
  ']',
  '/** G223_aac_Graphic558_ShiftSets: pixel shifts for a creature aspect\'s random offsets, for D1, D2, D3. */',
  `export const CREATURE_SHIFT_SETS: readonly (readonly number[])[] = [${[0, 1, 2].map((k) => `[${Array.from(G558.subarray(CREATURE_SHIFT_SETS_OFFSET + k * 8, CREATURE_SHIFT_SETS_OFFSET + k * 8 + 8), signed).join(', ')}]`).join(', ')}]`,
  '/**',
  ' * G220_as_Graphic558_CreatureReplacementColorSets: colours some creatures need for palette',
  ' * entries 9 and 10, for each of the 6 dungeon view palettes, and in their D2 / D3 palette changes.',
  ' */',
  'export const CREATURE_REPLACEMENT_COLOR_SETS: readonly { rgb: readonly number[]; d2: number; d3: number }[] = [',
  ...Array.from({ length: CREATURE_REPLACEMENT_COLOR_SET_COUNT }, (_, k) => {
    const o = CREATURE_REPLACEMENT_COLOR_SETS_OFFSET + k * 14
    return `  { rgb: [${words(G558, o, 6).map(hex3).join(', ')}], d2: ${G558[o + 12] / 10}, d3: ${G558[o + 13] / 10} },`
  }),
  ']',
  '/** G222 / G221: palette changes when creatures are shrunk for D2 / D3 (before replacement colours). */',
  `export const CREATURE_PALETTE_D2: readonly number[] = [${Array.from(G558.subarray(CREATURE_PALETTE_D2_OFFSET, CREATURE_PALETTE_D2_OFFSET + 16), (v) => v / 10).join(', ')}]`,
  `export const CREATURE_PALETTE_D3: readonly number[] = [${Array.from(G558.subarray(CREATURE_PALETTE_D3_OFFSET, CREATURE_PALETTE_D3_OFFSET + 16), (v) => v / 10).join(', ')}]`,
  '',
  '/** G024_ac_Graphic562_WoundProbabilityIndexToWoundMask: feet, legs, torso, head. */',
  `export const WOUND_MASKS: readonly number[] = [${Array.from(G562.subarray(WOUND_MASKS_OFFSET, WOUND_MASKS_OFFSET + 4)).join(', ')}]`,
  '/** G023_aac_Graphic562_OrderedCellsToAttack: in which order an attacker tries the cells of a square (F229). */',
  `export const ORDERED_CELLS_TO_ATTACK: readonly (readonly number[])[] = [${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => `[${Array.from(G562.subarray(ORDERED_CELLS_TO_ATTACK_OFFSET + k * 4, ORDERED_CELLS_TO_ATTACK_OFFSET + k * 4 + 4)).join(', ')}]`).join(', ')}]`,
  '',
  '/**',
  ' * G237_as_Graphic559_ObjectInfo, by object info index (F141: 0 scroll, 1+ containers,',
  ' * 2+ potions, 23+ weapons, 69+ armour, 127+ junk): icon, floor aspect, action set, allowed slots.',
  ' */',
  'export const OBJECT_INFO: readonly { iconIndex: number; aspectIndex: number; actionSetIndex: number; allowedSlots: number }[] = [',
  ...objectInfo.map((o) => `  ${record(o)},`),
  ']',
  '/** G238_as_Graphic559_WeaponInfo, by weapon type. */',
  'export const WEAPON_INFO: readonly { weight: number; class: number; strength: number; kineticEnergy: number; attributes: number }[] = [',
  ...Array.from({ length: WEAPON_INFO_COUNT }, (_, t) => {
    const o = WEAPON_INFO_OFFSET + t * 6
    return `  ${record({ weight: G559[o], class: G559[o + 1], strength: G559[o + 2], kineticEnergy: G559[o + 3], attributes: word(G559, o + 4) })},`
  }),
  ']',
  '/** G239_as_Graphic559_ArmourInfo, by armour type. */',
  'export const ARMOUR_INFO: readonly { weight: number; defense: number; attributes: number }[] = [',
  ...Array.from({ length: ARMOUR_INFO_COUNT }, (_, t) => {
    const o = ARMOUR_INFO_OFFSET + t * 4
    return `  ${record({ weight: G559[o], defense: G559[o + 1], attributes: G559[o + 2] })},`
  }),
  ']',
  '/** G241_ac_Graphic559_JunkInfo: weight of each junk type. */',
  `export const JUNK_WEIGHTS: readonly number[] = [${Array.from(G559.subarray(JUNK_WEIGHTS_OFFSET, JUNK_WEIGHTS_OFFSET + JUNK_WEIGHTS_COUNT)).join(', ')}]`,
  '/** G254_as_Graphic559_DoorInfo, by door set: attributes bit 0 creatures see through, bit 1 projectiles pass through, bit 2 animated. */',
  'export const DOOR_INFO: readonly { attributes: number; defense: number }[] = [',
  ...[0, 1, 2, 3].map((set) => `  ${record({ attributes: G559[DOOR_INFO_OFFSET + set * 2], defense: G559[DOOR_INFO_OFFSET + set * 2 + 1] })},`),
  ']',
  '/** G255_aac_Graphic559_MessageAndScrollEscapeReplacementStrings: F168 expands code 30 + n in messages, scrolls and champion texts. */',
  `export const MESSAGE_ESCAPE_STRINGS: readonly string[] = [${cStrings(G559, MESSAGE_ESCAPE_STRINGS_OFFSET, 32, 8).map((s) => `'${s}'`).join(', ')}]`,
  '/** G256_aac_Graphic559_EscapeReplacementCharacters: F168 expands code 29 + n (to inscription font characters). */',
  `export const ESCAPE_CHARACTERS: readonly string[] = [${cStrings(G559, ESCAPE_CHARACTERS_OFFSET, 32, 2).map((s) => `'${s}'`).join(', ')}]`,
  '/**',
  ' * G038_ai_Graphic562_SlotMasks: an object fits a slot if its OBJECT_INFO allowedSlots shares a',
  ' * bit with the slot\'s mask (hands and backpack take anything).',
  ' */',
  `export const SLOT_MASKS: readonly number[] = [${words(G562, SLOT_MASKS_OFFSET, 38).map((v) => `0x${v.toString(16)}`).join(', ')}]`,
  '/** G045 / G044: the held-object pointer is drawn over a black shadow, as a cyan silhouette over the dungeon view. */',
  `export const POINTER_SHADOW_PALETTE: readonly number[] = [${Array.from(G562.subarray(POINTER_SHADOW_PALETTE_OFFSET, POINTER_SHADOW_PALETTE_OFFSET + 16), (v) => v / 10).join(', ')}]`,
  `export const POINTER_ICON_PALETTE: readonly number[] = [${Array.from(G562.subarray(POINTER_ICON_PALETTE_OFFSET, POINTER_ICON_PALETTE_OFFSET + 16), (v) => v / 10).join(', ')}]`,
  '/**',
  ' * G462_as_Graphic561_Box_ObjectPiles: where clicking with an object in hand drops it, by view',
  ' * cell (front-left / front-right of the party\'s square, back-right / back-left of the square ahead).',
  ' * Screen coordinates for DM\'s viewport at y = 33.',
  ' */',
  'export const OBJECT_PILE_BOXES: readonly { x1: number; x2: number; y1: number; y2: number }[] = [',
  ...[0, 1, 2, 3].map((k) => {
    const [x1, x2, y1, y2] = Array.from(G561.subarray(OBJECT_PILE_BOXES_OFFSET + 4 * k, OBJECT_PILE_BOXES_OFFSET + 4 * k + 4))
    return `  { x1: ${x1}, x2: ${x2}, y1: ${y1}, y2: ${y2} },`
  }),
  ']',
  '/** G245-G253: what creatures drop when killed (object info indices; 0x8000 = only half the time). */',
  `export const CREATURE_FIXED_POSSESSIONS: Readonly<Record<number, readonly number[]>> = { ${fixedPossessions.map(([t, l]) => `${t}: [${l.map((v) => `0x${v.toString(16)}`).join(', ')}]`).join(', ')} }`,
  '/** C556_GRAPHIC_OBJECT_NAMES (G352_apc_ObjectNames), indexed by icon. */',
  `export const OBJECT_NAMES: readonly string[] = [${objectNames.map((n) => `'${n.replace(/'/g, "\\'")}'`).join(', ')}]`,
  '',
  '/** G209_as_Graphic558_ObjectAspects: floor bitmap of each object aspect (ByteWidth = half the pixel width). */',
  'export const OBJECT_ASPECTS: readonly { firstNativeBitmapRelativeIndex: number; byteWidth: number; height: number; graphicInfo: number; coordinateSet: number }[] = [',
  ...objectAspects.map((a) => `  ${record(a)},`),
  ']',
  '/**',
  ' * G218_aaaauc_Graphic558_ObjectCoordinateSets[set][view square D3C .. D0C][view cell] = [x, y]:',
  ' * centre x and bottom y of an object on the floor. y = 0: not visible.',
  ' */',
  'export const OBJECT_COORDINATE_SETS: readonly (readonly (readonly (readonly [number, number])[])[])[] = [',
  ...[0, 1, 2].map((set) => {
    const squares = Array.from({ length: 10 }, (_, sq) => {
      const cells = Array.from({ length: 5 }, (_, cell) => {
        const o = OBJECT_COORDINATE_SETS_OFFSET + ((set * 10 + sq) * 5 + cell) * 2
        return `[${G558[o]}, ${G558[o + 1]}]`
      })
      return `[${cells.join(', ')}]`
    })
    return `  [\n    ${squares.join(',\n    ')},\n  ],`
  }),
  ']',
  '/** G217_aauc_Graphic558_ObjectPileShiftSetIndices: [x, y] shift indices for successive objects in a pile. */',
  `export const OBJECT_PILE_SHIFTS: readonly (readonly [number, number])[] = [${Array.from({ length: 16 }, (_, k) => `[${G558[OBJECT_PILE_SHIFTS_OFFSET + 2 * k]}, ${G558[OBJECT_PILE_SHIFTS_OFFSET + 2 * k + 1]}]`).join(', ')}]`,
  '/** G214 / G213: palette changes for floor objects shrunk for D2 / D3. */',
  `export const FLOOR_PALETTE_D2: readonly number[] = [${Array.from(G558.subarray(FLOOR_PALETTE_D2_OFFSET, FLOOR_PALETTE_D2_OFFSET + 16), (v) => v / 10).join(', ')}]`,
  `export const FLOOR_PALETTE_D3: readonly number[] = [${Array.from(G558.subarray(FLOOR_PALETTE_D3_OFFSET, FLOOR_PALETTE_D3_OFFSET + 16), (v) => v / 10).join(', ')}]`,
  '/**',
  ' * G163_as_Graphic558_Frame_Walls, by view square (D3C, D3L, D3R, D2C, D2L, D2R, D1C, D1L, D1R, D0C, D0L, D0R, D3R2, D3L2):',
  ' * F100 blits the wall bitmap (byteWidth * 2 pixels wide, height rows) from (x, y) into the box. byteWidth 0: not drawn.',
  ' */',
  'export const WALL_FRAMES: readonly { box: { x1: number; x2: number; y1: number; y2: number }; byteWidth: number; height: number; x: number; y: number }[] = [',
  ...Array.from({ length: WALL_FRAME_COUNT }, (_, k) => {
    const [x1, x2, y1, y2, byteWidth, height, x, y] = Array.from(G558.subarray(WALL_FRAMES_OFFSET + k * 8, WALL_FRAMES_OFFSET + k * 8 + 8))
    return `  { box: { x1: ${x1}, x2: ${x2}, y1: ${y1}, y2: ${y2} }, byteWidth: ${byteWidth}, height: ${height}, x: ${x}, y: ${y} },`
  }),
  ']',
  '/**',
  ' * G140..G160_s_Graphic558_Frame_FloorPit_D3L .. CeilingPit_D0R, in declaration',
  ' * order: [x1, x2, y1, y2, byteWidth, height, sourceX, sourceY] (destination box',
  ' * in the viewport, source bitmap byte width = half its pixel width).',
  ' */',
  `export const PIT_FRAMES: readonly (readonly number[])[] = [${Array.from({ length: PIT_FRAME_COUNT }, (_, k) => {
    const o = PIT_FRAMES_OFFSET + (PIT_FRAME_COUNT - 1 - k) * 8
    return `[${Array.from(G558.subarray(o, o + 8)).join(', ')}]`
  }).join(', ')}]`,
  '/**',
  ' * G188_as_Graphic558_FieldAspects by view square: [nativeBitmapRelativeIndex,',
  ' * baseStartUnitIndex, transparentColor (bit 7: no mask), mask (bit 7: flip;',
  ' * 255: none), byteWidth, height, x, (unused)].',
  ' */',
  `export const FIELD_ASPECTS: readonly (readonly number[])[] = [${Array.from({ length: 12 }, (_, k) => `[${Array.from(G558.subarray(FIELD_ASPECTS_OFFSET + k * 8, FIELD_ASPECTS_OFFSET + k * 8 + 8)).join(', ')}]`).join(', ')}]`,
)
const bytes = (offset: number, count: number) => Array.from(G558.subarray(offset, offset + count))
const byteList = (offset: number, count: number) => `[${bytes(offset, count).join(', ')}]`
/** `count` 8-byte FRAMEs stored last-declared first, returned in declaration order. */
const reversedFrames = (offset: number, count: number) =>
  `[\n${Array.from({ length: count }, (_, k) => `  ${byteList(offset + (count - 1 - k) * 8, 8)},`).join('\n')}\n]`
const coordinateSets = (offset: number, sets: number, entries: number) =>
  `[\n${Array.from({ length: sets }, (_, k) => `  [${Array.from({ length: entries }, (_, e) => byteList(offset + (k * entries + e) * 6, 6)).join(', ')}],`).join('\n')}\n]`
lines.push(
  '/**',
  ' * G110..G139_s_Graphic558_Frame_Stairs*, in declaration order: StairsUpFront D3L D3C D3R D2L D2C D2R D1L D1C D1R D0L D0R,',
  ' * StairsDownFront (same 11), StairsSide_D2L, _D2R, StairsUpSide_D1L, _D1R, StairsDownSide_D1L, _D1R, StairsSide_D0L, _D0R.',
  ' * Same format as PIT_FRAMES.',
  ' */',
  `export const STAIRS_FRAMES: readonly (readonly number[])[] = ${reversedFrames(STAIRS_FRAMES_OFFSET, STAIRS_FRAME_COUNT)}`,
  '/**',
  ' * G164..G178 door frame FRAMEs, in declaration order: Left_D3L, Right_D3R, Left_D3C, Right_D3C, Left_D2C, Right_D2C,',
  ' * Left_D1C, Right_D1C, D0C, Top_D2L, Top_D2C, Top_D2R, Top_D1L, Top_D1C, Top_D1R. Same format as PIT_FRAMES.',
  ' */',
  `export const DOOR_FRAME_FRAMES: readonly (readonly number[])[] = ${reversedFrames(DOOR_FRAME_FRAMES_OFFSET, DOOR_FRAME_FRAME_COUNT)}`,
  '/**',
  ' * G179..G187_s_Graphic558_Frames_Door_D3L, D3C, D3R, D2L, D2C, D2R, D1L, D1C, D1R: 10 FRAMEs each,',
  ' * ClosedOrDestroyed, Vertical[3], LeftHorizontal[3], RightHorizontal[3] (states 1-3). Same format as PIT_FRAMES.',
  ' */',
  `export const DOOR_FRAMES: readonly (readonly (readonly number[])[])[] = [\n${Array.from({ length: DOOR_FRAMES_COUNT }, (_, k) => {
    const o = DOOR_FRAMES_OFFSET + (DOOR_FRAMES_COUNT - 1 - k) * 80
    return `  [${Array.from({ length: 10 }, (_, f) => byteList(o + f * 8, 8)).join(', ')}],`
  }).join('\n')}\n]`,
  '/** G109_s_Graphic558_Box_ChampionPortraitOnWall: [x1, x2, y1, y2]. */',
  `export const CHAMPION_PORTRAIT_ON_WALL_BOX: readonly number[] = ${byteList(CHAMPION_PORTRAIT_ON_WALL_OFFSET, 4)}`,
  '/**',
  ' * G205_aaauc_Graphic558_WallOrnamentCoordinateSets [set][view wall C00_D3L_RIGHT .. C12_D1C_FRONT]:',
  ' * [x1, x2, y1, y2, byteWidth, height]. G194 gives the set of each global wall ornament.',
  ' */',
  `export const WALL_ORNAMENT_COORDINATE_SETS: readonly (readonly (readonly number[])[])[] = ${coordinateSets(WALL_ORNAMENT_COORDINATE_SETS_OFFSET, 8, 13)}`,
  `export const WALL_ORNAMENT_COORDINATE_SET_INDICES: readonly number[] = ${byteList(WALL_ORNAMENT_COORDINATE_SET_INDICES_OFFSET, 60)}`,
  '/** G190_auc_Graphic558_WallOrnamentDerivedBitmapIndexIncrement, by view wall. */',
  `export const WALL_ORNAMENT_DERIVED_INCREMENT: readonly number[] = ${byteList(WALL_ORNAMENT_DERIVED_INCREMENT_OFFSET, 12)}`,
  '/** G192_auc_Graphic558_AlcoveOrnamentIndices and G193_ai_Graphic558_FountainOrnamentIndices: global wall ornament indices. */',
  `export const ALCOVE_ORNAMENT_INDICES: readonly number[] = ${byteList(ALCOVE_ORNAMENT_INDICES_OFFSET, 3)}`,
  `export const FOUNTAIN_ORNAMENT_INDEX = ${word(G558, FOUNTAIN_ORNAMENT_INDEX_OFFSET)}`,
  '/** G206_aaauc_Graphic558_FloorOrnamentCoordinateSets [set][view floor C0_D3L .. C8_D1R], same format; G195 by global floor ornament. */',
  `export const FLOOR_ORNAMENT_COORDINATE_SETS: readonly (readonly (readonly number[])[])[] = ${coordinateSets(FLOOR_ORNAMENT_COORDINATE_SETS_OFFSET, 3, 9)}`,
  `export const FLOOR_ORNAMENT_COORDINATE_SET_INDICES: readonly number[] = ${byteList(FLOOR_ORNAMENT_COORDINATE_SET_INDICES_OFFSET, 9)}`,
  '/** G191_auc_Graphic558_FloorOrnamentNativeBitmapIndexIncrements: which of a floor ornament\'s 6 bitmaps each view floor uses. */',
  `export const FLOOR_ORNAMENT_BITMAP_INCREMENTS: readonly number[] = ${byteList(FLOOR_ORNAMENT_BITMAP_INCREMENTS_OFFSET, 9)}`,
  '/** G207_aaauc_Graphic558_DoorOrnamentCoordinateSets [set][C0_D3LCR .. C2_D1LCR], same format, in door bitmap coordinates; G196 by global door ornament. */',
  `export const DOOR_ORNAMENT_COORDINATE_SETS: readonly (readonly (readonly number[])[])[] = ${coordinateSets(DOOR_ORNAMENT_COORDINATE_SETS_OFFSET, 4, 3)}`,
  `export const DOOR_ORNAMENT_COORDINATE_SET_INDICES: readonly number[] = ${byteList(DOOR_ORNAMENT_COORDINATE_SET_INDICES_OFFSET, 12)}`,
  '/** G200 / G201: palette changes for door ornaments shrunk for D3 / D2. */',
  `export const DOOR_ORNAMENT_PALETTE_D3: readonly number[] = [${paletteChanges(DOOR_ORNAMENT_PALETTE_D3_OFFSET).join(', ')}]`,
  `export const DOOR_ORNAMENT_PALETTE_D2: readonly number[] = [${paletteChanges(DOOR_ORNAMENT_PALETTE_D2_OFFSET).join(', ')}]`,
  '/** G202_ac_Graphic558_Box_WallPatchBehindInscription: [x1, x2, y1, y2], filled from the D1LCR wall at (94, 28). */',
  `export const WALL_PATCH_BEHIND_INSCRIPTION: readonly number[] = ${byteList(WALL_PATCH_BEHIND_INSCRIPTION_OFFSET, 4)}`,
  '/** G203_ac_Graphic558_InscriptionLineY: bottom row of each line of a readable (D1C) inscription. */',
  `export const INSCRIPTION_LINE_Y: readonly number[] = ${byteList(INSCRIPTION_LINE_Y_OFFSET, 4)}`,
  '/** G204_ac_Graphic558_UnreadableInscriptionBoxY2 [derived increment * 3 + line count - 1]: how much of the plaque a 1-3 line text covers. */',
  `export const UNREADABLE_INSCRIPTION_Y2: readonly number[] = ${byteList(UNREADABLE_INSCRIPTION_Y2_OFFSET, 15)}`,
  '/** G257_aac_Graphic559_InscriptionEscapeReplacementStrings: F168 expands code 30 + n in inscriptions to these font codes. */',
  `export const INSCRIPTION_ESCAPE_STRINGS: readonly (readonly number[])[] = [${Array.from({ length: 32 }, (_, k) => {
    const codes = Array.from(G559.subarray(INSCRIPTION_ESCAPE_STRINGS_OFFSET + k * 8, INSCRIPTION_ESCAPE_STRINGS_OFFSET + k * 8 + 8))
    const end = codes.indexOf(0)
    return `[${codes.slice(0, end < 0 ? 8 : end).join(', ')}]`
  }).join(', ')}]`,
)
writeFileSync(output, lines.join('\n') + '\n')
console.log(`Wrote ${output}`)
