import { type Box, boxContains } from '../core/geometry.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { Graphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, crop, shrinkBitmap } from '../data/graphicsDat.ts'
import type { Dungeon } from '../dungeon/mockMap.ts'
import type { Projectiles } from '../dungeon/projectiles.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { iconIndex } from '../items/items.ts'
import { type Champion, Slot } from '../party/champion.ts'
import { type MeleeTargets, actionName, actionSetIndex, getActionList, performAction } from '../party/championActions.ts'
import type { ExperienceContext } from '../party/experience.ts'
import { bitmapToCanvas, fillBox, highlightScreenBox } from '../render/bitmap.ts'
import { drawText } from '../render/text.ts'
import {
  ACTION_AREA_ICON_PALETTE,
  ACTION_AREA_ICONS_MOUSE_INPUT,
  ACTION_AREA_NAMES_MOUSE_INPUT,
  ACTION_DAMAGE_BOXES,
  ACTION_MENU_BOXES,
} from './graphicsData.ts'
import { MouseButton, type PointerInput, type ScreenPoint } from './input.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** G001_s_Graphic562_Box_ActionArea. */
export const ACTION_AREA_BOX: Box = { x1: 224, x2: 319, y1: 77, y2: 121 }

/** F386: champion i's icon box is x 233 + 22i (20 wide), y 86-120, with the 16x16 icon at y 95. */
const ICON_BOX_WIDTH = 20
const ICON_BOX_HEIGHT = 35
const ICON_BOX_Y = 86
const ICON_Y = 95
const iconBoxX = (index: number) => 233 + 22 * index

/** F385: the damage splash, native (> 40), medium (> 15) or small, and where it goes. */
let damageSplashes: { box: Box; image: OffscreenCanvas }[] | undefined
const getDamageSplashes = () =>
  (damageSplashes ??= [
    { box: ACTION_DAMAGE_BOXES[0], image: bitmapToCanvas(shrinkBitmap(graphic(Graphic.DamageToCreature), 42, 37)) },
    { box: ACTION_DAMAGE_BOXES[1], image: bitmapToCanvas(shrinkBitmap(graphic(Graphic.DamageToCreature), 64, 37)) },
    { box: ACTION_MENU_BOXES[2], image: bitmapToCanvas(graphic(Graphic.DamageToCreature)) },
  ])

/** C201_ICON_ACTION_ICON_EMPTY_HAND, in graphic #48 (icons 192-223, 16 per row). */
const EMPTY_HAND_ICON = 201

/** DEFS.H C112_COMMAND_CLICK_IN_ACTION_AREA_PASS, C113.._ACTION_0, C116.._CHAMPION_0_ACTION. */
const Command = { Pass: 112, Action0: 113, Champion0Action: 116 } as const
/** F371's highlight boxes: pass, then actions 0-2. */
const PASS_HIGHLIGHT_BOX: Box = { x1: 285, x2: 319, y1: 77, y2: 83 }
const actionHighlightBox = (i: number): Box => ({ x1: 234, x2: 318, y1: 86 + 12 * i, y2: 96 + 12 * i })
const CLICK_HIGHLIGHT_MS = 20

const COLOR_BLACK = 0
const COLOR_CYAN = 4
/** C007_CHAMPION_NAME_MAXIMUM_LENGTH, C012_ACTION_NAME_MAXIMUM_LENGTH: F041 pads with spaces. */
const NAME_LENGTH = 7
const ACTION_NAME_LENGTH = 12

/**
 * F386's icon box: cyan, with the action hand's icon recoloured by G498
 * (a black silhouette): the empty hand, or the object held. An object with
 * no actions shows an empty cyan box.
 */
function iconBoxBitmap(icon: number | null): IndexedBitmap {
  const pixels = new Uint8Array(ICON_BOX_WIDTH * ICON_BOX_HEIGHT).fill(COLOR_CYAN)
  if (icon !== null) {
    const local = icon & 31
    const bitmap = crop(graphic(Graphic.FirstObjectIcons + (icon >> 5)), (local & 15) * 16, (local >> 4) * 16, 16, 16)
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        pixels[(ICON_Y - ICON_BOX_Y + y) * ICON_BOX_WIDTH + 2 + x] = ACTION_AREA_ICON_PALETTE[bitmap.pixels[y * 16 + x]]
      }
    }
  }
  return { width: ICON_BOX_WIDTH, height: ICON_BOX_HEIGHT, pixels }
}

/** The icon F386 shows for a champion: their action hand's object, the empty hand, or none. */
function actionIcon(champion: Champion): number | null {
  const item = champion.slots[Slot.ActionHand]
  if (!item) return EMPTY_HAND_ICON
  return actionSetIndex(champion) === null ? null : iconIndex(item)
}

/**
 * The action area below the spell area (MENUS.C F383-F391, COMMAND.C
 * F371). It shows each living champion's action hand; click one to open
 * that champion's action menu, then click an action to perform it, or
 * PASS. While a champion recovers from an action or a spell (their
 * action is disabled), their icon is shaded and can't be clicked.
 */
export class ActionArea {
  private readonly engine: TickEngine
  private readonly dungeon: Dungeon
  private readonly party: Party
  private readonly targets: MeleeTargets
  private readonly projectiles: Projectiles
  private readonly experience: ExperienceContext
  /** G513_i_ActionDamage: shown in place of the icons until the champion's action is ready again. */
  private damage: { value: number | 'cantReach'; championIndex: number; untilTick: number } | null = null
  /** Icon boxes by icon index (and shaded, F136_VIDEO_ShadeScreenBox: every other pixel black). */
  private readonly icons = new Map<string, OffscreenCanvas>()
  private readonly menu = bitmapToCanvas(graphic(Graphic.MenuActionArea))
  /** G506_i_ActingChampionOrdinal - 1: whose menu is open, or NO_CHAMPION (icons shown). */
  private actingChampionIndex = NO_CHAMPION
  /** G511_auc_ActionList: the open menu's actions. */
  private actionList: number[] = []
  private highlight: { box: Box; until: number } | null = null

  constructor(
    input: PointerInput,
    engine: TickEngine,
    dungeon: Dungeon,
    party: Party,
    targets: MeleeTargets,
    projectiles: Projectiles,
    experience: ExperienceContext,
  ) {
    this.engine = engine
    this.dungeon = dungeon
    this.party = party
    this.targets = targets
    this.projectiles = projectiles
    this.experience = experience
    input.addRegion({
      box: ACTION_AREA_BOX,
      buttons: MouseButton.Left,
      enabled: () => party.champions.length > 0,
      onPress: (p) => this.click(p),
    })
  }

  get actingChampion(): number {
    return this.actingChampionIndex
  }

  draw(ctx: Ctx2D, now: number): void {
    const { x1, x2, y1, y2 } = ACTION_AREA_BOX
    fillBox(ctx, x1, x2, y1, y2, COLOR_BLACK)
    if (this.actingChampionIndex !== NO_CHAMPION && !this.party.champions[this.actingChampionIndex].currentHealth) {
      this.clearActingChampion()
    }
    const damage = this.damage
    if (damage && this.engine.gameTime >= damage.untilTick && !this.party.champions[damage.championIndex]?.actionDisabled) this.damage = null
    if (this.actingChampionIndex === NO_CHAMPION && this.damage) {
      this.drawDamage(ctx, this.damage.value)
    } else if (this.actingChampionIndex === NO_CHAMPION) {
      this.party.champions.forEach((champion, i) => {
        if (!champion.currentHealth) return
        ctx.drawImage(this.iconBox(actionIcon(champion), champion.actionDisabled), iconBoxX(i), ICON_BOX_Y)
      })
    } else {
      this.drawMenu(ctx)
    }
    if (this.highlight && now >= this.highlight.until) this.highlight = null
    if (this.highlight) {
      const { box } = this.highlight
      highlightScreenBox(ctx, box.x1, box.x2, box.y1, box.y2)
    }
  }

  private iconBox(icon: number | null, shaded: boolean): OffscreenCanvas {
    const key = `${icon}|${shaded}`
    let canvas = this.icons.get(key)
    if (!canvas) {
      canvas = bitmapToCanvas(iconBoxBitmap(icon), shaded ? { shade: COLOR_BLACK } : {})
      this.icons.set(key, canvas)
    }
    return canvas
  }

  /** Port of F385_MENUS_DrawActionDamage. */
  private drawDamage(ctx: Ctx2D, damage: number | 'cantReach'): void {
    if (damage === 'cantReach') {
      drawText(ctx, 242, 100, COLOR_CYAN, COLOR_BLACK, "CAN'T REACH")
      return
    }
    const { box, image } = getDamageSplashes()[damage > 40 ? 2 : damage > 15 ? 1 : 0]
    ctx.drawImage(image, box.x1, box.y1)
    const text = String(damage)
    drawText(ctx, 274 - 3 * text.length, 100, COLOR_CYAN, COLOR_BLACK, text)
  }

  /** F387_MENUS_DrawActionArea with a champion acting: the menu art sized for the action count. */
  private drawMenu(ctx: Ctx2D): void {
    const box = ACTION_MENU_BOXES[this.actionList.length - 1]
    const w = box.x2 - box.x1 + 1
    const h = box.y2 - box.y1 + 1
    ctx.drawImage(this.menu, 0, 0, w, h, box.x1, box.y1, w, h)
    const name = this.party.champions[this.actingChampionIndex].name
    drawText(ctx, 235, 83, COLOR_BLACK, COLOR_CYAN, name.padEnd(NAME_LENGTH))
    for (let i = 0; i < 3; i++) {
      const action = this.actionList[i]
      drawText(ctx, 241, 93 + i * 12, COLOR_CYAN, COLOR_BLACK, (action === undefined ? '' : actionName(action)).padEnd(ACTION_NAME_LENGTH))
    }
  }

  /** Port of F371_COMMAND_ProcessType111To115_ClickInActionArea. */
  private click(p: ScreenPoint): void {
    if (this.actingChampionIndex !== NO_CHAMPION) {
      const input = ACTION_AREA_NAMES_MOUSE_INPUT.find((m) => boxContains(m.box, p.x, p.y))
      if (!input) return
      if (input.command === Command.Pass) {
        this.flash(PASS_HIGHLIGHT_BOX)
        this.clearActingChampion()
        return
      }
      const listIndex = input.command - Command.Action0
      if (listIndex >= this.actionList.length) return
      this.flash(actionHighlightBox(listIndex))
      // F391_MENUS_DidClickTriggerAction: a performed action ends the tick early.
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
    const input = ACTION_AREA_ICONS_MOUSE_INPUT.find((m) => boxContains(m.box, p.x, p.y))
    if (!input) return
    const index = input.command - Command.Champion0Action
    if (index < this.party.champions.length) this.setActingChampion(index)
  }

  /** Port of F389_MENUS_ProcessCommands116To119_SetActingChampion. */
  private setActingChampion(index: number): void {
    const champion = this.party.champions[index]
    if (champion.actionDisabled || !champion.currentHealth || actionSetIndex(champion) === null) return
    this.actingChampionIndex = index
    this.actionList = getActionList(champion)
  }

  /** F388_MENUS_ClearActingChampion. */
  private clearActingChampion(): void {
    this.actingChampionIndex = NO_CHAMPION
    this.actionList = []
  }

  private flash(box: Box): void {
    this.highlight = { box, until: performance.now() + CLICK_HIGHLIGHT_MS }
  }
}
