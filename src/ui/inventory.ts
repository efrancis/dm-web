import { type Box } from '../core/geometry.ts'
import { Graphic, graphic } from '../data/graphics.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { type Item, iconIndex, itemName, itemWeight, objectInfo } from '../items/items.ts'
import { clickOnSlot } from '../items/leaderHand.ts'
import { type Champion, SLOT_COUNT, Skill, Statistic, getSkillLevel } from '../party/champion.ts'
import { getMaximumLoad } from '../party/championStats.ts'
import { toggleInventory } from '../party/partyActions.ts'
import { bitmapToCanvas, fillBox } from '../render/bitmap.ts'
import { drawText, padNumber } from '../render/text.ts'
import { drawInZone } from '../render/zone.ts'
import { MouseButton, type PointerInput } from './input.ts'
import { ZONES } from './layout.ts'
import { drawObjectIcon, drawSlot, slotBox } from './slots.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

const COLOR_BLACK = 0
const COLOR_LIGHT_BROWN = 5
const COLOR_LIGHT_GREEN = 7
const COLOR_RED = 8
const COLOR_GOLD = 9
const COLOR_YELLOW = 11
const COLOR_DARKEST_GRAY = 12
const COLOR_LIGHTEST_GRAY = 13
const COLOR_BLUE = 14

/**
 * G030 slot boxes 8-37: icon position of each inventory slot, indexed by
 * Slot, in viewport coordinates (from graphic #562).
 */
const SLOT_POSITIONS: readonly (readonly [number, number])[] = [
  [6, 53], [62, 53], [34, 26], [34, 46], [34, 66], [34, 86], [6, 90], [79, 73], [62, 90], [79, 90],
  [6, 33], [6, 73], [62, 73], [66, 33], [83, 16], [100, 16], [117, 16], [134, 16], [151, 16], [168, 16],
  [185, 16], [202, 16], [83, 33], [100, 33], [117, 33], [134, 33], [151, 33], [168, 33], [185, 33], [202, 33],
]

/** C202/C203_ICON_EYE_NOT_LOOKING / _LOOKING and C205_ICON_MOUTH_OPEN, drawn by F332 at these positions. */
const ICON_EYE_NOT_LOOKING = 202
const ICON_EYE_LOOKING = 203
const ICON_MOUTH = 205
const EYE_ICON_POSITION = [12, 13] as const
const MOUTH_ICON_POSITION = [56, 13] as const
/** G034_s_Graphic562_Box_ObjectDescriptionCircle. */
const DESCRIPTION_CIRCLE_POSITION = [105, 53] as const

/** G428_apc_SkillLevelNames, for levels 2-16 (glyphs ` to e are the rune symbols, used as numbering). */
const SKILL_LEVEL_NAMES = [
  'NEOPHYTE', 'NOVICE', 'APPRENTICE', 'JOURNEYMAN', 'CRAFTSMAN', 'ARTISAN', 'ADEPT', 'EXPERT',
  '` MASTER', 'a MASTER', 'b MASTER', 'c MASTER', 'd MASTER', 'e MASTER', 'ARCHMASTER',
] as const
/** G417_apc_BaseSkillNames. */
const BASE_SKILL_NAMES = ['FIGHTER', 'NINJA', 'PRIEST', 'WIZARD'] as const
/** F351's G431_apc_StatisticNames (Luck is never shown). */
const STATISTIC_NAMES = ['L', 'STRENGTH', 'DEXTERITY', 'WISDOM', 'VITALITY', 'ANTI-MAGIC', 'ANTI-FIRE'] as const

/** G049 eye and G048 mouth boxes (frames around the backdrop's eye and mouth). */
const EYE_BOX: Box = { x1: 11, x2: 28, y1: 12, y2: 29 }
const MOUTH_BOX: Box = { x1: 55, x2: 72, y1: 12, y2: 29 }
/** G032 panel, G035 food label and G036 water label boxes. */
const PANEL_BOX: Box = { x1: 80, x2: 223, y1: 52, y2: 124 }
const FOOD_LABEL_BOX: Box = { x1: 112, x2: 159, y1: 60, y2: 68 }
const WATER_LABEL_BOX: Box = { x1: 112, x2: 159, y1: 83, y2: 91 }

/**
 * C011_COMMAND_CLOSE_INVENTORY's left-button box: the X at the top right.
 * Graphic #561 gives it in screen coordinates for DM's viewport at y = 33,
 * so it is stored viewport-relative here.
 */
const CLOSE_BOX: Box = { x1: 210, x2: 218, y1: 3, y2: 11 }

/**
 * The inventory sheet drawn in the viewport (F355_INVENTORY_Toggle, the
 * inventory parts of F292_CHAMPION_DrawState, F347-F353). Click a slot to
 * swap it with the leader's hand (F302). Hold the eye down to see the
 * champion's skills and statistics, or to examine the object in hand.
 */
export class InventoryView {
  private readonly party: Party
  /** G331_B_PressingEye. */
  private pressingEye = false
  private readonly circle = bitmapToCanvas(graphic(Graphic.ObjectDescriptionCircle), { transparent: COLOR_DARKEST_GRAY })
  private readonly backdrop = bitmapToCanvas(graphic(Graphic.Inventory))
  private readonly panel = bitmapToCanvas(graphic(Graphic.PanelEmpty), { transparent: COLOR_RED })
  private readonly foodLabel = bitmapToCanvas(graphic(Graphic.FoodLabel), { transparent: COLOR_DARKEST_GRAY })
  private readonly waterLabel = bitmapToCanvas(graphic(Graphic.WaterLabel), { transparent: COLOR_DARKEST_GRAY })
  private readonly frameNormal = bitmapToCanvas(slotBox(Graphic.SlotBoxNormal), { transparent: COLOR_DARKEST_GRAY })
  private readonly frameWounded = bitmapToCanvas(slotBox(Graphic.SlotBoxWounded), { transparent: COLOR_DARKEST_GRAY })

  constructor(input: PointerInput, party: Party) {
    this.party = party
    const isOpen = () => party.inventoryIndex !== NO_CHAMPION
    const close = () => toggleInventory(party, party.inventoryIndex)
    const v = ZONES.viewport
    // G449, DM's secondary input list while the inventory is open.
    input.addRegion({
      box: { x1: v.x + CLOSE_BOX.x1, x2: v.x + CLOSE_BOX.x2, y1: v.y + CLOSE_BOX.y1, y2: v.y + CLOSE_BOX.y2 },
      buttons: MouseButton.Left,
      enabled: isOpen,
      onPress: close,
    })
    // C028-C065_COMMAND_CLICK_ON_SLOT_BOX for the 30 inventory slots.
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const [x, y] = SLOT_POSITIONS[slot]
      input.addRegion({
        box: { x1: v.x + x - 1, x2: v.x + x + 16, y1: v.y + y - 1, y2: v.y + y + 16 },
        buttons: MouseButton.Left,
        enabled: isOpen,
        onPress: () => clickOnSlot(party, party.inventoryIndex, slot),
      })
    }
    // C071_COMMAND_CLICK_ON_EYE (F352): looks while the button is held.
    input.addRegion({
      box: { x1: v.x + EYE_BOX.x1, x2: v.x + EYE_BOX.x2, y1: v.y + EYE_BOX.y1, y2: v.y + EYE_BOX.y2 },
      buttons: MouseButton.Left,
      enabled: isOpen,
      onPress: () => (this.pressingEye = true),
    })
    input.onRelease(() => (this.pressingEye = false))
    // The right button closes the inventory anywhere not claimed by a primary input.
    input.addRegion({ box: { x1: 0, x2: 319, y1: 0, y2: 199 }, buttons: MouseButton.Right, enabled: isOpen, onPress: close })
  }

  /** Whether the eye is showing the held object (its name then leaves the top of the screen, F352). */
  get examiningHeldObject(): boolean {
    return this.isOpen && this.pressingEye && this.party.leaderHandObject !== null
  }

  get isOpen(): boolean {
    return this.party.inventoryIndex !== NO_CHAMPION
  }

  draw(ctx: Ctx2D): void {
    if (!this.isOpen) return
    const index = this.party.inventoryIndex
    const champion = this.party.champions[index]
    drawInZone(ctx, ZONES.viewport, (c) => {
      c.drawImage(this.backdrop, 0, 0)
      this.drawNameAndTitle(c, champion, index === this.party.leaderIndex)
      drawText(c, 5, 116, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, 'HEALTH')
      drawText(c, 5, 124, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, 'STAMINA')
      drawText(c, 5, 132, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, 'MANA')
      drawValue(c, 116, champion.currentHealth, champion.maximumHealth)
      drawValue(c, 124, Math.floor(champion.currentStamina / 10), Math.floor(champion.maximumStamina / 10))
      drawValue(c, 132, champion.currentMana, champion.maximumMana)
      this.drawEyeAndMouth(c, champion)
      for (let slot = 0; slot < SLOT_COUNT; slot++) {
        const [x, y] = SLOT_POSITIONS[slot]
        drawSlot(c, champion, slot, x, y)
      }
      drawLoad(c, champion)
      // F347 / F352: what the panel shows.
      const held = this.party.leaderHandObject
      if (this.pressingEye && held) this.drawObjectPanel(c, held)
      else if (this.pressingEye) this.drawSkillsAndStatistics(c, champion)
      else this.drawFoodWaterPanel(c, champion)
    })
  }

  /** Port of F351_INVENTORY_DrawChampionSkillsAndStatistics. */
  private drawSkillsAndStatistics(ctx: Ctx2D, champion: Champion): void {
    ctx.drawImage(this.panel, PANEL_BOX.x1, PANEL_BOX.y1)
    let y = 58
    for (const skill of [Skill.Fighter, Skill.Ninja, Skill.Priest, Skill.Wizard]) {
      const level = Math.min(16, getSkillLevel(champion, skill, true))
      if (level === 1) continue
      drawText(ctx, 108, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, `${SKILL_LEVEL_NAMES[level - 2]} ${BASE_SKILL_NAMES[skill]}`)
      y += 7
    }
    y = 86
    for (let statistic = Statistic.Strength; statistic <= Statistic.AntiFire; statistic++) {
      const { current, maximum } = champion.statistics[statistic]
      const color = current < maximum ? COLOR_RED : current > maximum ? COLOR_LIGHT_GREEN : COLOR_LIGHTEST_GRAY
      drawText(ctx, 108, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, STATISTIC_NAMES[statistic])
      drawText(ctx, 174, y, color, COLOR_DARKEST_GRAY, padNumber(current, 3))
      drawText(ctx, 192, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, `/${padNumber(maximum, 3)}`)
      y += 7
    }
  }

  /**
   * Port of F342_INVENTORY_DrawPanel_Object for weapons, armour and junk:
   * the icon in its circle, the name, then notes (consumable) and the
   * weight, wrapped to 18 characters (F335). Cursed, poisoned and broken
   * objects don't exist yet.
   */
  private drawObjectPanel(ctx: Ctx2D, item: Item): void {
    ctx.drawImage(this.panel, PANEL_BOX.x1, PANEL_BOX.y1)
    ctx.drawImage(this.circle, DESCRIPTION_CIRCLE_POSITION[0], DESCRIPTION_CIRCLE_POSITION[1])
    drawText(ctx, 134, 68, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, itemName(item))
    drawObjectIcon(ctx, iconIndex(item), 111, 59)
    const lines: string[] = []
    // MASK0x0001_DESCRIPTION_CONSUMABLE: food and potions have bit 0 of their allowed slots set.
    if (item.thingType === 10 && objectInfo(item).allowedSlots & 0x0001) lines.push('(CONSUMABLE)')
    const weight = itemWeight(item)
    lines.push(`WEIGHS ${Math.floor(weight / 10)}.${weight % 10} KG.`)
    let y = 87
    for (const line of lines.flatMap(wrap18)) {
      drawText(ctx, 108, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, line)
      y += 7
    }
  }

  /** F292 MASK0x0080_NAME_TITLE: name, then the title one space later unless it starts with punctuation. */
  private drawNameAndTitle(ctx: Ctx2D, champion: Champion, isLeader: boolean): void {
    const color = isLeader ? COLOR_GOLD : COLOR_LIGHTEST_GRAY
    drawText(ctx, 3, 7, color, COLOR_DARKEST_GRAY, champion.name)
    let titleX = 6 * champion.name.length + 3
    if (!',;-'.includes(champion.title[0])) titleX += 6
    drawText(ctx, titleX, 7, color, COLOR_DARKEST_GRAY, champion.title)
  }

  /**
   * F292 MASK0x0100_STATISTICS: the mouth frame is red when hungry, thirsty
   * or poisoned; the eye frame is red when any statistic is below its
   * maximum.
   */
  private drawEyeAndMouth(ctx: Ctx2D, champion: Champion): void {
    const hungry = champion.food < 0 || champion.water < 0
    ctx.drawImage(hungry ? this.frameWounded : this.frameNormal, MOUTH_BOX.x1, MOUTH_BOX.y1)
    const weakened = champion.statistics
      .slice(Statistic.Strength, Statistic.AntiFire + 1)
      .some((s) => s.current < s.maximum)
    ctx.drawImage(weakened ? this.frameWounded : this.frameNormal, EYE_BOX.x1, EYE_BOX.y1)
    drawObjectIcon(ctx, this.pressingEye ? ICON_EYE_LOOKING : ICON_EYE_NOT_LOOKING, EYE_ICON_POSITION[0], EYE_ICON_POSITION[1])
    drawObjectIcon(ctx, ICON_MOUTH, MOUTH_ICON_POSITION[0], MOUTH_ICON_POSITION[1])
  }

  /** F345_INVENTORY_DrawPanel_FoodWaterPoisoned (poison not modelled yet). */
  private drawFoodWaterPanel(ctx: Ctx2D, champion: Champion): void {
    ctx.drawImage(this.panel, PANEL_BOX.x1, PANEL_BOX.y1)
    ctx.drawImage(this.foodLabel, FOOD_LABEL_BOX.x1, FOOD_LABEL_BOX.y1)
    ctx.drawImage(this.waterLabel, WATER_LABEL_BOX.x1, WATER_LABEL_BOX.y1)
    drawFoodOrWaterBar(ctx, champion.food, 69, COLOR_LIGHT_BROWN)
    drawFoodOrWaterBar(ctx, champion.water, 92, COLOR_BLUE)
  }
}

/**
 * F292 MASK0x0200_LOAD: "LOAD 12.3/ 45 KG" at the bottom of the sheet,
 * yellow above 5/8 of the maximum load, red when overloaded.
 */
function drawLoad(ctx: Ctx2D, champion: Champion): void {
  const maximum = getMaximumLoad(champion)
  const color = champion.load > maximum ? COLOR_RED : champion.load << 3 > maximum * 5 ? COLOR_YELLOW : COLOR_LIGHTEST_GRAY
  drawText(ctx, 104, 132, color, COLOR_DARKEST_GRAY, 'LOAD ')
  const kilos = Math.floor(champion.load / 10)
  const text = `${padNumber(kilos, 3)}.${champion.load - kilos * 10}/${padNumber(Math.floor((maximum + 5) / 10), 3)} KG`
  drawText(ctx, 148, 132, color, COLOR_DARKEST_GRAY, text)
}

/** F335: split a description at spaces into lines of at most 18 characters. */
function wrap18(text: string): string[] {
  const lines: string[] = []
  while (text.length > 18) {
    const cut = text.lastIndexOf(' ', 17)
    lines.push(text.slice(0, cut))
    text = text.slice(cut + 1)
  }
  return [...lines, text]
}

/** F289: "current/maximum", each right-aligned in 3 characters. */
function drawValue(ctx: Ctx2D, y: number, current: number, maximum: number): void {
  drawText(ctx, 55, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, padNumber(current, 3))
  drawText(ctx, 73, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, '/')
  drawText(ctx, 79, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, padNumber(maximum, 3))
}

/**
 * F344: horizontal bar 7 pixels tall with a black drop shadow offset by
 * (2, 2). Width is (amount + 1024) / 32; yellow below 0, red below -512.
 */
function drawFoodOrWaterBar(ctx: Ctx2D, amount: number, y: number, color: number): void {
  const barColor = amount < -512 ? COLOR_RED : amount < 0 ? COLOR_YELLOW : color
  let width = amount + 1024
  if (width === 3072) width = 3071
  width >>= 5
  fillBox(ctx, 115, 115 + width, y + 2, y + 8, COLOR_BLACK)
  fillBox(ctx, 113, 113 + width, y, y + 6, barColor)
}
