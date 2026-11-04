/**
 * The 24 magic symbols (runes). DM numbers them by symbol step (tier) and
 * position: rune r is step r / 6, index r % 6. Champions store keyed runes
 * as characters 96 + r ('`' .. 'w'), which are also the rune glyphs in the
 * interface font (F0392_MENUS_BuildSpellAreaLine prints them as text).
 */

/** Symbol steps, in the order a spell is keyed. */
export const SymbolStep = {
  Power: 0,
  Element: 1,
  Form: 2,
  Alignment: 3,
} as const
export type SymbolStep = (typeof SymbolStep)[keyof typeof SymbolStep]

export const SYMBOL_STEP_COUNT = 4
export const SYMBOLS_PER_STEP = 6
export const RUNE_COUNT = SYMBOL_STEP_COUNT * SYMBOLS_PER_STEP

export const SYMBOL_STEP_NAMES = ['Power', 'Element', 'Form', 'Class / Alignment'] as const

/** Rune names from the Dungeon Master manual, indexed by rune number. */
export const RUNE_NAMES = [
  // Power
  'LO', 'UM', 'ON', 'EE', 'PAL', 'MON',
  // Element
  'YA', 'VI', 'OH', 'FUL', 'DES', 'ZO',
  // Form
  'VEN', 'EW', 'KATH', 'IR', 'BRO', 'GOR',
  // Class / Alignment
  'KU', 'ROS', 'DAIN', 'NETA', 'RA', 'SAR',
] as const

/** Character code of the first rune: Symbols[] holds 96 + rune. */
export const FIRST_SYMBOL_CHARACTER = 96

export const runeOf = (step: number, index: number) => step * SYMBOLS_PER_STEP + index
export const runeStep = (rune: number) => Math.floor(rune / SYMBOLS_PER_STEP) as SymbolStep
export const runeIndex = (rune: number) => rune % SYMBOLS_PER_STEP

/** "LO FUL IR" for a keyed sequence. */
export const runeSequenceName = (runes: readonly number[]) => runes.map((r) => RUNE_NAMES[r]).join(' ')
