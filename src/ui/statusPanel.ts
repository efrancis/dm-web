import { type Box, boxContains } from '../core/geometry.ts'
import { Graphic, croppedGraphic, graphic } from '../data/graphics.ts'
import type { Party } from '../dungeon/party.ts'
import { type Champion, Slot } from '../party/champion.ts'
import { clickInStatusBox, toggleInventory } from '../party/partyActions.ts'
import { bitmapToCanvas, fillBox } from '../render/bitmap.ts'
import { drawText } from '../render/text.ts'
import { MouseButton, type PointerInput } from './input.ts'
import { drawSlot } from './slots.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** C69_CHAMPION_STATUS_BOX_SPACING. Boxes are 67x29 with a 2-pixel gap. */
export const STATUS_BOX_SPACING = 69
const STATUS_BOX_WIDTH = 67
const STATUS_BOX_HEIGHT = 29
const MAX_CHAMPIONS = 4

/** G046_auc_Graphic562_ChampionColor: light green, yellow, red, blue. */
export const CHAMPION_COLORS = [7, 11, 8, 14] as const

const COLOR_DARK_GRAY = 1
const COLOR_GOLD = 9
const COLOR_DARKEST_GRAY = 12
const COLOR_LIGHTEST_GRAY = 13

/** Health, stamina and mana bars (F287): x within the box, rows 2-26. */
const BAR_X = [46, 53, 60] as const
const BAR_WIDTH = 4
const BAR_TOP = 2
const BAR_MAX_HEIGHT = 25

/** G030 slot boxes 0-7, relative to the status box: ready hand, action hand. */
const HAND_SLOT_POSITIONS = [
  { slot: Slot.ReadyHand, x: 4, y: 10 },
  { slot: Slot.ActionHand, x: 24, y: 10 },
] as const

/** G054_ai_Graphic562_Box_ChampionIcons, indexed by view cell (front-left clockwise). */
const CHAMPION_ICON_BOXES: readonly Box[] = [
  { x1: 281, x2: 299, y1: 0, y2: 13 },
  { x1: 301, x2: 319, y1: 0, y2: 13 },
  { x1: 301, x2: 319, y1: 15, y2: 28 },
  { x1: 281, x2: 299, y1: 15, y2: 28 },
]
const CHAMPION_ICON_WIDTH = 19

const boxX = (index: number) => index * STATUS_BOX_SPACING

/** Mouse input boxes from graphic #561, per champion. */
const box = (index: number, dx1: number, dx2: number, y1: number, y2: number): Box => ({
  x1: boxX(index) + dx1,
  x2: boxX(index) + dx2,
  y1,
  y2,
})
/** C016-C019 SET_LEADER: the name strip. */
const nameBox = (i: number) => box(i, 0, 42, 0, 6)
/** C012-C015 CLICK_IN_CHAMPION_STATUS_BOX (left button): name and hands. */
const clickBox = (i: number) => box(i, 0, 42, 0, 28)
/** C007-C010 TOGGLE_INVENTORY (right button): the whole status box. */
const toggleBox = (i: number) => box(i, 0, STATUS_BOX_WIDTH - 1, 0, STATUS_BOX_HEIGHT - 1)

/** M26_CHAMPION_ICON_INDEX: absolute cell or direction to view-relative 0-3. */
const viewRelative = (value: number, partyDirection: number) => (value + 4 - partyDirection) & 3

/**
 * Port of F287's bar height: value / maximum scaled to 25 pixels, rounded
 * up so any non-zero value shows. Mana above its maximum shows full.
 */
export function barHeight(current: number, maximum: number): number {
  if (current <= 0) return 0
  if (current > maximum) return BAR_MAX_HEIGHT
  const scaled = Math.floor((current * 1024 * BAR_MAX_HEIGHT) / maximum)
  return (scaled >> 10) + (scaled & 0x3ff ? 1 : 0)
}

/**
 * The champion status boxes along the top of the screen and the party
 * formation icons at the top right (F292_CHAMPION_DrawState, status box part).
 */
export class StatusPanel {
  private readonly party: Party
  private readonly portraits = bitmapToCanvas(graphic(Graphic.ChampionPortraits))
  private readonly icons = bitmapToCanvas(graphic(Graphic.ChampionIcons), { transparent: COLOR_DARKEST_GRAY })
  private readonly deadBox = bitmapToCanvas(croppedGraphic(Graphic.StatusBoxDeadChampion, 67, 29)) // 67x29 of an 80-wide graphic

  /**
   * `onHand`: a left click on a champion's ready or action hand
   * (C020-C027_COMMAND_CLICK_ON_SLOT_BOX, F302). Hidden while that
   * champion's inventory is open (the portrait replaces the hands).
   */
  constructor(input: PointerInput, party: Party, onHand: (championIndex: number, slot: Slot) => void = () => {}) {
    this.party = party
    // DM's primary interface inputs: these take priority over the movement
    // arrows and the inventory, so register the panel first.
    for (let i = 0; i < MAX_CHAMPIONS; i++) {
      for (const hand of HAND_SLOT_POSITIONS) {
        input.addRegion({
          box: box(i, hand.x - 1, hand.x + 16, hand.y - 1, hand.y + 16),
          buttons: MouseButton.Left,
          enabled: () => i < party.champions.length && i !== party.inventoryIndex && party.champions[i].currentHealth > 0,
          onPress: () => onHand(i, hand.slot),
        })
      }
      // Not in DM: a left click on the bar graphs opens the inventory too
      // (DM only uses the right button for that; this part of the box has
      // no left-button command).
      input.addRegion({
        box: box(i, 43, STATUS_BOX_WIDTH - 1, 0, STATUS_BOX_HEIGHT - 1),
        buttons: MouseButton.Left,
        enabled: () => i < party.champions.length,
        onPress: () => toggleInventory(party, i),
      })
      input.addRegion({
        box: clickBox(i),
        buttons: MouseButton.Left,
        onPress: (p) => clickInStatusBox(party, i, boxContains(nameBox(i), p.x, p.y)),
      })
      input.addRegion({
        box: toggleBox(i),
        buttons: MouseButton.Right,
        enabled: () => i < party.champions.length,
        onPress: () => toggleInventory(party, i),
      })
    }
  }

  draw(ctx: Ctx2D): void {
    this.party.champions.forEach((champion, i) => this.drawStatusBox(ctx, champion, i))
  }

  private drawStatusBox(ctx: Ctx2D, champion: Champion, index: number): void {
    const x = boxX(index)
    const party = this.party

    if (!champion.currentHealth) {
      ctx.drawImage(this.deadBox, x, 0)
      drawText(ctx, x + 1, 5, COLOR_LIGHTEST_GRAY, COLOR_DARK_GRAY, champion.name)
      return
    }

    fillBox(ctx, x, x + STATUS_BOX_WIDTH - 1, 0, STATUS_BOX_HEIGHT - 1, COLOR_DARKEST_GRAY)
    if (index === party.inventoryIndex) {
      // F354: the portrait replaces name and hands; 7-pixel left margin.
      const p = champion.portraitIndex
      ctx.drawImage(this.portraits, (p & 7) * 32, (p >> 3) * 29, 32, 29, x + 7, 0, 32, 29)
    } else {
      fillBox(ctx, x, x + 42, 0, 6, COLOR_DARK_GRAY)
      const nameColor = index === party.leaderIndex ? COLOR_GOLD : COLOR_LIGHTEST_GRAY
      drawText(ctx, x + 1, 5, nameColor, COLOR_DARK_GRAY, champion.name)
      for (const hand of HAND_SLOT_POSITIONS) drawSlot(ctx, champion, hand.slot, x + hand.x, hand.y)
    }

    this.drawBars(ctx, champion, index)
    this.drawChampionIcon(ctx, champion, index)
  }

  /** F287: three vertical bars in the champion's colour, filling upwards. */
  private drawBars(ctx: Ctx2D, champion: Champion, index: number): void {
    const heights = [
      barHeight(champion.currentHealth, champion.maximumHealth),
      barHeight(champion.currentStamina, champion.maximumStamina),
      barHeight(champion.currentMana, champion.maximumMana),
    ]
    const bottom = BAR_TOP + BAR_MAX_HEIGHT - 1
    heights.forEach((h, bar) => {
      const left = boxX(index) + BAR_X[bar]
      const right = left + BAR_WIDTH - 1
      if (h < BAR_MAX_HEIGHT) fillBox(ctx, left, right, BAR_TOP, bottom - h, COLOR_DARKEST_GRAY)
      if (h > 0) fillBox(ctx, left, right, bottom - h + 1, bottom, CHAMPION_COLORS[index])
    })
  }

  /** F292 MASK0x0400_ICON: the champion's colour square in the formation, with a facing arrow. */
  private drawChampionIcon(ctx: Ctx2D, champion: Champion, index: number): void {
    const target = CHAMPION_ICON_BOXES[viewRelative(champion.cell, this.party.direction)]
    fillBox(ctx, target.x1, target.x2, target.y1, target.y2, CHAMPION_COLORS[index])
    const facing = viewRelative(champion.direction, this.party.direction)
    const w = target.x2 - target.x1 + 1
    const h = target.y2 - target.y1 + 1
    ctx.drawImage(this.icons, facing * CHAMPION_ICON_WIDTH, 0, w, h, target.x1, target.y1, w, h)
  }
}
