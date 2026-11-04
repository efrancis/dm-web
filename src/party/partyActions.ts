import { NO_CHAMPION, type Party } from '../dungeon/party.ts'
import { itemWeight } from '../items/items.ts'

/**
 * Port of F0368_COMMAND_SetLeader. Dead champions can't lead; the new leader
 * turns to face the party's direction. The object in the leader's hand is
 * carried by the leader, so its weight moves to the new leader's load.
 */
export function setLeader(party: Party, index: number): void {
  if (index === party.leaderIndex) return
  if (index !== NO_CHAMPION && !party.champions[index].currentHealth) return
  const weight = itemWeight(party.leaderHandObject)
  if (party.leaderIndex !== NO_CHAMPION) party.champions[party.leaderIndex].load -= weight
  party.leaderIndex = index
  if (index !== NO_CHAMPION) {
    party.champions[index].direction = party.direction
    party.champions[index].load += weight
  }
}

/**
 * Port of F0355_INVENTORY_Toggle_CPSE: open `index`'s inventory, switch to
 * another champion's, or close it if it is already open. Dead champions'
 * inventories can't be opened.
 */
export function toggleInventory(party: Party, index: number): void {
  if (index !== NO_CHAMPION && !party.champions[index].currentHealth) return
  party.inventoryIndex = index === party.inventoryIndex ? NO_CHAMPION : index
}

/**
 * Port of F0367_COMMAND_ProcessTypes12To27_ClickInChampionStatusBox (left
 * button on the left part of a status box). With that champion's inventory
 * open, any click makes them leader; otherwise only a click on the name
 * does. Clicks on the hand slots will go to slot handling once items exist.
 */
export function clickInStatusBox(party: Party, index: number, onName: boolean): void {
  if (index >= party.champions.length) return
  if (index === party.inventoryIndex || onName) {
    setLeader(party, index)
  }
}
