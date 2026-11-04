import { type Box, boxContains } from '../core/geometry.ts'
import { Graphic, graphic } from '../data/graphics.ts'
import { NO_CHAMPION } from '../dungeon/party.ts'
import { SYMBOL_STEP_COUNT, SYMBOLS_PER_STEP, runeOf } from '../magic/runes.ts'
import { type MagicContext, SpellCastResult, addChampionSymbol, castMagicCasterSpell, deleteChampionSymbol } from '../magic/spells.ts'
import { bitmapToCanvas, fillBox, highlightScreenBox } from '../render/bitmap.ts'
import { drawText } from '../render/text.ts'
import { SPELL_AREA_MOUSE_INPUT } from './graphicsData.ts'
import { MouseButton, type PointerInput, type ScreenPoint } from './input.ts'
import { type RuneGlyphRenderer, VECTOR_RUNE_GLYPHS } from './runeGlyphs.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** G000_s_Graphic562_Box_SpellArea: the spell area, just below the champion status boxes. */
export const SPELL_AREA_BOX: Box = { x1: 224, x2: 319, y1: 42, y2: 74 }
/** G504_s_Graphic560_Box_SpellAreaControls: the champion tabs strip. */
const CONTROLS_BOX: Box = { x1: 233, x2: 319, y1: 42, y2: 49 }
/** F370: clicks at or above this row are on the tabs. */
const TABS_LAST_Y = 48

/** DEFS.H C101..C108_COMMAND_CLICK_IN_SPELL_AREA_*. */
const Command = { Symbol1: 101, RecantSymbol: 107, CastSpell: 108 } as const
/** F369 highlights the cast button with this box rather than its mouse box. */
const CAST_HIGHLIGHT_BOX: Box = { x1: 234, x2: 303, y1: 63, y2: 73 }

/** Spell area lines 2 (available runes) and 3 (keyed runes) start at these rows (F394). */
const LINE_Y = [50, 62] as const
const LINE_HEIGHT = 12

/**
 * Glyph centres. F397 prints available rune k at x = 239 + 14k, F398 keyed
 * rune i at x = 241 + 9i, 5-pixel font glyphs with their top row at y 54
 * and 66: these are the centres of those glyphs.
 */
const availableRuneCenter = (k: number) => ({ x: 241 + 14 * k, y: 56 })
const keyedRuneCenter = (i: number) => ({ x: 243 + 9 * i, y: 68 })
/** Vector glyph sizes: the rune buttons are 13x11, keyed runes sit 9 pixels apart. */
const AVAILABLE_RUNE_SIZE = 9
const KEYED_RUNE_SIZE = 7

/**
 * F362/F363: a clicked box is highlighted for one vertical blank (Vsync)
 * before the click is processed: one 50 Hz frame.
 */
const CLICK_HIGHLIGHT_MS = 20

const COLOR_BLACK = 0
const COLOR_CYAN = 4

/**
 * F370 tab hit ranges, by current caster: [champion, x1, x2]. Literal port,
 * including the wider leftmost range when champion 4 is the caster.
 */
const TAB_CLICK_RANGES: readonly (readonly (readonly [number, number, number])[])[] = [
  [[1, 280, 291], [2, 294, 305], [3, 308, 319]],
  [[0, 233, 244], [2, 294, 305], [3, 308, 319]],
  [[0, 233, 244], [1, 247, 258], [3, 308, 319]],
  [[1, 247, 258], [2, 261, 272], [0, 224, 244]],
]

/**
 * F393 tabs: the caster's is 45 pixels wide with their name; the others are
 * 12-pixel tabs on either side of it.
 */
function tabBox(caster: number, champion: number): Box {
  if (champion === caster) return { x1: 233 + 14 * caster, x2: 277 + 14 * caster, y1: 42, y2: 49 }
  const x1 = champion < caster ? 233 + 14 * champion : 280 + 14 * (champion - 1)
  return { x1, x2: x1 + 11, y1: 42, y2: 48 }
}

/**
 * The spell area (MENUS.C F392-F400, COMMAND.C F369-F370). Tabs along the
 * top pick the magic caster; below are the six runes of the caster's
 * current symbol step, then the runes keyed so far with the cast button
 * around them and the recant arrow on the right.
 */
export class SpellArea {
  /** Rune art; swap for another RuneGlyphRenderer (e.g. bitmap tiles). */
  glyphs: RuneGlyphRenderer = VECTOR_RUNE_GLYPHS

  private readonly ctx: MagicContext
  private readonly background = bitmapToCanvas(graphic(Graphic.MenuSpellAreaBackground))
  private readonly lines = bitmapToCanvas(graphic(Graphic.MenuSpellAreaLines))
  private highlight: { box: Box; until: number } | null = null

  constructor(input: PointerInput, ctx: MagicContext) {
    this.ctx = ctx
    // C100_COMMAND_CLICK_IN_SPELL_AREA, from the primary interface inputs.
    input.addRegion({
      box: SPELL_AREA_BOX,
      buttons: MouseButton.Left,
      enabled: () => ctx.party.magicCasterIndex !== NO_CHAMPION,
      onPress: (p) => this.click(p),
    })
  }

  /**
   * Port of F394_MENUS_SetMagicCasterAndDrawSpellArea's state change: the
   * caster can't be a dead champion, and each champion keeps their own runes.
   */
  setMagicCaster(index: number): void {
    const { party } = this.ctx
    if (index === party.magicCasterIndex) return
    if (index !== NO_CHAMPION && !party.champions[index].currentHealth) return
    party.magicCasterIndex = index
  }

  draw(ctx: Ctx2D, now: number): void {
    const { party } = this.ctx
    const caster = party.champions[party.magicCasterIndex]
    if (!caster) return
    const { x1, y1 } = SPELL_AREA_BOX

    ctx.drawImage(this.background, x1, y1)
    this.drawControls(ctx)
    // Lines 2 and 3 of graphic #11, minus their first and last pixel rows.
    LINE_Y.forEach((y, i) => ctx.drawImage(this.lines, 0, (i + 1) * LINE_HEIGHT + 1, 96, LINE_HEIGHT - 1, x1, y + 1, 96, LINE_HEIGHT - 1))

    for (let k = 0; k < SYMBOLS_PER_STEP; k++) {
      const { x, y } = availableRuneCenter(k)
      this.glyphs.draw(ctx, runeOf(caster.symbolStep, k), x, y, AVAILABLE_RUNE_SIZE, COLOR_CYAN)
    }
    caster.symbols.slice(0, SYMBOL_STEP_COUNT).forEach((rune, i) => {
      const { x, y } = keyedRuneCenter(i)
      this.glyphs.draw(ctx, rune, x, y, KEYED_RUNE_SIZE, COLOR_CYAN)
    })

    if (this.highlight && now >= this.highlight.until) this.highlight = null
    if (this.highlight) {
      const { box } = this.highlight
      highlightScreenBox(ctx, box.x1, box.x2, box.y1, box.y2)
    }
  }

  /**
   * F393_MENUS_DrawSpellAreaControls: highlight boxes (black to cyan) for
   * the caster's tab, with their name, and for every other living champion.
   */
  private drawControls(ctx: Ctx2D): void {
    const { party } = this.ctx
    const caster = party.magicCasterIndex
    fillBox(ctx, CONTROLS_BOX.x1, CONTROLS_BOX.x2, CONTROLS_BOX.y1, CONTROLS_BOX.y2, COLOR_BLACK)
    party.champions.forEach((champion, i) => {
      if (i !== caster && !champion.currentHealth) return
      const box = tabBox(caster, i)
      fillBox(ctx, box.x1, box.x2, box.y1, box.y2, COLOR_CYAN)
      if (i === caster) drawText(ctx, box.x1 + 2, 48, COLOR_BLACK, COLOR_CYAN, champion.name)
    })
  }

  /** Port of F370_COMMAND_ProcessType100_ClickInSpellArea. */
  private click(p: ScreenPoint): void {
    const { party } = this.ctx
    if (p.y <= TABS_LAST_Y) {
      const tab = TAB_CLICK_RANGES[party.magicCasterIndex].find(([, x1, x2]) => p.x >= x1 && p.x <= x2)
      if (tab && tab[0] < party.champions.length) this.setMagicCaster(tab[0])
      return
    }
    const input = SPELL_AREA_MOUSE_INPUT.find((m) => boxContains(m.box, p.x, p.y))
    if (input) this.clickSymbolsArea(input.command, input.box)
  }

  /** Port of F369_COMMAND_ProcessTypes101To108_ClickInSpellSymbolsArea. */
  private clickSymbolsArea(command: number, box: Box): void {
    const caster = this.ctx.party.champions[this.ctx.party.magicCasterIndex]
    if (command === Command.CastSpell) {
      if (!caster.symbols.length) return
      this.flash(CAST_HIGHLIGHT_BOX)
      // F369: a successful spell ends the current tick (G321_B_StopWaitingForPlayerInput).
      if (castMagicCasterSpell(this.ctx) === SpellCastResult.Success) this.ctx.engine.stopWaitingForInput()
      return
    }
    this.flash(box)
    if (command === Command.RecantSymbol) deleteChampionSymbol(caster)
    else addChampionSymbol(caster, command - Command.Symbol1)
  }

  private flash(box: Box): void {
    this.highlight = { box, until: performance.now() + CLICK_HIGHLIGHT_MS }
  }
}
