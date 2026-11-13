import type { A36MData } from '../data/a36m.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { TEXTS } from '../data/tables.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { ICON_COMPASS_NORTH, ICON_COMPASS_WEST, ICON_TORCH_LIT, ICON_TORCH_UNLIT, ICON_WATER, ICON_WATERSKIN, type Item, ThingType, iconIndex, itemWeight, objectInfo, panelObjectName } from '../items/items.ts'
import { clickOnSlot } from '../items/leaderHand.ts'
import { type Champion, SLOT_COUNT, Skill, Slot, Statistic, getSkillLevel } from '../party/champion.ts'
import { CHEST_SLOT_COUNT, FIRST_CHEST_SLOT, closeChest, getChestSlot, getOpenChest, openAndFillChest } from '../items/chest.ts'
import { getMaximumLoad } from '../party/championStats.ts'
import { toggleInventory } from '../party/partyActions.ts'
import { ChampionRename, PanelCommand, RENAME_CHARACTERS, RenameKey, type ReviveContext, clickInResurrectReincarnatePanel } from '../party/revive.ts'
import { type Area, type Surface, areaToBox } from '../render/surface.ts'
import { MouseButton, type PointerInput } from './input.ts'
import { rest } from '../party/rest.ts'
import { putToMouth } from '../party/eating.ts'
import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import { INVENTORY_FIRST_SLOT_BOX, drawIconInZone, drawSlot, slotBoxBorder, slotBoxZone, Graphic as SlotGraphic } from './slots.ts'

/** Zones, relative to the viewport (PANEL.C, CHAMDRAW.C). */
const Zone = {
  /** C007_ZONE_VIEWPORT, on the screen. */
  Viewport: 7,
  /** C101: the panel at the bottom right; C103 / C104: the food and water bars; C500-C506: what the panels show. */
  Panel: 101,
  FoodBar: 103,
  WaterBar: 104,
  Food: 500,
  Water: 501,
  Poisoned: 502,
  ArrowOrEye: 503,
  ObjectDescriptionCircle: 504,
  ObjectDescriptionIcon: 505,
  ObjectName: 506,
  /** C545 / C546: the mouth and the eye. */
  Mouth: 545,
  Eye: 546,
  /** C547-C549: the HEALTH, STAMINA and MANA labels; C550-C552 their values. */
  HealthLabel: 547,
  HealthValue: 550,
  /** C553-C555. */
  NameAndTitle: 553,
  LoadLabel: 554,
  LoadValue: 555,
  /** C556: the object description lines; C557 / C559: the skill and statistic lines. */
  ObjectDescription: 556,
  SkillValue: 557,
  StatisticValue: 559,
  /** C560_ZONE_SCROLL_TEXT: the middle of the open scroll's first line. */
  ScrollText: 560,
  /** C562 / C564 / C566: the save, rest and close icons at the top right. */
  SaveGameIcon: 562,
  RestIcon: 564,
  CloseInventoryIcon: 566,
  /** M664-M666: the Resurrect, Reincarnate and Cancel buttons of the candidate's panel. */
  Resurrect: 570,
  Reincarnate: 571,
  Cancel: 573,
  /** M702 / M703: the name and title fields of the rename panel; M667-M669 its Backspace, OK and Title keys; M670-M700 its characters. */
  RenameName: 574,
  RenameTitle: 575,
  RenameBackspace: 577,
  RenameOk: 579,
  RenameTitleKey: 581,
  RenameFirstCharacter: 583,
} as const

/** C017_GRAPHIC_INVENTORY, C018-C020, C023 / C025 panel parts, C029-C032. */
const Graphic = {
  Inventory: 17,
  ArrowForChestContent: 18,
  EyeForObjectDescription: 19,
  PanelEmpty: 20,
  PanelRenameChampion: 27,
  PanelOpenScroll: 23,
  PanelOpenChest: 25,
  ObjectDescriptionCircle: 29,
  FoodLabel: 30,
  WaterLabel: 31,
  PoisonedLabel: 32,
  PanelResurrectReincarnate: 40,
} as const
/** Text indices (DEFS.H C<nn>_). */
/** G2013_ai_DirectionNames: the text of each direction (NORTH, EAST, SOUTH, WEST). */
const DIRECTION_TEXTS = [22, 24, 23, 25] as const

const Text = { PartyFacing: 21, Consumable: 26, Poisoned: 27, Broken: 28, Cursed: 29, And: 30, BurntOut: 31, WaterskinEmpty: 32, LoadLabel: 36, Weighs: 37, DecimalSeparator: 38, KilogramWithPeriod: 39, Kilogram: 40, FirstStatisticName: 41, Health: 48 } as const
/** G2014_ai_SkillLevelNames (levels 2-16) and G2015_ai_BaseSkillNames: text indices. */
const SKILL_LEVEL_NAMES = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]
const BASE_SKILL_NAMES = [0, 1, 3, 2]
/** C163_ICON_POTION_WATER_FLASK; '_', the character before the power runes in the font. */
const ICON_WATER_FLASK = 163
const FIRST_POWER_SYMBOL_CHARACTER = 95
/** C205_ICON_MOUTH_OPEN (the next icon is the closed mouth). */
const ICON_MOUTH_OPEN = 205
/** F0349: 4 frames of the chewing mouth, F0022_MAIN_Delay(8) each. */
const CHEW_FRAMES = 4
const CHEW_FRAME_MS = 8 * 20
/** C202 / C203_ICON_EYE_NOT_LOOKING / _LOOKING. */
const ICON_EYE_NOT_LOOKING = 202
const ICON_EYE_LOOKING = 203
/** F0342 starts the attribute lines at this row (G0422_i_ObjectDescriptionTextY = 87). */
const OBJECT_ATTRIBUTES_Y = 87
/** G2088_C7_TextLineHeight, G2087_C6_TextCharacterWidth, G2097_FoodOrWaterBarShadowOffset. */
const LINE_HEIGHT = 7
const CHARACTER_WIDTH = 6
const BAR_SHADOW_OFFSET = 2

const COLOR_BLACK = 0
const COLOR_CYAN = 4
const COLOR_DARK_GREEN = 6
const COLOR_LIGHT_BROWN = 5
const COLOR_LIGHT_GREEN = 7
const COLOR_RED = 8
const COLOR_GOLD = 9
const COLOR_YELLOW = 11
const COLOR_DARKEST_GRAY = 12
const COLOR_LIGHTEST_GRAY = 13
const COLOR_BLUE = 14
const COLOR_WHITE = 15
/** C38_SLOT_BOX_CHEST_FIRST_SLOT. */
const CHEST_FIRST_SLOT_BOX = 38
/** G2088_C7_TextLineHeight. */
const SCROLL_LINE_HEIGHT = 7

/** F0288_CHAMPION_GetStringFromInteger with padding. */
const pad3 = (value: number) => String(value).padStart(3, ' ')

/**
 * The inventory sheet drawn in the viewport (F0355_INVENTORY_Toggle_CPSE, the
 * inventory parts of F0292_CHAMPION_DrawState, F0342-F0353). Click a slot
 * to swap it with the leader's hand (F0302). Hold the eye down to see the
 * champion's skills and statistics, or to examine the object in hand.
 */
export class InventoryView {
  private readonly party: Party
  private readonly engine: TickEngine
  private readonly viewport: Surface
  private readonly data: A36MData
  /** G0331_B_PressingEye. */
  private pressingEye = false
  /** G0333_B_PressingMouth: the food and water show in place of the panel while the mouth is pressed. */
  private pressingMouth = false
  /** When the mouth started chewing (F0349 animates it after eating), or null. */
  private chewingSince: number | null = null
  /** F0281 under way: the reincarnated champion's new name being typed. */
  private rename: ChampionRename | null = null

  /** `viewport`: the viewport bitmap the sheet is drawn in. */
  constructor(input: PointerInput, screen: Surface, viewport: Surface, data: A36MData, party: Party, revive: ReviveContext) {
    this.party = party
    this.engine = revive.engine
    this.viewport = viewport
    this.data = data
    const isOpen = () => party.inventoryIndex !== NO_CHAMPION
    // A candidate's inventory can't be closed (C011 is ignored); the panel decides.
    const canClose = () => isOpen() && party.candidateIndex === NO_CHAMPION && !this.isRenaming
    const close = () => toggleInventory(party, party.inventoryIndex)
    // G0449, the secondary input list while the inventory is open: its zones are viewport-relative.
    const origin = screen.zone(Zone.Viewport)!
    const box = (zone: number) => {
      const z = viewport.zone(zone)!
      return areaToBox({ ...z, x: z.x + origin.x, y: z.y + origin.y })
    }
    // G0457_as_Graphic561_MouseInput_PanelResurrectReincarnateCancel (F0378 with a candidate).
    const candidatePanel = () => isOpen() && party.candidateIndex !== NO_CHAMPION
    const panelButtons = [
      [Zone.Resurrect, PanelCommand.Resurrect],
      [Zone.Reincarnate, PanelCommand.Reincarnate],
      [Zone.Cancel, PanelCommand.Cancel],
    ] as const
    for (const [zone, command] of panelButtons) {
      input.addRegion({ box: box(zone), buttons: MouseButton.Left, enabled: candidatePanel, onPress: () => (this.rename = clickInResurrectReincarnatePanel(revive, command)) })
    }
    // G2045_as_MouseInput_PanelChampionRename: the only input while renaming; the right button types a space.
    const renaming = () => this.isRenaming
    input.addExclusiveMode(renaming)
    const renameKeys: [number, number][] = [
      [Zone.RenameBackspace, RenameKey.Backspace],
      [Zone.RenameOk, RenameKey.Ok],
      [Zone.RenameTitleKey, RenameKey.Title],
      ...[...RENAME_CHARACTERS].map((_, i): [number, number] => [Zone.RenameFirstCharacter + i, RenameKey.FirstCharacter + i]),
    ]
    for (const [zone, command] of renameKeys) input.addRegion({ box: box(zone), buttons: MouseButton.Left, enabled: renaming, onPress: () => this.pressRenameKey(command) }, true)
    input.addRegion({ box: areaToBox(screen.zone(2)!), buttons: MouseButton.Right, enabled: renaming, onPress: () => this.pressRenameKey(RenameKey.FirstCharacter + RENAME_CHARACTERS.indexOf(' ')) }, true)
    input.addRegion({ box: areaToBox(screen.zone(2)!), buttons: MouseButton.Right, enabled: canClose, onPress: close })
    input.addRegion({ box: box(Zone.CloseInventoryIcon), buttons: MouseButton.Left, enabled: canClose, onPress: close })
    // C140_COMMAND_SAVE_GAME.
    input.addRegion({ box: box(Zone.SaveGameIcon), buttons: MouseButton.Left, enabled: canClose, onPress: () => this.saveGame() })
    // C145_COMMAND_REST: not with a candidate (CHANGE2_15_FIX), whose panel hides the icon.
    input.addRegion({ box: box(Zone.RestIcon), buttons: MouseButton.Left, enabled: canClose, onPress: () => rest(party) })
    // C028-C057_COMMAND_CLICK_ON_SLOT_BOX for the 30 inventory slots.
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      input.addRegion({
        box: box(slotBoxZone(INVENTORY_FIRST_SLOT_BOX + slot)),
        buttons: MouseButton.Left,
        enabled: isOpen,
        onPress: () => clickOnSlot(party, party.inventoryIndex, slot),
      })
    }
    // C058-C065_COMMAND_CLICK_ON_SLOT_BOX for the open chest's 8 slots.
    for (let i = 0; i < CHEST_SLOT_COUNT; i++) {
      input.addRegion({
        box: box(slotBoxZone(CHEST_FIRST_SLOT_BOX + i)),
        buttons: MouseButton.Left,
        enabled: () => isOpen() && getOpenChest() !== null,
        onPress: () => clickOnSlot(party, party.inventoryIndex, FIRST_CHEST_SLOT + i),
      })
    }
    // C071_COMMAND_CLICK_ON_EYE (F0352): looks while the button is held.
    input.addRegion({ box: box(Zone.Eye), buttons: MouseButton.Left, enabled: isOpen, onPress: () => (this.pressingEye = true) })
    // F0353_INVENTORY_DrawStopPressingEye: having seen their skills, the champion's new levels are no longer highlighted.
    // C070_COMMAND_CLICK_ON_MOUTH (F0349).
    input.addRegion({ box: box(Zone.Mouth), buttons: MouseButton.Left, enabled: isOpen, onPress: () => this.clickOnMouth() })
    input.onRelease(() => {
      if (this.pressingEye && this.isOpen && !party.leaderHandObject) party.champions[party.inventoryIndex].skillRecentlyUpgraded.fill(false)
      this.pressingEye = false
      // F0350_INVENTORY_DrawStopPressingMouth.
      this.pressingMouth = false
    })
  }

  /** The disk icon: opens the save menu (set by the game). */
  saveGame: () => void = () => {}

  /** The eaten objects' records become unused (ObjectPool.releaseThing), set by the game. */
  releaseThing: (thingType: ThingType) => void = () => {}

  /**
   * Port of F0349_INVENTORY_ProcessCommand70_ClickOnMouth. With an empty
   * hand the mouth shows the food and water while pressed, when the panel
   * holds something else (a candidate's Resurrect / Reincarnate panel).
   * With food in hand the champion eats it (the mouth chews), with water
   * they drink; both swallow.
   */
  private clickOnMouth(): void {
    const { party } = this
    if (!party.leaderHandObject) {
      if (party.candidateIndex !== NO_CHAMPION && !this.isRenaming) this.pressingMouth = true
      return
    }
    const result = putToMouth(this.engine, party, party.inventoryIndex, this.releaseThing)
    if (result === 'nothing') return
    if (result === 'ate') this.chewingSince = performance.now()
    requestPlaySound(Sound.Swallow, party.mapIndex, party.x, party.y, SoundMode.PlayImmediately)
  }

  /** Whether a reincarnated champion's name is being typed (F0281): the game stands still. */
  get isRenaming(): boolean {
    return this.rename !== null && !this.rename.done
  }

  /** A key of the rename panel, clicked or typed (G2046_as_PrimaryKeyboardInput_PanelChampionRename). */
  pressRenameKey(command: number): void {
    this.rename?.press(command)
    if (this.rename?.done) this.rename = null
  }

  /** Whether the eye is showing the held object (its name then leaves the top of the screen, F0352). */
  get examiningHeldObject(): boolean {
    return this.isOpen && this.pressingEye && this.party.leaderHandObject !== null
  }

  get isOpen(): boolean {
    return this.party.inventoryIndex !== NO_CHAMPION
  }

  draw(): void {
    if (!this.isOpen) return
    const { viewport: v, data } = this
    const index = this.party.inventoryIndex
    const champion = this.party.champions[index]
    v.blit(data.bitmap(Graphic.Inventory), { x: 0, y: 0, width: v.width, height: v.height })
    // F0355: a candidate (or a champion being renamed) can't save, rest or close.
    if (this.party.candidateIndex !== NO_CHAMPION || this.isRenaming) {
      for (const zone of [Zone.SaveGameIcon, Zone.RestIcon, Zone.CloseInventoryIcon]) v.fillZone(zone, COLOR_DARKEST_GRAY)
    }
    for (let i = 0; i < 3; i++) v.printZone(Zone.HealthLabel + i, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, TEXTS[Text.Health + i])
    for (let slot = 0; slot < SLOT_COUNT; slot++) drawSlot(v, data, champion, slot, INVENTORY_FIRST_SLOT_BOX + slot)
    // F0292 MASK0x0080_NAME_TITLE: the title follows a space unless it starts with punctuation.
    const separator = ',;-'.includes(champion.title[0]) ? '' : ' '
    if (!this.isRenaming) v.printZone(Zone.NameAndTitle, index === this.party.leaderIndex ? COLOR_GOLD : COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, champion.name + separator + champion.title)
    // F0290: health, stamina, mana.
    const values = [
      [champion.currentHealth, champion.maximumHealth],
      [Math.trunc(champion.currentStamina / 10), Math.trunc(champion.maximumStamina / 10)],
      [champion.currentMana, champion.maximumMana],
    ]
    values.forEach(([current, maximum], i) => v.printZone(Zone.HealthValue + i, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, `${pad3(current)}/${pad3(maximum)}`))
    this.drawMouthAndEye(champion)
    this.drawLoad(champion)
    // F0347 / F0352: what the panel shows.
    const held = this.party.leaderHandObject
    if (this.rename && this.isRenaming) this.drawRenamePanel(this.rename)
    // F0352 draws over any panel, the candidate's too; F0353 brings the panel back on release.
    else if (this.pressingEye && held) this.drawObjectPanel(held)
    else if (this.pressingEye) {
      closeChest()
      this.drawSkillsAndStatistics(champion)
    }
    // F0346_INVENTORY_DrawPanel_ResurrectReincarnate.
    // F0349 / F0350: the pressed mouth shows the food and water in place of the candidate's panel.
    else if (this.pressingMouth) this.drawFoodWaterPanel(champion)
    else if (this.party.candidateIndex !== NO_CHAMPION) {
      closeChest()
      v.blitZone(data.bitmap(Graphic.PanelResurrectReincarnate), Zone.Panel, COLOR_DARK_GREEN)
    } else {
      // F0347_INVENTORY_DrawPanel: a chest or scroll in the action hand, else the food and water.
      const actionHand = champion.slots[Slot.ActionHand]
      if (actionHand?.thingType === ThingType.Container || actionHand?.thingType === ThingType.Scroll) this.drawObjectPanel(actionHand)
      else this.drawFoodWaterPanel(champion)
    }
  }

  /**
   * Port of F0341_INVENTORY_DrawPanel_Scroll: the open scroll, its lines
   * centred on it, black on white, vertically around its middle. Letters
   * are the scroll font's (F0340: 'A'-'Z' less 64, '{' and up less 96).
   */
  private drawScrollPanel(text: string): void {
    const v = this.viewport
    v.blitZone(this.data.bitmap(Graphic.PanelOpenScroll), Zone.Panel, COLOR_RED)
    const origin = v.layout.resolve(Zone.ScrollText, 0, 0, 1, 1)
    if (!origin) return
    // F0341's line count: a final line feed doesn't make a line, two make an empty one.
    let lines = text.split('\n')
    if (lines.length > 1 && lines[lines.length - 1] === '') lines = lines.slice(0, -1)
    let y = origin.y - (((SCROLL_LINE_HEIGHT * lines.length - 1 - 1) >> 1) - 6)
    for (const line of lines) {
      const scrollLine = [...line].map((c) => (c >= 'A' && c <= 'Z' ? String.fromCharCode(c.charCodeAt(0) - 64) : c >= '{' ? String.fromCharCode(c.charCodeAt(0) - 96) : c)).join('')
      // F0645: 6 pixels per character less the last spacing column.
      if (scrollLine) v.print(origin.x - ((scrollLine.length * CHARACTER_WIDTH - 1) >> 1), y, COLOR_BLACK, COLOR_WHITE, scrollLine)
      y += SCROLL_LINE_HEIGHT
    }
  }

  /**
   * Port of F0333_INVENTORY_OpenAndDrawChest's drawing: the open chest
   * panel with the icons of the objects in its 8 slots.
   */
  private drawChestPanel(chest: Item): void {
    const { viewport: v, data } = this
    openAndFillChest(chest)
    v.blitZone(data.bitmap(Graphic.PanelOpenChest), Zone.Panel, COLOR_RED)
    for (let i = 0; i < CHEST_SLOT_COUNT; i++) {
      const item = getChestSlot(FIRST_CHEST_SLOT + i)
      if (item) drawIconInZone(v, data, slotBoxZone(CHEST_FIRST_SLOT_BOX + i), iconIndex(item))
    }
  }

  /**
   * F0281's panel: the name and title line cleared, the keyboard in the
   * panel, underscores where characters can go, the typed text, and a gold
   * underscore where the next character will go (none once the title is
   * full).
   */
  private drawRenamePanel(rename: ChampionRename): void {
    const v = this.viewport
    v.fill(v.layout.resolve(Zone.NameAndTitle, 0, 0, CHARACTER_WIDTH * 27 - 1, 6), COLOR_DARKEST_GRAY)
    v.blitZone(this.data.bitmap(Graphic.PanelRenameChampion), Zone.Panel, COLOR_CYAN)
    v.printZone(Zone.RenameName, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, '_______')
    v.printZone(Zone.RenameTitle, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, '___________________')
    // F0636_GetZoneTopLeftCoordinatesWith1PixelMargin: where F0281 prints each character.
    const origin = (zone: number) => v.layout.resolve(zone, 0, 0, 1, 1)
    const name = origin(Zone.RenameName)
    const title = origin(Zone.RenameTitle)
    if (!name || !title) return
    v.print(name.x, name.y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, rename.champion.name)
    v.print(title.x, title.y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, rename.champion.title)
    if (rename.titleIsFull) return
    const at = rename.editingTitle ? title : name
    v.print(at.x + rename.index * CHARACTER_WIDTH, at.y, COLOR_GOLD, COLOR_DARKEST_GRAY, '_')
  }

  /**
   * F0292 MASK0x0100_STATISTICS: the mouth's frame is red when hungry,
   * thirsty or poisoned, the eye's when a statistic is below its maximum. The eye
   * looks while pressed (F0352 / F0353).
   */
  private drawMouthAndEye(champion: Champion): void {
    const { viewport: v, data } = this
    const frame = (red: boolean, zone: number) => {
      const border = slotBoxBorder(v, zone)
      if (border) v.blit(data.bitmap(red ? SlotGraphic.SlotBoxWounded : SlotGraphic.SlotBoxNormal), border, 0, 0, COLOR_DARKEST_GRAY)
    }
    frame(champion.food < 0 || champion.water < 0 || champion.poisonEventCount > 0, Zone.Mouth)
    frame(champion.statistics.slice(Statistic.Strength, Statistic.AntiFire + 1).some((s) => s.current < s.maximum), Zone.Eye)
    drawIconInZone(v, data, Zone.Eye, this.pressingEye ? ICON_EYE_LOOKING : ICON_EYE_NOT_LOOKING)
    // F0349: the mouth chews, open and closed in turn for 4 times 8 vertical blanks.
    if (this.chewingSince !== null) {
      const frame = Math.floor((performance.now() - this.chewingSince) / CHEW_FRAME_MS)
      if (frame >= CHEW_FRAMES) this.chewingSince = null
      else drawIconInZone(v, data, Zone.Mouth, ICON_MOUTH_OPEN + (frame & 1 ? 0 : 1))
    }
  }

  /** F0292 MASK0x0200_LOAD: "LOAD 12.3/ 45 KG", yellow above 5/8 of the maximum load, red when overloaded. */
  private drawLoad(champion: Champion): void {
    const maximum = getMaximumLoad(champion)
    const color = champion.load > maximum ? COLOR_RED : champion.load << 3 > maximum * 5 ? COLOR_YELLOW : COLOR_LIGHTEST_GRAY
    this.viewport.printZone(Zone.LoadLabel, color, COLOR_DARKEST_GRAY, TEXTS[Text.LoadLabel])
    const kilos = Math.trunc(champion.load / 10)
    const text = pad3(kilos) + TEXTS[Text.DecimalSeparator] + (champion.load - kilos * 10) + '/' + pad3(Math.trunc((maximum + 5) / 10)) + TEXTS[Text.Kilogram]
    this.viewport.printZone(Zone.LoadValue, color, COLOR_DARKEST_GRAY, text)
  }

  /** F0345_INVENTORY_DrawPanel_FoodWaterPoisoned. */
  private drawFoodWaterPanel(champion: Champion): void {
    const { viewport: v, data } = this
    closeChest()
    v.blitZone(data.bitmap(Graphic.PanelEmpty), Zone.Panel, COLOR_RED)
    v.blitZone(data.bitmap(Graphic.FoodLabel), Zone.Food, COLOR_DARKEST_GRAY)
    v.blitZone(data.bitmap(Graphic.WaterLabel), Zone.Water, COLOR_DARKEST_GRAY)
    if (champion.poisonEventCount) v.blitZone(data.bitmap(Graphic.PoisonedLabel), Zone.Poisoned, COLOR_DARKEST_GRAY)
    this.drawFoodOrWaterBar(champion.food, Zone.FoodBar, COLOR_LIGHT_BROWN)
    this.drawFoodOrWaterBar(champion.water, Zone.WaterBar, COLOR_BLUE)
  }

  /**
   * F0344: a bar as wide as (amount + 1024) / 3072 of its zone, over a black
   * shadow 2 pixels down and right; yellow below 0, red below -512.
   */
  private drawFoodOrWaterBar(amount: number, zone: number, color: number): void {
    const barColor = amount < -512 ? COLOR_RED : amount < 0 ? COLOR_YELLOW : color
    const area = this.viewport.layout.zone(zone, Math.trunc(((amount + 1024) * 10000) / 3072))
    if (!area) return
    this.viewport.fill({ ...area, x: area.x + BAR_SHADOW_OFFSET, y: area.y + BAR_SHADOW_OFFSET }, COLOR_BLACK)
    this.viewport.fill(area, barColor)
  }

  /** Port of F0351_INVENTORY_DrawChampionSkillsAndStatistics. */
  private drawSkillsAndStatistics(champion: Champion): void {
    const v = this.viewport
    v.blitZone(this.data.bitmap(Graphic.PanelEmpty), Zone.Panel, COLOR_RED)
    let { x, y } = topLeft(v, Zone.SkillValue)
    for (const skill of [Skill.Fighter, Skill.Ninja, Skill.Priest, Skill.Wizard]) {
      const level = Math.min(16, getSkillLevel(champion, skill, true))
      if (level === 1) continue
      v.print(x, y, champion.skillRecentlyUpgraded[skill] ? COLOR_LIGHT_GREEN : COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, `${TEXTS[SKILL_LEVEL_NAMES[level - 2]]} ${TEXTS[BASE_SKILL_NAMES[skill]]}`)
      y += LINE_HEIGHT
    }
    const values = topLeft(v, Zone.StatisticValue)
    y = values.y
    for (let statistic = Statistic.Strength; statistic <= Statistic.AntiFire; statistic++) {
      const { current, maximum } = champion.statistics[statistic]
      const color = current < maximum ? COLOR_RED : current > maximum ? COLOR_LIGHT_GREEN : COLOR_LIGHTEST_GRAY
      v.print(x, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, TEXTS[Text.FirstStatisticName + statistic])
      v.print(values.x, y, color, COLOR_DARKEST_GRAY, pad3(current))
      v.print(values.x + CHARACTER_WIDTH * 3, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, `/${pad3(maximum)}`)
      y += LINE_HEIGHT
    }
  }

  /**
   * Port of F0342_INVENTORY_DrawPanel_Object for weapons, armour, potions and junk:
   * the icon in its circle, the name, then whether it is consumable and
   * what it weighs, in lines of up to 18 characters (F0335), and the eye
   * (F0339).
   */
  private drawObjectPanel(item: Item): void {
    const { viewport: v, data } = this
    // F0342: a scroll shows its text, a chest its contents (an object held to the eye: it opens there).
    if (item.thingType === ThingType.Scroll) {
      closeChest()
      this.drawScrollPanel(item.text ?? '')
      return
    }
    if (item.thingType === ThingType.Container) {
      this.drawChestPanel(item)
      return
    }
    closeChest()
    v.blitZone(data.bitmap(Graphic.PanelEmpty), Zone.Panel, COLOR_RED)
    v.blitZone(data.bitmap(Graphic.ObjectDescriptionCircle), Zone.ObjectDescriptionCircle, COLOR_DARKEST_GRAY)
    let name = panelObjectName(item, this.party.champions.map((c) => c.name))
    // A priest sees a potion's power rune ('_' precedes the runes in the font); BUG0_49: an empty flask's too.
    const viewer = this.party.champions[this.party.inventoryIndex]
    if (item.thingType === ThingType.Potion && iconIndex(item) !== ICON_WATER_FLASK && viewer && getSkillLevel(viewer, Skill.Priest) > 1) {
      name = `${String.fromCharCode(FIRST_POWER_SYMBOL_CHARACTER + Math.trunc((item.power ?? 0) / 40))} ${name}`
    }
    v.printZone(Zone.ObjectName, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, name)
    const icon = iconIndex(item)
    drawIconInZone(v, data, Zone.ObjectDescriptionIcon, icon)
    const { x } = topLeft(v, Zone.ObjectDescription)
    let y = OBJECT_ATTRIBUTES_Y
    const describe = (text: string) => {
      for (const line of wrap18(text)) {
        v.print(x, y, COLOR_LIGHTEST_GRAY, COLOR_DARKEST_GRAY, line)
        y += LINE_HEIGHT
      }
    }
    // MASK0x0001_DESCRIPTION_CONSUMABLE .. MASK0x0008_DESCRIPTION_CURSED, as F0336 lists them.
    const attributes: boolean[] = []
    if (item.thingType === ThingType.Weapon) {
      attributes.push(false, !!item.poisoned, !!item.broken, !!item.cursed)
      if (icon >= ICON_TORCH_UNLIT && icon <= ICON_TORCH_LIT && !item.chargeCount) describe(TEXTS[Text.BurntOut])
    } else if (item.thingType === ThingType.Armour) attributes.push(false, false, !!item.broken, !!item.cursed)
    // A compass tells where the party faces (the icon is C000 + the direction), a waterskin how full it is.
    else if (icon >= ICON_COMPASS_NORTH && icon <= ICON_COMPASS_WEST) describe(TEXTS[Text.PartyFacing] + TEXTS[DIRECTION_TEXTS[icon - ICON_COMPASS_NORTH]])
    else if (icon >= ICON_WATER && icon <= ICON_WATERSKIN) describe(TEXTS[Text.WaterskinEmpty + (item.chargeCount ?? 0)])
    // Food and drinkable potions have bit 0 of their allowed slots set.
    else attributes.push((objectInfo(item).allowedSlots & 0x0001) !== 0)
    const names = [Text.Consumable, Text.Poisoned, Text.Broken, Text.Cursed].filter((_, bit) => attributes[bit]).map((text) => TEXTS[text])
    if (names.length) describe(`(${names.length > 1 ? names.slice(0, -1).join(', ') + TEXTS[Text.And] + names.at(-1) : names[0]})`)
    const weight = itemWeight(item)
    const kilos = Math.trunc(weight / 10)
    describe(TEXTS[Text.Weighs] + kilos + TEXTS[Text.DecimalSeparator] + (weight - kilos * 10) + TEXTS[Text.KilogramWithPeriod])
    v.blitZone(data.bitmap(Graphic.EyeForObjectDescription), Zone.ArrowOrEye, COLOR_RED)
  }
}

/** F0636_GetZoneTopLeftCoordinatesWith1PixelMargin: where a zone puts a 1 x 1 box. */
function topLeft(surface: Surface, zone: number): { x: number; y: number } {
  const z: Area | null = surface.layout.resolve(zone, 0, 0, 1, 1)
  return z ? { x: z.x, y: z.y } : { x: 0, y: 0 }
}

/** F0335: split a description at spaces into lines of at most 18 characters. */
function wrap18(text: string): string[] {
  const lines: string[] = []
  while (text.length > 18) {
    const cut = text.lastIndexOf(' ', 17)
    lines.push(text.slice(0, cut))
    text = text.slice(cut + 1)
  }
  return [...lines, text]
}
