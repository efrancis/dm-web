import type { A36MData } from '../data/a36m.ts'
import { NO_CHAMPION } from '../dungeon/party.ts'
import { FIRST_SYMBOL_CHARACTER, SYMBOL_STEP_COUNT, SYMBOLS_PER_STEP } from '../magic/runes.ts'
import { type MagicContext, SpellCastResult, addChampionSymbol, castMagicCasterSpell, deleteChampionSymbol } from '../magic/spells.ts'
import { type Surface, areaToBox } from '../render/surface.ts'
import { MouseButton, type PointerInput, type ScreenPoint } from './input.ts'

/** Zones (SPELDRAW.C, MENUDRAW.C, CLIKMENU.C). */
const Zone = {
  /** C013: the whole spell area. */
  SpellArea: 13,
  /** C221: the strip of champion tabs. */
  SetMagicCaster: 221,
  /** C224: 5 zones per caster: the 4 champions' tabs, then where the caster's name goes. */
  MagicCasterTab: 224,
  /** C245-C250: the 6 available runes' buttons. */
  Symbol1: 245,
  /** C252, C254. */
  CastSpell: 252,
  RecantSymbol: 254,
  /** C255-C260: where available rune k is printed; C261-C264: keyed rune i. */
  AvailableSymbol0: 255,
  ChampionSymbol0: 261,
} as const

/** C009_GRAPHIC_MENU_SPELL_AREA_LINES: the area's lines and buttons. */
const GRAPHIC_SPELL_AREA_LINES = 9
/** F0362 / F0698: highlighting inverts bit plane 2 (black <-> cyan). */
const HIGHLIGHT_XOR_MASK = 4
/**
 * F0370 highlights a rune button for 2 vertical blanks (F0022_MAIN_Delay);
 * the cast button stays highlighted until the tick ends (F0363).
 */
const SYMBOL_HIGHLIGHT_MS = 40
const CAST_HIGHLIGHT_MS = 1000 / 6
const COLOR_BLACK = 0
const COLOR_CYAN = 4

/**
 * The spell area (F0393, F0394, F0397, F0398, F0370). Tabs along the top
 * pick the magic caster; below are the six runes of the caster's current
 * symbol step, then the runes keyed so far in the cast button, and the
 * recant arrow on the right. Runes are characters of the font.
 */
export class SpellArea {
  private readonly ctx: MagicContext
  private readonly screen: Surface
  private readonly data: A36MData
  private highlight: { zone: number; until: number } | null = null

  constructor(input: PointerInput, screen: Surface, data: A36MData, ctx: MagicContext) {
    this.ctx = ctx
    this.screen = screen
    this.data = data
    // C100_COMMAND_CLICK_IN_SPELL_AREA, from the primary interface inputs.
    input.addRegion({
      box: areaToBox(screen.zone(Zone.SpellArea)!),
      buttons: MouseButton.Left,
      // C100 is ignored while a candidate is on trial (G0299).
      enabled: () => ctx.party.magicCasterIndex !== NO_CHAMPION && ctx.party.candidateIndex === NO_CHAMPION,
      onPress: (p) => this.click(p),
    })
  }

  /**
   * Port of F0394_MENUS_SetMagicCasterAndDrawSpellArea's state change: the
   * caster can't be a dead champion, and each champion keeps their own runes.
   */
  setMagicCaster(index: number): void {
    const { party } = this.ctx
    if (index === party.magicCasterIndex) return
    if (index !== NO_CHAMPION && !party.champions[index].currentHealth) return
    party.magicCasterIndex = index
  }

  /** F0394's drawing: the lines, the tabs (F0393), the available runes (F0397) and the keyed ones (F0398). */
  draw(now: number): void {
    const { screen, ctx } = this
    const caster = ctx.party.champions[ctx.party.magicCasterIndex]
    if (!caster) {
      screen.fillZone(Zone.SpellArea, COLOR_BLACK)
      return
    }
    screen.blitZone(this.data.bitmap(GRAPHIC_SPELL_AREA_LINES), Zone.SpellArea)
    this.drawControls()
    for (let k = 0; k < SYMBOLS_PER_STEP; k++) {
      screen.printZone(Zone.AvailableSymbol0 + k, COLOR_CYAN, COLOR_BLACK, String.fromCharCode(FIRST_SYMBOL_CHARACTER + SYMBOLS_PER_STEP * caster.symbolStep + k))
    }
    for (let i = 0; i < SYMBOL_STEP_COUNT; i++) {
      const rune = caster.symbols[i]
      screen.printZone(Zone.ChampionSymbol0 + i, COLOR_CYAN, COLOR_BLACK, rune === undefined ? ' ' : String.fromCharCode(FIRST_SYMBOL_CHARACTER + rune))
    }
    if (this.highlight && now >= this.highlight.until) this.highlight = null
    if (this.highlight) screen.xor(screen.zone(this.highlight.zone), HIGHLIGHT_XOR_MASK)
  }

  /** F0393_MENUS_DrawSpellAreaControls: a cyan tab for each living champion, the caster's wide with their name. */
  private drawControls(): void {
    const { screen } = this
    const { party } = this.ctx
    screen.fillZone(Zone.SetMagicCaster, COLOR_BLACK)
    const first = Zone.MagicCasterTab + party.magicCasterIndex * 5
    // When the last champion dies F0319 doesn't redraw the spell area: their tab (the caster's) stays.
    const partyDead = party.champions.every((c) => !c.currentHealth)
    party.champions.forEach((champion, i) => {
      if (champion.currentHealth || (partyDead && i === party.magicCasterIndex)) screen.xor(screen.zone(first + i), HIGHLIGHT_XOR_MASK)
    })
    screen.printZone(first + 4, COLOR_BLACK, COLOR_CYAN, party.champions[party.magicCasterIndex].name)
  }

  /** Port of F0370_COMMAND_ProcessType100_ClickInSpellArea_CPSE (G0454_as_Graphic561_MouseInput_SpellArea). */
  private click(p: ScreenPoint): void {
    const { screen, ctx } = this
    const { party } = ctx
    const caster = party.champions[party.magicCasterIndex]
    const inZone = (zone: number) => screen.layout.contains(zone, p.x, p.y)
    if (inZone(Zone.SetMagicCaster)) {
      const first = Zone.MagicCasterTab + party.magicCasterIndex * 5
      const index = party.champions.findIndex((_, i) => inZone(first + i))
      if (index !== -1) this.setMagicCaster(index)
      return
    }
    if (inZone(Zone.CastSpell)) {
      if (!caster.symbols.length) return
      this.flash(Zone.CastSpell, CAST_HIGHLIGHT_MS)
      // F0408: a successful spell ends the current tick (G0321_B_StopWaitingForPlayerInput).
      if (castMagicCasterSpell(ctx) === SpellCastResult.Success) ctx.engine.stopWaitingForInput()
      return
    }
    for (let k = 0; k < SYMBOLS_PER_STEP; k++) {
      if (!inZone(Zone.Symbol1 + k)) continue
      this.flash(Zone.Symbol1 + k, SYMBOL_HIGHLIGHT_MS)
      addChampionSymbol(caster, k)
      return
    }
    if (inZone(Zone.RecantSymbol)) {
      this.flash(Zone.RecantSymbol, SYMBOL_HIGHLIGHT_MS)
      deleteChampionSymbol(caster)
    }
  }

  private flash(zone: number, ms: number): void {
    this.highlight = { zone, until: performance.now() + ms }
  }
}
