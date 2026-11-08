import type { TickEngine } from '../core/tickEngine.ts'
import type { A36MData } from '../data/a36m.ts'
import { type IndexedBitmap, shrinkBitmap } from '../data/graphicsDat.ts'
import { ACTION_AREA_ICON_PALETTE, TEXTS } from '../data/tables.ts'
import type { Dungeon } from '../dungeon/mockMap.ts'
import type { Projectiles } from '../dungeon/projectiles.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { iconIndex } from '../items/items.ts'
import { type Champion, Slot } from '../party/champion.ts'
import { type MeleeTargets, actionName, actionSetIndex, getActionList, performAction } from '../party/championActions.ts'
import type { ExperienceContext } from '../party/experience.ts'
import { type Surface, areaToBox } from '../render/surface.ts'
import { MouseButton, type PointerInput, type ScreenPoint } from './input.ts'

/** Zones (ACTIDRAW.C, CLIKMENU.C). */
const Zone = {
  /** C011: the whole action area. */
  ActionArea: 11,
  /** C075: where the damage splash and the action result go. */
  ActionResult: 75,
  /** C077 / C079: the menu graphic for two and one actions (three use the whole area). */
  TwoActionsMenu: 77,
  OneActionMenu: 79,
  /** C080: the acting champion's name; C085-C087: the action names. */
  ChampionName: 80,
  FirstActionName: 85,
  /** C082-C084: the actions' click and highlight boxes; C098: PASS. */
  Action0: 82,
  Pass: 98,
  /** C089-C092: each champion's action box; C093-C096: the icon in it. */
  ChampionAction: 89,
  ChampionActionIcon: 93,
} as const

/** C010_GRAPHIC_MENU_ACTION_AREA, C014_GRAPHIC_DAMAGE_TO_CREATURE. */
const Graphic = { MenuActionArea: 10, DamageToCreature: 14 } as const
/** G2093-G2096: the damage splash shrunk for medium (16-40) and small damage. */
const DAMAGE_MEDIUM = { width: 64, height: 37 }
const DAMAGE_SMALL = { width: 42, height: 37 }
/** C201_ICON_ACTION_ICON_EMPTY_HAND. */
const EMPTY_HAND_ICON = 201
/** C71_CANT_REACH. */
const TEXT_CANT_REACH = 71
/** C72_NEED_AMMO. */
const TEXT_NEED_AMMO = 72
/** C007_CHAMPION_NAME_MAXIMUM_LENGTH, C012_ACTION_NAME_MAXIMUM_LENGTH: F0768 pads with spaces. */
const NAME_LENGTH = 7
const ACTION_NAME_LENGTH = 12
/** F0362 / F0698: highlighting inverts bit plane 2 (black <-> cyan). */
const HIGHLIGHT_XOR_MASK = 4
const CLICK_HIGHLIGHT_MS = 20
const COLOR_BLACK = 0
const COLOR_CYAN = 4

/**
 * The action area below the spell area (F0383-F0391, F0371). It shows each
 * living champion's action hand; click one to open that champion's action
 * menu, then click an action to perform it, or PASS. While a champion
 * recovers from an action or a spell (their action is disabled), their
 * icon is hatched and can't be clicked.
 */
export class ActionArea {
  private readonly engine: TickEngine
  private readonly dungeon: Dungeon
  private readonly party: Party
  private readonly targets: MeleeTargets
  private readonly projectiles: Projectiles
  private readonly experience: ExperienceContext
  /** G0513_i_ActionDamage: shown in place of the icons until the champion's action is ready again. */
  private damage: { value: number | 'cantReach' | 'needAmmo'; championIndex: number; untilTick: number } | null = null
  private readonly screen: Surface
  private readonly data: A36MData
  /** The icons recoloured by G0498, by icon index. */
  private readonly icons = new Map<number, IndexedBitmap>()
  private readonly damageSplashes: IndexedBitmap[]
  /** G0506_ui_ActingChampionOrdinal - 1: whose menu is open, or NO_CHAMPION (icons shown). */
  private actingChampionIndex = NO_CHAMPION
  /** G0713_s_ActionList: the open menu's actions. */
  private actionList: number[] = []
  private highlight: { zone: number; until: number } | null = null

  constructor(
    input: PointerInput,
    screen: Surface,
    data: A36MData,
    engine: TickEngine,
    dungeon: Dungeon,
    party: Party,
    targets: MeleeTargets,
    projectiles: Projectiles,
    experience: ExperienceContext,
  ) {
    this.screen = screen
    this.data = data
    const splash = data.bitmap(Graphic.DamageToCreature)
    this.damageSplashes = [shrinkBitmap(splash, DAMAGE_SMALL.width, DAMAGE_SMALL.height), shrinkBitmap(splash, DAMAGE_MEDIUM.width, DAMAGE_MEDIUM.height), splash]
    this.engine = engine
    this.dungeon = dungeon
    this.party = party
    this.targets = targets
    this.projectiles = projectiles
    this.experience = experience
    input.addRegion({
      box: areaToBox(screen.zone(Zone.ActionArea)!),
      buttons: MouseButton.Left,
      // C111 is ignored while a candidate is on trial (G0299).
      enabled: () => party.champions.length > 0 && party.candidateIndex === NO_CHAMPION,
      onPress: (p) => this.click(p),
    })
  }

  get actingChampion(): number {
    return this.actingChampionIndex
  }

  /** F0387_MENUS_DrawActionArea (or F0385's damage, until the champion can act again). */
  draw(now: number): void {
    this.screen.fillZone(Zone.ActionArea, COLOR_BLACK)
    if (this.actingChampionIndex !== NO_CHAMPION && !this.party.champions[this.actingChampionIndex].currentHealth) {
      this.clearActingChampion()
    }
    const damage = this.damage
    if (damage && this.engine.gameTime >= damage.untilTick && !this.party.champions[damage.championIndex]?.actionDisabled) this.damage = null
    if (this.actingChampionIndex === NO_CHAMPION && this.damage) this.drawDamage(this.damage.value)
    else if (this.actingChampionIndex === NO_CHAMPION) this.party.champions.forEach((champion, i) => this.drawActionIcon(champion, i))
    else this.drawMenu()
    if (this.highlight && now >= this.highlight.until) this.highlight = null
    if (this.highlight) this.screen.xor(this.screen.zone(this.highlight.zone), HIGHLIGHT_XOR_MASK)
  }

  /**
   * F0386_MENUS_DrawActionIcon: a cyan box with the action hand's icon as
   * a black silhouette (G0498): the empty hand, or the object held. An
   * object with no actions leaves the box plain cyan.
   */
  private drawActionIcon(champion: Champion, index: number): void {
    const { screen } = this
    if (!champion.currentHealth) {
      screen.fillZone(Zone.ChampionAction + index, COLOR_BLACK)
      return
    }
    screen.fillZone(Zone.ChampionAction + index, COLOR_CYAN)
    const item = champion.slots[Slot.ActionHand]
    const icon = !item ? EMPTY_HAND_ICON : actionSetIndex(champion) === null ? null : iconIndex(item)
    if (icon !== null) screen.blitZone(this.actionIcon(icon), Zone.ChampionActionIcon + index)
    if (champion.actionDisabled) screen.shade(screen.zone(Zone.ChampionAction + index), COLOR_BLACK)
  }

  private actionIcon(icon: number): IndexedBitmap {
    let bitmap = this.icons.get(icon)
    if (!bitmap) {
      const source = this.data.objectIcon(icon)
      bitmap = { ...source, pixels: source.pixels.map((c) => ACTION_AREA_ICON_PALETTE[c]) }
      this.icons.set(icon, bitmap)
    }
    return bitmap
  }

  /** Port of F0385_MENUS_DrawActionDamage: the splash sized for the damage (> 40, > 15, less) with the number on it. */
  private drawDamage(damage: number | 'cantReach' | 'needAmmo'): void {
    const { screen } = this
    if (damage === 'cantReach' || damage === 'needAmmo') {
      screen.printZone(Zone.ActionResult, COLOR_CYAN, COLOR_BLACK, TEXTS[damage === 'cantReach' ? TEXT_CANT_REACH : TEXT_NEED_AMMO])
      return
    }
    screen.blitZone(this.damageSplashes[damage > 40 ? 2 : damage > 15 ? 1 : 0], Zone.ActionResult)
    screen.printZone(Zone.ActionResult, COLOR_CYAN, COLOR_BLACK, String(damage))
  }

  /** F0387 with a champion acting: the menu graphic sized for the action count, the name and the actions. */
  private drawMenu(): void {
    const { screen } = this
    const count = this.actionList.length
    screen.blitZone(this.data.bitmap(Graphic.MenuActionArea), count === 1 ? Zone.OneActionMenu : count === 2 ? Zone.TwoActionsMenu : Zone.ActionArea)
    screen.printZone(Zone.ChampionName, COLOR_BLACK, COLOR_CYAN, this.party.champions[this.actingChampionIndex].name.padEnd(NAME_LENGTH))
    for (let i = 0; i < 3; i++) {
      const action = this.actionList[i]
      screen.printZone(Zone.FirstActionName + i, COLOR_CYAN, COLOR_BLACK, (action === undefined ? '' : actionName(action)).padEnd(ACTION_NAME_LENGTH))
    }
  }

  /** Port of F0371_COMMAND_ProcessType111To115_ClickInActionArea_CPSE (G0452 / G0453 mouse inputs). */
  private click(p: ScreenPoint): void {
    const inZone = (zone: number) => this.screen.layout.contains(zone, p.x, p.y)
    if (this.actingChampionIndex !== NO_CHAMPION) {
      if (inZone(Zone.Pass)) {
        this.flash(Zone.Pass)
        this.clearActingChampion()
        return
      }
      const listIndex = [0, 1, 2].find((i) => inZone(Zone.Action0 + i))
      if (listIndex === undefined || listIndex >= this.actionList.length) return
      this.flash(Zone.Action0 + listIndex)
      // F0391_MENUS_DidClickTriggerAction: a performed action ends the tick early.
      const result = performAction(
        this.engine,
        this.dungeon.maps[this.party.mapIndex],
        this.party,
        this.targets,
        this.projectiles,
        this.experience,
        this.actingChampionIndex,
        this.actionList[listIndex],
      )
      if (result.performed) this.engine.stopWaitingForInput()
      if (result.damage !== null) {
        this.damage = { value: result.damage, championIndex: this.actingChampionIndex, untilTick: this.engine.gameTime + 1 }
      }
      this.clearActingChampion()
      return
    }
    const index = [0, 1, 2, 3].find((i) => inZone(Zone.ChampionAction + i))
    if (index !== undefined && index < this.party.champions.length) this.setActingChampion(index)
  }

  /** Port of F0389_MENUS_ProcessCommands116To119_SetActingChampion. */
  private setActingChampion(index: number): void {
    const champion = this.party.champions[index]
    if (champion.actionDisabled || !champion.currentHealth || actionSetIndex(champion) === null) return
    this.actingChampionIndex = index
    this.actionList = getActionList(champion)
  }

  /** F0388_MENUS_ClearActingChampion. */
  clearActingChampion(): void {
    this.actingChampionIndex = NO_CHAMPION
    this.actionList = []
  }

  /** Two champions' status boxes were swapped (party/reorder.ts): no action menu stays open, and the damage shown follows its champion. */
  championsSwapped(a: number, b: number): void {
    this.clearActingChampion()
    if (this.damage) this.damage.championIndex = this.damage.championIndex === a ? b : this.damage.championIndex === b ? a : this.damage.championIndex
  }

  private flash(zone: number): void {
    this.highlight = { zone, until: performance.now() + CLICK_HIGHLIGHT_MS }
  }
}
