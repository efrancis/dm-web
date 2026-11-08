import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { random } from '../core/random.ts'
import { CHAMPION_COLORS, SLOT_MASKS, TEXTS } from '../data/tables.ts'
import type { ChampionMirror } from '../dungeon/DungeonLoader.ts'
import { type Dungeon, getSensors } from '../dungeon/mockMap.ts'
import { NO_CHAMPION, type Party, normalizeDirection } from '../dungeon/party.ts'
import { SensorType } from '../dungeon/sensors.ts'
import { ExplosionType, type Projectiles } from '../dungeon/projectiles.ts'
import { type Item, ThingType, isChampionBones, itemWeight, objectInfo } from '../items/items.ts'
import type { ObjectPool } from '../items/objectPool.ts'
import { type Champion, SLOT_COUNT, Slot, championFromMirrorText, equip } from './champion.ts'
import { setLeader, toggleInventory } from './partyActions.ts'

/**
 * The Hall of Champions (REVIVE.C): clicking a champion's mirror makes them
 * a candidate, a party member on trial whose inventory opens with the
 * Resurrect / Reincarnate / Cancel panel (F0280). Resurrecting keeps them as
 * they were; reincarnating renames them (F0281), forgets all their skills
 * and spreads 12 extra points over their statistics (F0282). Cancelling
 * sends them back to the mirror.
 */

export interface ReviveContext {
  readonly party: Party
  readonly dungeon: Dungeon
  readonly engine: TickEngine
  /** The dungeon's champion mirrors (their decoded texts). */
  readonly mirrors: readonly ChampionMirror[]
  readonly messages: { printLineFeed(): void; printMessage(color: number, text: string): void }
  /** F0388_MENUS_ClearActingChampion. */
  readonly clearActingChampion: () => void
}

/** G0233 / G0234: square steps for directions 0 N .. 3 W. */
const STEP_X = [0, 1, 0, -1] as const
const STEP_Y = [-1, 0, 1, 0] as const
/** F0280: no more than four champions. */
const MAXIMUM_CHAMPIONS = 4
/** F0282: points of statistics a reincarnated champion gets, one at a time to a random statistic. */
const REINCARNATION_STATISTIC_POINTS = 12
const STATISTIC_COUNT = 7
/** DEFS.H C73-C76: the message around the champion's name. */
const Text = { ResurrectedPrefix: 73, ResurrectedSuffix: 74, ReincarnatedPrefix: 75, ReincarnatedSuffix: 76 } as const

/** The wall square the party faces and the cell of it the party sees. */
function mirrorSquare(party: Party): { x: number; y: number; cell: number } {
  return { x: party.x + STEP_X[party.direction], y: party.y + STEP_Y[party.direction], cell: normalizeDirection(party.direction + 2) }
}

/**
 * Port of F0280_CHAMPION_AddCandidateChampionToParty, for the sensor of a
 * mirror showing portrait `portraitIndex`: only with an empty hand and
 * fewer than four champions. The champion comes from the text on the
 * party's square, takes the first free cell from the front left clockwise,
 * and holds the objects lying in the mirror (armour where it is worn,
 * a weapon in the action hand, the rest at the neck or in the backpack).
 * The first champion becomes leader and spellcaster. Their inventory opens.
 */
export function addCandidateChampionToParty(ctx: ReviveContext, portraitIndex: number): void {
  const { party, dungeon } = ctx
  if (party.leaderHandObject) return
  if (party.champions.length >= MAXIMUM_CHAMPIONS) return
  const mirror =
    ctx.mirrors.find((m) => m.mapIndex === party.mapIndex && m.standX === party.x && m.standY === party.y) ?? ctx.mirrors.find((m) => m.portraitIndex === portraitIndex)
  if (!mirror) return
  let viewCell = 0
  while (party.champions.some((c) => c.cell === normalizeDirection(viewCell + party.direction))) viewCell++
  const food = 1500 + random(256)
  const water = 1500 + random(256)
  const champion = championFromMirrorText(mirror.text, { portraitIndex, cell: normalizeDirection(viewCell + party.direction), direction: party.direction, food, water })
  const index = party.champions.length
  party.champions.push(champion)
  party.candidateIndex = index
  if (index === 0) {
    setLeader(party, 0)
    party.magicCasterIndex = 0
  } else {
    ctx.clearActingChampion()
  }
  const square = mirrorSquare(party)
  let backpackSlot: number = Slot.BackpackLine1_1
  for (const { item, cell } of dungeon.maps[party.mapIndex].floorItems.at(square.x, square.y)) {
    if (cell !== square.cell) continue
    const slot = candidateSlot(champion, item, () => backpackSlot++)
    if (slot >= SLOT_COUNT) continue // BUG0_80: 3.6 writes past the backpack.
    party.magicalLightAmount += equip(champion, slot, item, itemWeight)
  }
  toggleInventory(party, index)
}

/** F0280's choice of slot for an object of the mirror. */
function candidateSlot(champion: Champion, item: Item, nextBackpackSlot: () => number): number {
  const allowedSlots = objectInfo(item).allowedSlots
  const fits = (slot: number) => (allowedSlots & SLOT_MASKS[slot]) !== 0
  // T0280046: at the neck if it goes there and the neck is free, else in the backpack.
  const neckOrBackpack = () => (fits(Slot.Neck) && !champion.slots[Slot.Neck] ? Slot.Neck : nextBackpackSlot())
  let slot: number
  if (item.thingType === ThingType.Armour) {
    const worn = [Slot.Head, Slot.Torso, Slot.Legs, Slot.Feet].find(fits)
    slot = worn ?? neckOrBackpack()
  } else if (item.thingType === ThingType.Weapon) {
    slot = champion.slots[Slot.ActionHand] ? neckOrBackpack() : Slot.ActionHand
  } else if (item.thingType === ThingType.Scroll || item.thingType === ThingType.Potion) {
    // In a free pouch.
    slot = !champion.slots[Slot.Pouch1] ? Slot.Pouch1 : !champion.slots[Slot.Pouch2] ? Slot.Pouch2 : neckOrBackpack()
  } else {
    slot = neckOrBackpack()
  }
  // T0280048: an occupied slot sends the object to the neck or backpack.
  return slot < SLOT_COUNT && champion.slots[slot] ? neckOrBackpack() : slot
}

export const PanelCommand = { Resurrect: 160, Reincarnate: 161, Cancel: 162 } as const
export type PanelCommand = (typeof PanelCommand)[keyof typeof PanelCommand]

/**
 * Port of F0282_CHAMPION_ProcessCommands160To162_ClickInResurrectReincarnatePanel.
 * Cancel removes the candidate (the objects stay in the mirror). Otherwise
 * the champion takes the mirror's objects with them and the mirror's
 * first sensor is disabled, which empties the mirror; reincarnating then
 * asks for a new name: the returned ChampionRename, which the caller
 * finishes with finishRevival(). Resurrecting finishes at once (null).
 */
export function clickInResurrectReincarnatePanel(ctx: ReviveContext, command: PanelCommand): ChampionRename | null {
  const { party, dungeon } = ctx
  const index = party.champions.length - 1
  const champion = party.champions[index]
  if (command === PanelCommand.Cancel) {
    toggleInventory(party, index)
    party.candidateIndex = NO_CHAMPION
    if (party.champions.length === 1) {
      setLeader(party, NO_CHAMPION)
      party.magicCasterIndex = NO_CHAMPION
    }
    party.champions.pop()
    return null
  }
  party.candidateIndex = NO_CHAMPION
  const square = mirrorSquare(party)
  const map = dungeon.maps[party.mapIndex]
  for (const item of champion.slots) if (item) map.floorItems.remove(square.x, square.y, item)
  // BUG0_87: the first sensor of the square, whichever it is.
  const sensor = getSensors(map, square.x, square.y)[0]
  if (sensor) sensor.type = SensorType.Disabled
  if (command === PanelCommand.Reincarnate) return new ChampionRename(ctx, champion)
  finishRevival(ctx, false)
  return null
}

/**
 * The end of F0282 for the last champion: a reincarnated one loses all
 * skills and gains 12 statistic points; the message area announces them in
 * their colour, and the inventory closes.
 */
export function finishRevival(ctx: ReviveContext, reincarnated: boolean): void {
  const { party } = ctx
  const index = party.champions.length - 1
  const champion = party.champions[index]
  if (reincarnated) {
    champion.skillExperience.fill(0)
    champion.temporaryExperience.fill(0)
    for (let i = 0; i < REINCARNATION_STATISTIC_POINTS; i++) {
      const statistic = champion.statistics[random(STATISTIC_COUNT)]
      statistic.current++
      statistic.maximum++
    }
  }
  if (party.champions.length === 1) party.lastMovementTime = ctx.engine.gameTime
  const color = CHAMPION_COLORS[index]
  ctx.messages.printLineFeed()
  ctx.messages.printMessage(color, TEXTS[reincarnated ? Text.ReincarnatedPrefix : Text.ResurrectedPrefix])
  ctx.messages.printMessage(color, champion.name)
  ctx.messages.printMessage(color, TEXTS[reincarnated ? Text.ReincarnatedSuffix : Text.ResurrectedSuffix])
  toggleInventory(party, index)
}

/** C165-C198_COMMAND_RENAME_*: the rename panel's keys. */
export const RenameKey = { Backspace: 165, Ok: 166, Title: 167, FirstCharacter: 168 } as const
/** G2047_ac_ChampionRenameCharacters, by command - C168. */
export const RENAME_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ,.;: '
/** CHAMPION.Name / Title lengths. */
const NAME_LENGTH = 7
const TITLE_LENGTH = 19

/**
 * Port of F0281_CHAMPION_Rename: typing a reincarnated champion's name (up
 * to 7 characters) then title (up to 19). A full name moves on to the
 * title, as does the title key once the name has a character; backspace
 * at the start of the title goes back into the name. OK accepts a
 * non-empty name that no other champion has (trailing spaces dropped). The
 * game stands still meanwhile (F0281 loops on its own input).
 * (3.6's slips past the start of the strings, BUGX_XX, are not reproduced.)
 */
export class ChampionRename {
  editingTitle = false
  /** AL0808_ui_CharacterIndex: the cursor, in the string being edited. */
  index = 0
  done = false
  private readonly ctx: ReviveContext
  readonly champion: Champion

  constructor(ctx: ReviveContext, champion: Champion) {
    this.ctx = ctx
    this.champion = champion
    champion.name = ''
    champion.title = ''
  }

  /** L0811_B_ChampionTitleIsFull: no cursor, no more characters. */
  get titleIsFull(): boolean {
    return this.editingTitle && this.index === TITLE_LENGTH
  }

  /** One rename command (G2139_i_RenameCommand). */
  press(command: number): void {
    if (this.done) return
    const c = this.champion
    if (command === RenameKey.Ok) {
      if (!this.editingTitle && this.index === 0) return
      const name = c.name.replace(/ +$/, '')
      const others = this.ctx.party.champions.slice(0, -1)
      if (others.some((other) => other.name === name)) return
      c.name = name
      this.done = true
      finishRevival(this.ctx, true)
      return
    }
    if (command === RenameKey.Backspace) {
      if (!this.editingTitle && this.index === 0) return
      if (this.index === 0) {
        this.editingTitle = false
        this.index = c.name.length - 1
      } else {
        this.index--
      }
      if (this.editingTitle) c.title = c.title.slice(0, this.index)
      else c.name = c.name.slice(0, this.index)
      return
    }
    if (command === RenameKey.Title) {
      if (!this.editingTitle && this.index > 0) this.proceedToTitle()
      return
    }
    const character = RENAME_CHARACTERS[command - RenameKey.FirstCharacter]
    if (character === undefined || (character === ' ' && this.index === 0) || this.titleIsFull) return
    if (this.editingTitle) c.title += character
    else c.name += character
    this.index++
    if (!this.editingTitle && this.index === NAME_LENGTH) this.proceedToTitle()
  }

  private proceedToTitle(): void {
    this.editingTitle = true
    this.index = 0
  }
}


/** What a Vi altar's rebirth needs (F0255). */
export interface ViAltarContext {
  readonly party: Party
  readonly dungeon: Dungeon
  readonly engine: TickEngine
  readonly projectiles: Projectiles
  /** The bones' junk record is freed (CHANGE8_03). */
  readonly objects: ObjectPool
}

/**
 * Port of F0255_TIMELINE_ProcessEvent13_ViAltarRebirth. Rebirth takes 3
 * steps, a C13 event each: step 2 makes the rebirth explosion in the
 * altar's cell; 5 ticks later step 1 takes the champion's bones out of the
 * altar (no sensor notices: F0164 only unlinks them), or stops there if
 * they are gone; the next tick, step 0 brings the champion back (F0283).
 */
export function registerViAltarRebirthEvent(ctx: ViAltarContext): void {
  const { engine, dungeon } = ctx
  engine.timeline.on(EventType.ViAltarRebirth, (event) => {
    const { mapIndex, x, y, cell, championIndex, step } = event.payload
    const next = (ticks: number) =>
      engine.timeline.add({ ...event, tickToExecute: event.tickToExecute + ticks, payload: { ...event.payload, step: step - 1 } })
    switch (step) {
      case 2:
        ctx.projectiles.createExplosion(ExplosionType.RebirthStep1, 0, mapIndex, x, y, cell)
        next(5)
        break
      case 1: {
        const floorItems = dungeon.maps[mapIndex].floorItems
        const bones = floorItems.at(x, y).find((f) => f.cell === cell && isChampionBones(f.item) && (f.item.chargeCount ?? 0) === championIndex)
        if (!bones) break
        floorItems.remove(x, y, bones.item)
        // BUG0_25 fixed by CHANGE8_03: the bones' record becomes unused.
        ctx.objects.releaseThing(ThingType.Junk)
        next(1)
        break
      }
      case 0:
        viAltarRebirth(ctx.party, championIndex)
    }
  })
}

/**
 * Port of F0283_CHAMPION_ViAltarRebirth. The champion comes back empty
 * handed (everything was dropped when they died), in their cell or, if a
 * living champion took it meanwhile, the first free one from the north
 * west. Their maximum health drops by a 64th plus 1 (not below 25) and
 * they start with half of it; stamina and mana stay as they were.
 */
export function viAltarRebirth(party: Party, index: number): void {
  const champion = party.champions[index]
  // F0285_CHAMPION_GetIndexInCell: only living champions occupy a cell.
  const occupied = (cell: number) => party.champions.some((c) => c.cell === cell && c.currentHealth)
  if (occupied(champion.cell)) {
    let cell = 0
    while (occupied(cell)) cell++
    champion.cell = cell
  }
  champion.load = 0
  champion.slots.fill(null)
  const maximumHealth = champion.maximumHealth
  champion.maximumHealth = Math.max(25, maximumHealth - (maximumHealth >> 6) - 1)
  champion.currentHealth = champion.maximumHealth >> 1
  champion.direction = party.direction
}
