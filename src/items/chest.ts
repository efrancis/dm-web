import type { Item } from './items.ts'

/**
 * The open chest (CHEST.C): a chest in the action hand of the champion
 * whose inventory is open shows its objects in 8 chest slots. While it is
 * open the slots hold its objects and its own list isn't updated (nor its
 * weight); closing it puts the slots' objects back into the chest, in
 * order and without gaps.
 */

/** C30_SLOT_CHEST_1: slot indices 30-37 are the open chest's slots (F0300 / F0301 / F0302). */
export const FIRST_CHEST_SLOT = 30
export const CHEST_SLOT_COUNT = 8

/** G0426_T_OpenChest. */
let openChest: Item | null = null
/** G0425_aT_ChestSlots. */
const chestSlots: (Item | null)[] = new Array<Item | null>(CHEST_SLOT_COUNT).fill(null)

export const getOpenChest = () => openChest

export const isChestSlot = (slot: number) => slot >= FIRST_CHEST_SLOT && slot < FIRST_CHEST_SLOT + CHEST_SLOT_COUNT

export const getChestSlot = (slot: number): Item | null => chestSlots[slot - FIRST_CHEST_SLOT]

export function setChestSlot(slot: number, item: Item | null): void {
  chestSlots[slot - FIRST_CHEST_SLOT] = item
}

/**
 * Port of F0333_INVENTORY_OpenAndDrawChest (without drawing): nothing to do
 * if the chest is already open (CHANGE7_27); otherwise any other open chest
 * is closed and this one's first 8 objects fill the slots (CHANGE8_08).
 */
export function openAndFillChest(chest: Item): void {
  if (openChest === chest) return
  closeChest()
  openChest = chest
  const contents = chest.contents ?? []
  for (let i = 0; i < CHEST_SLOT_COUNT; i++) chestSlots[i] = contents[i] ?? null
}

/** Port of F0334_INVENTORY_CloseChest. */
export function closeChest(): void {
  if (!openChest) return
  openChest.contents = chestSlots.filter((item) => item !== null)
  chestSlots.fill(null)
  openChest = null
}

/** For loading a game: the open chest belongs to the game being replaced. */
export function forgetOpenChest(): void {
  openChest = null
  chestSlots.fill(null)
}
