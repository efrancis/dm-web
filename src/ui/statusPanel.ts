import { boxContains } from '../core/geometry.ts'
import type { A36MData } from '../data/a36m.ts'
import { CHAMPION_COLORS, INVISIBILITY_PALETTE_CHANGES } from '../data/tables.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { type Champion, Slot } from '../party/champion.ts'
import { clickInStatusBox, toggleInventory } from '../party/partyActions.ts'
import { NO_TRANSPARENCY, type Surface, areaToBox } from '../render/surface.ts'
import { MouseButton, type PointerInput, type ScreenPoint } from './input.ts'
import { drawSlot } from './slots.ts'

/** Zones, + champion index (CHAMDRAW.C). */
const Zone = {
  /** C151: the whole status box (name and hands, and the bar graphs). */
  StatusBox: 151,
  /** C159: the name strip. */
  Name: 159,
  /** C163_ZONE_FIRST_CHAMPION_NAME: the name, centred in the strip. */
  NameText: 163,
  /** C175_ZONE_FIRST_CHAMPION_STATUS_BOX: where the portrait goes while the inventory is open. */
  Portrait: 175,
  /** C167 / C179_ZONE_FIRST_DAMAGE_TO_CHAMPION_SMALL / BIG: the damage splash, over the name and hands or over the portrait. */
  DamageSmall: 167,
  DamageBig: 179,
  /** C187: the bar graphs. */
  BarGraphs: 187,
  /** C195_ZONE_FIRST_BAR_GRAPH: health, then stamina (+ 4) and mana (+ 8). */
  FirstBarGraph: 195,
  /** C113_ZONE_CHAMPION_ICON_TOP_LEFT, + view-relative cell. */
  ChampionIcon: 113,
} as const

/** C008_GRAPHIC_STATUS_BOX_DEAD_CHAMPION, C026_GRAPHIC_CHAMPION_PORTRAITS (8 per row), C028_GRAPHIC_CHAMPION_ICONS. */
const Graphic = { DamageToChampionSmall: 15, DamageToChampionBig: 16, StatusBoxDeadChampion: 8, ChampionPortraits: 26, ChampionIcons: 28, BorderPartyShield: 37, BorderPartyFireShield: 38, BorderPartySpellShield: 39 } as const
/** G2078 / G2079, G2080 / G2081. */
const PORTRAIT_WIDTH = 32
const PORTRAIT_HEIGHT = 29
const CHAMPION_ICON_WIDTH = 19
const CHAMPION_ICON_HEIGHT = 14

const COLOR_BLACK = 0
const COLOR_FLESH = 10
const COLOR_DARK_GRAY = 1
/** C08_COLOR_RED, C15_COLOR_WHITE: F0623's damage number. */
const COLOR_RED = 8
const COLOR_WHITE = 15

const COLOR_GOLD = 9
const COLOR_DARKEST_GRAY = 12
const COLOR_LIGHTEST_GRAY = 13

const MAX_CHAMPIONS = 4
/** Pixels the pointer must move with the button held before a press on a status box becomes a drag. */
const DRAG_THRESHOLD = 3
/** G2051_ai_Zone_ChampionIconRegion: x, y, width, height. */
const CHAMPION_ICON_REGION = [274, 0, 46, 29] as const

/** M026_CHAMPION_ICON_INDEX: absolute cell or direction to view-relative 0-3. */
const viewRelative = (value: number, partyDirection: number) => (value + 4 - partyDirection) & 3

/**
 * The champion status boxes along the top of the screen and the party
 * formation icons at the top right (F0292_CHAMPION_DrawState, status box
 * part).
 */
export class StatusPanel {
  private readonly party: Party
  private readonly screen: Surface
  private readonly data: A36MData
  /** Whose action hand shows the acting hand frame (G0506_ui_ActingChampionOrdinal). */
  actingChampion: () => number = () => -1
  /**
   * G0599_ui_UseChampionIconOrdinalAsMousePointerBitmap - 1: the formation
   * spot (0-3, view-relative) whose champion the mouse pointer carries, or
   * NO_CHAMPION.
   */
  private carriedIconIndex: number = NO_CHAMPION
  /**
   * A status box pressed, maybe to drag it (not in 3.6): which champion,
   * where the press was (on the name strip or not), and whether the pointer
   * has moved enough to make it a drag rather than a click.
   */
  private drag: { from: number; start: ScreenPoint; onName: boolean; moved: boolean } | null = null
  private readonly input: PointerInput
  /** Swap two champions' boxes (party/reorder.ts), set by the game. */
  swapChampions: (a: number, b: number) => void = () => {}

  /**
   * `onHand`: a left click on a champion's ready or action hand
   * (C020-C027_COMMAND_CLICK_ON_SLOT_BOX, F0302). Not while that champion's
   * inventory is open (the portrait replaces the hands).
   */
  constructor(input: PointerInput, screen: Surface, data: A36MData, party: Party, onHand: (championIndex: number, slot: Slot) => void = () => {}) {
    this.party = party
    this.screen = screen
    this.data = data
    this.input = input
    input.onRelease(() => this.drop())
    const box = (zone: number) => areaToBox(screen.zone(zone)!)
    // G0455 (hands, names) and G0447 (the rest), the primary inputs: register them first.
    const noCandidate = () => party.candidateIndex === NO_CHAMPION
    // C125-C128_COMMAND_CLICK_ON_CHAMPION_ICON (G0447): pick up a champion's icon, then put it down.
    for (let iconIndex = 0; iconIndex < 4; iconIndex++) {
      input.addRegion({ box: box(Zone.ChampionIcon + iconIndex), buttons: MouseButton.Left, enabled: () => party.champions.length > 0, onPress: () => this.clickOnChampionIcon(iconIndex) })
    }
    for (let i = 0; i < MAX_CHAMPIONS; i++) {
      for (const slot of [Slot.ReadyHand, Slot.ActionHand]) {
        input.addRegion({
          box: box(211 + i * 2 + slot),
          buttons: MouseButton.Left,
          // F0302 ignores the status box hands while a candidate is on trial.
          enabled: () => i < party.champions.length && i !== party.inventoryIndex && party.champions[i].currentHealth > 0 && noCandidate(),
          onPress: () => onHand(i, slot),
        })
      }
      // C007-C010_COMMAND_TOGGLE_INVENTORY: the left button on the bar graphs (CHANGE7_28), or the right one anywhere.
      // With a candidate (G0299) status boxes and inventory toggles are ignored.
      input.addRegion({ box: box(Zone.BarGraphs + i), buttons: MouseButton.Left, enabled: () => i < party.champions.length && noCandidate(), onPress: () => toggleInventory(party, i) })
      const nameBox = box(Zone.Name + i)
      input.addRegion({
        box: box(Zone.StatusBox + i),
        buttons: MouseButton.Left,
        enabled: noCandidate,
        // Where a click makes the champion leader (F0367), the press may also begin dragging the box:
        // the leader changes when the button is released without dragging (3.6 does it on the press).
        onPress: (p) => {
          const onName = boxContains(nameBox, p.x, p.y)
          if (i < party.champions.length && (onName || i === party.inventoryIndex)) this.drag = { from: i, start: p, onName, moved: false }
        },
      })
      input.addRegion({ box: box(Zone.StatusBox + i), buttons: MouseButton.Right, enabled: () => i < party.champions.length && noCandidate(), onPress: () => toggleInventory(party, i) })
    }
  }

  /** The champion icon on the mouse pointer, if any: the champion's colour and view-relative facing. */
  get carriedChampionIcon(): { color: number; facing: number; invisible: boolean } | null {
    if (this.carriedIconIndex === NO_CHAMPION) return null
    const champion = this.championInCell(this.carriedIconIndex)
    if (!champion) return null
    const invisible = this.party.invisibilityCount > 0
    return { color: invisible ? COLOR_DARK_GRAY : CHAMPION_COLORS[this.party.champions.indexOf(champion)], facing: viewRelative(champion.direction, this.party.direction), invisible }
  }

  /** F0285_CHAMPION_GetIndexInCell for a view-relative formation spot: the living champion there. */
  private championInCell(iconIndex: number): Champion | undefined {
    const cell = (iconIndex + this.party.direction) & 3
    return this.party.champions.find((c) => c.cell === cell && c.currentHealth)
  }

  /**
   * Port of F0070_MOUSE_ProcessCommands125To128_ClickOnChampionIcon. With
   * nothing carried, a living champion's icon goes onto the mouse pointer,
   * leaving its spot empty. Then a click on any spot puts the champion
   * there (facing the party's way); whoever stood there takes the spot
   * the champion left.
   */
  clickOnChampionIcon(iconIndex: number): void {
    const { party } = this
    if (this.carriedIconIndex === NO_CHAMPION) {
      if (this.championInCell(iconIndex)) this.carriedIconIndex = iconIndex
      return
    }
    const from = this.carriedIconIndex
    this.carriedIconIndex = NO_CHAMPION
    const carried = this.championInCell(from)
    if (!carried) return
    carried.direction = party.direction
    if (from === iconIndex) return
    const other = this.championInCell(iconIndex)
    if (other) other.cell = (from + party.direction) & 3
    carried.cell = (iconIndex + party.direction) & 3
  }

  /**
   * C33_MOUSE_EVENT_LEAVE_CHAMPION_ICON_REGION: once the pointer leaves the
   * formation (G2051_ai_Zone_ChampionIconRegion), the carried champion goes
   * back to its spot (F0703_ReleaseChampionIcon). So does one who died
   * meanwhile (F0319).
   */
  updateCarriedChampion(pointer: { x: number; y: number } | null): void {
    if (this.carriedIconIndex === NO_CHAMPION) return
    if (!this.championInCell(this.carriedIconIndex)) {
      this.carriedIconIndex = NO_CHAMPION
      return
    }
    const [x, y, width, height] = CHAMPION_ICON_REGION
    if (!pointer || pointer.x < x || pointer.x >= x + width || pointer.y < y || pointer.y >= y + height) this.clickOnChampionIcon(this.carriedIconIndex)
  }

  draw(): void {
    this.party.champions.forEach((champion, i) => this.drawStatusBox(champion, i))
  }

  /** The status box under a screen point, if it has a champion. */
  private boxAt(p: ScreenPoint | null): number {
    if (!p) return NO_CHAMPION
    for (let i = 0; i < this.party.champions.length; i++) {
      const z = this.screen.zone(Zone.StatusBox + i)
      if (z && boxContains(areaToBox(z), p.x, p.y)) return i
    }
    return NO_CHAMPION
  }

  /** A dragged box follows the pointer, its place left empty, once the pointer has moved a few pixels. Draw it over everything else. */
  drawDraggedBox(): void {
    const drag = this.drag
    const p = this.input.position
    if (!drag || !p) return
    if (!drag.moved && Math.abs(p.x - drag.start.x) + Math.abs(p.y - drag.start.y) < DRAG_THRESHOLD) return
    drag.moved = true
    const { screen } = this
    const zone = screen.zone(Zone.StatusBox + drag.from)
    if (!zone) return
    const pixels = new Uint8Array(zone.width * zone.height)
    for (let y = 0; y < zone.height; y++) pixels.set(screen.pixels.subarray((zone.y + y) * screen.width + zone.x, (zone.y + y) * screen.width + zone.x + zone.width), y * zone.width)
    screen.fill(zone, COLOR_BLACK)
    const x = Math.max(0, Math.min(screen.width - zone.width, zone.x + p.x - drag.start.x))
    const y = Math.max(0, Math.min(screen.height - zone.height, zone.y + p.y - drag.start.y))
    screen.blit({ width: zone.width, height: zone.height, pixels }, { x, y, width: zone.width, height: zone.height })
  }

  /** The release: a click makes the champion leader (F0367); a dragged box dropped on another one swaps the two champions. */
  private drop(): void {
    const drag = this.drag
    this.drag = null
    if (!drag) return
    if (!drag.moved) {
      clickInStatusBox(this.party, drag.from, drag.onName)
      return
    }
    const target = this.boxAt(this.input.position)
    if (target !== NO_CHAMPION && target !== drag.from) this.swapChampions(drag.from, target)
  }

  private drawStatusBox(champion: Champion, index: number): void {
    const { screen, data, party } = this
    if (!champion.currentHealth) {
      screen.blit(data.bitmap(Graphic.StatusBoxDeadChampion), screen.zone(Zone.StatusBox + index)!, 0, 0, NO_TRANSPARENCY)
      screen.printZone(Zone.NameText + index, COLOR_LIGHTEST_GRAY, COLOR_DARK_GRAY, champion.name)
      return
    }
    screen.fillZone(Zone.StatusBox + index, COLOR_DARKEST_GRAY)
    // F0292: the borders of the shields protecting the champion, the shield's under the spell shield's under the fire shield's.
    const borders: number[] = []
    if (party.fireShieldDefense > 0) borders.push(Graphic.BorderPartyFireShield)
    if (party.spellShieldDefense > 0) borders.push(Graphic.BorderPartySpellShield)
    if (party.shieldDefense > 0 || champion.shieldDefense) borders.push(Graphic.BorderPartyShield)
    for (const border of borders.reverse()) screen.blit(data.bitmap(border), screen.zone(Zone.StatusBox + index)!, 0, 0, COLOR_FLESH)
    if (index === party.inventoryIndex) {
      // F0354_INVENTORY_DrawStatusBoxPortrait.
      const p = champion.portraitIndex
      screen.blit(data.bitmap(Graphic.ChampionPortraits), screen.zone(Zone.Portrait + index)!, (p & 7) * PORTRAIT_WIDTH, (p >> 3) * PORTRAIT_HEIGHT)
      // F0136: the portrait of an invisible party is hatched.
      if (party.invisibilityCount) screen.shade(screen.zone(Zone.Portrait + index), COLOR_DARKEST_GRAY)
    } else {
      screen.fillZone(Zone.Name + index, COLOR_DARK_GRAY)
      screen.printZone(Zone.NameText + index, index === party.leaderIndex ? COLOR_GOLD : COLOR_LIGHTEST_GRAY, COLOR_DARK_GRAY, champion.name)
      for (const slot of [Slot.ActionHand, Slot.ReadyHand]) drawSlot(screen, data, champion, slot, index * 2 + slot, this.actingChampion() === index)
    }
    // F0623_DrawDamageToChampion_F0320_sub: the damage received, white on the red splash (over the portrait in the open inventory).
    if (champion.damageShown) {
      const big = index === party.inventoryIndex
      const zone = (big ? Zone.DamageBig : Zone.DamageSmall) + index
      screen.blitZone(data.bitmap(big ? Graphic.DamageToChampionBig : Graphic.DamageToChampionSmall), zone, COLOR_FLESH)
      screen.printZone(zone, COLOR_WHITE, COLOR_RED, String(champion.damageShown))
    }
    this.drawBarGraphs(champion, index)
    this.drawChampionIcon(champion, index)
  }

  /**
   * F0287_CHAMPION_DrawBarGraphs: health, stamina and mana in the
   * champion's colour, filling upwards; any non-zero value shows at least
   * one row and only a full value fills the bar.
   */
  private drawBarGraphs(champion: Champion, index: number): void {
    const bars = [
      [champion.currentHealth, champion.maximumHealth],
      [champion.currentStamina, champion.maximumStamina],
      [champion.currentMana, champion.maximumMana],
    ]
    bars.forEach(([current, maximum], bar) => {
      const zone = this.screen.zone(Zone.FirstBarGraph + index + bar * 4)
      if (!zone) return
      let colored = zone
      if (current < maximum) {
        let blank = zone.height
        if (current) blank -= Math.max(1, Math.trunc((zone.height * current) / maximum))
        if (blank > 0) {
          this.screen.fill({ ...zone, height: blank }, COLOR_DARKEST_GRAY)
          colored = { ...zone, y: zone.y + blank, height: zone.height - blank }
        }
      }
      if (current && colored.height > 0) this.screen.fill(colored, CHAMPION_COLORS[index])
    })
  }

  /** F0292 MASK0x0400_ICON (F0622, F0621): the champion's colour in the formation, with an arrow for where they face. */
  private drawChampionIcon(champion: Champion, index: number): void {
    const iconIndex = viewRelative(champion.cell, this.party.direction)
    // F0070 blacks out the spot of the icon on the mouse pointer.
    if (iconIndex === this.carriedIconIndex) return
    const zone = Zone.ChampionIcon + iconIndex
    const area = this.screen.zone(zone)
    if (!area) return
    this.screen.fill(area, COLOR_BLACK)
    const invisible = this.party.invisibilityCount > 0
    const iconArea = { ...area, width: CHAMPION_ICON_WIDTH, height: CHAMPION_ICON_HEIGHT }
    // F0622: an invisible party's icons are dark grey, their arrows dimmed (G2362).
    this.screen.fill(iconArea, invisible ? COLOR_DARK_GRAY : CHAMPION_COLORS[index])
    const facing = viewRelative(champion.direction, this.party.direction)
    this.screen.blit(this.data.bitmap(Graphic.ChampionIcons), iconArea, facing * CHAMPION_ICON_WIDTH, 0, COLOR_DARKEST_GRAY)
    if (invisible) this.screen.remap(iconArea, INVISIBILITY_PALETTE_CHANGES)
  }
}
