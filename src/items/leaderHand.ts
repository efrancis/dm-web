import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { equip } from '../party/champion.ts'
import { SLOT_MASKS } from '../data/tables.ts'
import { getChestSlot, getOpenChest, isChestSlot, setChestSlot } from './chest.ts'
import { type Item, itemWeight, objectInfo } from './items.ts'

/**
 * The leader's hand (CHAMPION.C F0297 / F0298 / F0302): the object the player
 * is moving around with the mouse.
 */

/** F0297_CHAMPION_PutObjectInLeaderHand. The leader carries its weight. */
export function putObjectInLeaderHand(party: Party, item: Item): void {
  party.leaderHandObject = item
  if (party.leaderIndex !== NO_CHAMPION) party.champions[party.leaderIndex].load += itemWeight(item)
}

/** F0298_CHAMPION_GetObjectRemovedFromLeaderHand. */
export function removeObjectFromLeaderHand(party: Party): Item | null {
  const item = party.leaderHandObject
  if (!item) return null
  party.leaderHandObject = null
  if (party.leaderIndex !== NO_CHAMPION) party.champions[party.leaderIndex].load -= itemWeight(item)
  return item
}

/** G0038_ai_Graphic562_SlotMasks: whether an object may go in a slot (helmets on heads, arrows in quivers...). */
export const fitsSlot = (item: Item, slot: number) => (objectInfo(item).allowedSlots & SLOT_MASKS[slot]) !== 0

/**
 * Port of F0302_CHAMPION_ProcessCommands28To65_ClickOnSlotBox: swap the
 * leader's hand with a champion's slot: take what is there, put what is
 * held, or both. Nothing happens if the held object doesn't fit the slot,
 * or for a dead champion. Slots 30-37 are the slots of the chest open in
 * the inventory champion's action hand (a chest can't go in a chest): the
 * champion carries what goes in and stops carrying what comes out.
 * Returns whether anything moved.
 */
export function clickOnSlot(party: Party, championIndex: number, slot: number): boolean {
  const champion = party.champions[championIndex]
  if (!champion?.currentHealth) return false
  const held = party.leaderHandObject
  if (isChestSlot(slot)) {
    const inChestSlot = getChestSlot(slot)
    if (!getOpenChest() || (!held && !inChestSlot)) return false
    if (held && !fitsSlot(held, slot)) return false
    if (held) removeObjectFromLeaderHand(party)
    if (inChestSlot) {
      // F0300_CHAMPION_GetObjectRemovedFromSlot.
      setChestSlot(slot, null)
      champion.load -= itemWeight(inChestSlot)
      putObjectInLeaderHand(party, inChestSlot)
    }
    if (held) {
      // F0301_CHAMPION_AddObjectInSlot.
      setChestSlot(slot, held)
      champion.load += itemWeight(held)
    }
    return true
  }
  const inSlot = champion.slots[slot]
  if (!held && !inSlot) return false
  if (held && !fitsSlot(held, slot)) return false
  if (held) removeObjectFromLeaderHand(party)
  if (inSlot) {
    // F0300_CHAMPION_GetObjectRemovedFromSlot.
    party.magicalLightAmount += equip(champion, slot, null, itemWeight)
    putObjectInLeaderHand(party, inSlot)
  }
  // F0301_CHAMPION_AddObjectInSlot.
  if (held) party.magicalLightAmount += equip(champion, slot, held, itemWeight)
  return true
}
