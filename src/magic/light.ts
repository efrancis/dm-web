import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import type { Party } from '../dungeon/party.ts'
import { LIGHT_POWER_TO_LIGHT_AMOUNT, PALETTE_INDEX_TO_LIGHT_AMOUNT } from '../data/tables.ts'

export const BRIGHTEST_PALETTE_INDEX = 0
export const DARKEST_PALETTE_INDEX = 5

/**
 * Port of F0337_INVENTORY_SetDungeonViewPalette: pick the dungeon view
 * palette (0 brightest .. 5 darkest) from the party's light. Maps with
 * difficulty 0 are always fully lit. Otherwise the five strongest torches
 * add their light amount, each one weighted half as much as the previous
 * (multiplier 6, 5, 4, ... out of 6 bits), plus the magical light amount.
 *
 * Objects don't exist yet, so the caller passes the light powers of the
 * torches the party would be holding.
 */
export function dungeonViewPaletteIndex(difficulty: number, torchLightPowers: readonly number[], magicalLightAmount: number): number {
  if (difficulty === 0) return BRIGHTEST_PALETTE_INDEX
  const strongest = [...torchLightPowers].sort((a, b) => b - a).slice(0, 5)
  let total = 0
  let multiplier = 6
  for (const power of strongest) {
    if (!power) continue
    total += (LIGHT_POWER_TO_LIGHT_AMOUNT[power] << multiplier) >> 6
    multiplier = Math.max(0, multiplier - 1)
  }
  total += magicalLightAmount
  if (total <= 0) return DARKEST_PALETTE_INDEX
  let index = BRIGHTEST_PALETTE_INDEX
  while (PALETTE_INDEX_TO_LIGHT_AMOUNT[index] > total) index++
  return index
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
