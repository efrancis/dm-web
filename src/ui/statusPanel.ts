import { boxContains } from '../core/geometry.ts'
import type { A36MData } from '../data/a36m.ts'
import { CHAMPION_COLORS } from '../data/tables.ts'
import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { type Champion, Slot } from '../party/champion.ts'
import { clickInStatusBox, toggleInventory } from '../party/partyActions.ts'
import { NO_TRANSPARENCY, type Surface, areaToBox } from '../render/surface.ts'
import { MouseButton, type PointerInput } from './input.ts'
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
  /** C187: the bar graphs. */
  BarGraphs: 187,
  /** C195_ZONE_FIRST_BAR_GRAPH: health, then stamina (+ 4) and mana (+ 8). */
  FirstBarGraph: 195,
  /** C113_ZONE_CHAMPION_ICON_TOP_LEFT, + view-relative cell. */
  ChampionIcon: 113,
} as const

/** C008_GRAPHIC_STATUS_BOX_DEAD_CHAMPION, C026_GRAPHIC_CHAMPION_PORTRAITS (8 per row), C028_GRAPHIC_CHAMPION_ICONS. */
const Graphic = { StatusBoxDeadChampion: 8, ChampionPortraits: 26, ChampionIcons: 28 } as const
/** G2078 / G2079, G2080 / G2081. */
const PORTRAIT_WIDTH = 32
const PORTRAIT_HEIGHT = 29
const CHAMPION_ICON_WIDTH = 19
const CHAMPION_ICON_HEIGHT = 14

const COLOR_BLACK = 0
const COLOR_DARK_GRAY = 1
const COLOR_GOLD = 9
const COLOR_DARKEST_GRAY = 12
const COLOR_LIGHTEST_GRAY = 13

const MAX_CHAMPIONS = 4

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
   * `onHand`: a left click on a champion's ready or action hand
   * (C020-C027_COMMAND_CLICK_ON_SLOT_BOX, F0302). Not while that champion's
   * inventory is open (the portrait replaces the hands).
   */
  constructor(input: PointerInput, screen: Surface, data: A36MData, party: Party, onHand: (championIndex: number, slot: Slot) => void = () => {}) {
    this.party = party
    this.screen = screen
    this.data = data
    const box = (zone: number) => areaToBox(screen.zone(zone)!)
    // G0455 (hands, names) and G0447 (the rest), the primary inputs: register them first.
    const noCandidate = () => party.candidateIndex === NO_CHAMPION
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
      input.addRegion({ box: box(Zone.StatusBox + i), buttons: MouseButton.Left, enabled: noCandidate, onPress: (p) => clickInStatusBox(party, i, boxContains(nameBox, p.x, p.y)) })
      input.addRegion({ box: box(Zone.StatusBox + i), buttons: MouseButton.Right, enabled: () => i < party.champions.length && noCandidate(), onPress: () => toggleInventory(party, i) })
    }
  }

  draw(): void {
    this.party.champions.forEach((champion, i) => this.drawStatusBox(champion, i))
  }

  private drawStatusBox(champion: Champion, index: number): void {
    const { screen, data, party } = this
    if (!champion.currentHealth) {
      screen.blit(data.bitmap(Graphic.StatusBoxDeadChampion), screen.zone(Zone.StatusBox + index)!, 0, 0, NO_TRANSPARENCY)
      screen.printZone(Zone.NameText + index, COLOR_LIGHTEST_GRAY, COLOR_DARK_GRAY, champion.name)
      return
    }
    screen.fillZone(Zone.StatusBox + index, COLOR_DARKEST_GRAY)
    if (index === party.inventoryIndex) {
      // F0354_INVENTORY_DrawStatusBoxPortrait.
      const p = champion.portraitIndex
      screen.blit(data.bitmap(Graphic.ChampionPortraits), screen.zone(Zone.Portrait + index)!, (p & 7) * PORTRAIT_WIDTH, (p >> 3) * PORTRAIT_HEIGHT)
    } else {
      screen.fillZone(Zone.Name + index, COLOR_DARK_GRAY)
      screen.printZone(Zone.NameText + index, index === party.leaderIndex ? COLOR_GOLD : COLOR_LIGHTEST_GRAY, COLOR_DARK_GRAY, champion.name)
      for (const slot of [Slot.ActionHand, Slot.ReadyHand]) drawSlot(screen, data, champion, slot, index * 2 + slot, this.actingChampion() === index)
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
    const zone = Zone.ChampionIcon + viewRelative(champion.cell, this.party.direction)
    const area = this.screen.zone(zone)
    if (!area) return
    this.screen.fill(area, COLOR_BLACK)
    this.screen.fill({ ...area, width: CHAMPION_ICON_WIDTH, height: CHAMPION_ICON_HEIGHT }, CHAMPION_COLORS[index])
    const facing = viewRelative(champion.direction, this.party.direction)
    this.screen.blit(this.data.bitmap(Graphic.ChampionIcons), { ...area, width: CHAMPION_ICON_WIDTH, height: CHAMPION_ICON_HEIGHT }, facing * CHAMPION_ICON_WIDTH, 0, COLOR_DARKEST_GRAY)
  }
}
