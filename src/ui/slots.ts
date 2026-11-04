import type { A36MData } from '../data/a36m.ts'
import { iconIndex } from '../items/items.ts'
import { type Champion, Slot } from '../party/champion.ts'
import type { Surface } from '../render/surface.ts'

/**
 * G0030_as_Graphic562_SlotBoxes: the zone of each slot box. 0-7 are the
 * ready and action hands in the four status boxes (screen), 8-37 the 30
 * inventory slots in Slot order (viewport), 38-45 the chest slots.
 */
const STATUS_BOX_SLOT_ZONE = 211
const INVENTORY_SLOT_ZONE = 507
export const slotBoxZone = (slotBox: number) => (slotBox < 8 ? STATUS_BOX_SLOT_ZONE + slotBox : INVENTORY_SLOT_ZONE + slotBox - 8)
/** C08_SLOT_BOX_INVENTORY_FIRST_SLOT. */
export const INVENTORY_FIRST_SLOT_BOX = 8

/** C033 / C034 / C035_GRAPHIC_SLOT_BOX_NORMAL / _WOUNDED / _ACTING_HAND: 18 x 18 frames. */
export const Graphic = { SlotBoxNormal: 33, SlotBoxWounded: 34, SlotBoxActingHand: 35 } as const
const COLOR_DARKEST_GRAY = 12

/** Icon indices for empty slots (DEFS.H C204_ICON_EMPTY_BOX .. C212_ICON_READY_HAND). */
const ICON_EMPTY_BOX = 204
const ICON_NECK = 208
const ICON_READY_HAND = 212
/** C144_ICON_CONTAINER_CHEST_CLOSED: the next icon is the open chest. */
const ICON_CHEST_CLOSED = 144

/** G2075 / G2076. */
const OBJECT_ICON_SIZE = 16

/** F0618_LoadZone: where a zone puts an object icon. */
function iconArea(surface: Surface, zoneIndex: number) {
  return surface.layout.resolve(zoneIndex, 0, 0, OBJECT_ICON_SIZE, OBJECT_ICON_SIZE)
}

/** F0619_GetSlotBoxBorderCoordinates: an icon's place with a 1-pixel margin (G2077_C1_TextMargin). */
export function slotBoxBorder(surface: Surface, zoneIndex: number) {
  const z = iconArea(surface, zoneIndex)
  return z && { x: z.x - 1, y: z.y - 1, width: z.width + 2, height: z.height + 2 }
}

/** F0038_OBJECT_DrawIconInSlotBox / F0332: the icon in a zone, with no transparency. */
export function drawIconInZone(surface: Surface, data: A36MData, zoneIndex: number, icon: number): void {
  const z = iconArea(surface, zoneIndex)
  if (z) surface.blit(data.objectIcon(icon), z)
}

/**
 * Port of F0291_CHAMPION_DrawSlot: the icon of the object in the slot, or
 * the slot's empty icon. Body slots (hands to feet) get an 18 x 18 frame
 * around the icon: red if that body part is wounded, the acting hand's for
 * the champion whose action menu is open. Their empty icon is the body
 * part outline, + 1 when wounded. In the open inventory an action hand
 * chest shows open (CHANGE2_10_FIX).
 */
export function drawSlot(surface: Surface, data: A36MData, champion: Champion, slot: number, slotBox: number, acting = false): void {
  const item = champion.slots[slot]
  const wounded = slot <= Slot.Feet && (champion.wounds & (1 << slot)) !== 0
  let icon: number
  if (item) {
    icon = iconIndex(item)
    if (slotBox >= INVENTORY_FIRST_SLOT_BOX && slot === Slot.ActionHand && icon === ICON_CHEST_CLOSED) icon++
  } else if (slot <= Slot.Feet) icon = ICON_READY_HAND + slot * 2 + (wounded ? 1 : 0)
  else if (slot >= Slot.Neck && slot <= Slot.BackpackLine1_1) icon = ICON_NECK + (slot - Slot.Neck)
  else icon = ICON_EMPTY_BOX
  const zone = slotBoxZone(slotBox)
  let frame: number | null = slot <= Slot.Feet ? (wounded ? Graphic.SlotBoxWounded : Graphic.SlotBoxNormal) : null
  if (slot === Slot.ActionHand && acting) frame = Graphic.SlotBoxActingHand
  if (frame !== null) {
    const border = slotBoxBorder(surface, zone)
    if (border) surface.blit(data.bitmap(frame), border, 0, 0, COLOR_DARKEST_GRAY)
  }
  drawIconInZone(surface, data, zone, icon)
}
