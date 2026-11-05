import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { type Party, isCandidate } from '../dungeon/party.ts'
import { LIGHT_POWER_TO_LIGHT_AMOUNT, PALETTE_INDEX_TO_LIGHT_AMOUNT } from '../data/tables.ts'
import { isTorch } from '../items/items.ts'
import { Slot } from '../party/champion.ts'

export const BRIGHTEST_PALETTE_INDEX = 0
export const DARKEST_PALETTE_INDEX = 5

/** The four champion places F0337 inspects (BUG0_01: always four, empty places hold nothing). */
const CHAMPION_PLACES = 4

/**
 * Port of F0337_INVENTORY_SetDungeonViewPalette: pick the dungeon view
 * palette (0 brightest .. 5 darkest) from the party's light. Maps with
 * difficulty 0 are always fully lit. Otherwise every torch in a champion's
 * hand gives its charge count as light power, lit or not. The four
 * strongest and one of the others (F0337 only half sorts the eight hands)
 * add their light amount, each weighted less than the previous (multiplier
 * 6, 5, 4, ... out of 6 bits), plus the magical light amount.
 */
export function dungeonViewPaletteIndex(difficulty: number, party: Party): number {
  if (difficulty === 0) return BRIGHTEST_PALETTE_INDEX
  const powers: number[] = []
  for (let place = 0; place < CHAMPION_PLACES; place++) {
    const champion = party.champions[place]
    for (let slot = Slot.ActionHand; slot >= Slot.ReadyHand; slot--) {
      const item = champion?.slots[slot] ?? null
      powers.push(isTorch(item) ? item.chargeCount ?? 0 : 0)
    }
  }
  // Selection sort of the first four entries only, as F0337 does it.
  for (let i = 0; i < 4; i++) {
    for (let j = i + 1; j < powers.length; j++) {
      if (powers[j] > powers[i]) [powers[i], powers[j]] = [powers[j], powers[i]]
    }
  }
  let total = 0
  let multiplier = 6
  for (const power of powers.slice(0, 5)) {
    if (!power) continue
    total += (LIGHT_POWER_TO_LIGHT_AMOUNT[power] << multiplier) >> 6
    multiplier = Math.max(0, multiplier - 1)
  }
  total += party.magicalLightAmount
  if (total <= 0) return DARKEST_PALETTE_INDEX
  let index = BRIGHTEST_PALETTE_INDEX
  while (PALETTE_INDEX_TO_LIGHT_AMOUNT[index] > total) index++
  return index
}

/** GAMELOOP.C: F0338 runs on every game time that is a multiple of 512. */
export const TORCH_BURN_INTERVAL_MASK = 511

/**
 * Port of F0338_INVENTORY_DecreaseTorchesLightPower_CPSE: every torch in a
 * champion's hand loses one charge, down to 0. A burnt-out torch stays a
 * torch, but loses DoNotDiscard. Returns whether any charge changed (the caller then refreshes the
 * palette and the object icons, which dm-web does every frame anyway).
 */
export function decreaseTorchesLightPower(party: Party): boolean {
  let changed = false
  // The candidate on trial (always the last champion) is left out.
  for (const [index, champion] of party.champions.entries()) {
    if (isCandidate(party, index)) continue
    for (let slot = Slot.ActionHand; slot >= Slot.ReadyHand; slot--) {
      const item = champion.slots[slot]
      if (!isTorch(item) || !item.chargeCount) continue
      // A burnt-out torch may be recycled by F0165 once it is left somewhere.
      if (--item.chargeCount === 0) item.doNotDiscard = false
      changed = true
    }
  }
  return changed
}

/**
 * F0404_MENUS_CreateEvent70_Light: in `ticks` ticks, start changing the
 * magical light by one light power step every 4 ticks until `lightPower`
 * reaches 0. A negative power takes light away (a light spell wearing off);
 * a positive one gives it back (darkness wearing off).
 */
export function createLightEvent(engine: TickEngine, lightPower: number, ticks: number): void {
  engine.schedule(ticks, EventType.Light, { lightPower })
}

/** F0257_TIMELINE_ProcessEvent70_Light, registered on the engine's timeline. */
export function registerLightEvents(engine: TickEngine, party: Party): void {
  engine.timeline.on(EventType.Light, ({ payload: { lightPower } }) => {
    if (lightPower === 0) return
    const negative = lightPower < 0
    const power = Math.abs(lightPower)
    const weakerPower = power - 1
    const amount = LIGHT_POWER_TO_LIGHT_AMOUNT[power] - LIGHT_POWER_TO_LIGHT_AMOUNT[weakerPower]
    party.magicalLightAmount += negative ? -amount : amount
    if (weakerPower) createLightEvent(engine, negative ? -weakerPower : weakerPower, 4)
  })
}

/** Light amount of a light power: G0039_ai_Graphic562_LightPowerToLightAmount. */
export const lightAmount = (lightPower: number) => LIGHT_POWER_TO_LIGHT_AMOUNT[lightPower]
