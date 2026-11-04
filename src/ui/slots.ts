import { Graphic, croppedGraphic, graphic } from '../data/graphics.ts'
import { iconIndex } from '../items/items.ts'
import { type Champion, Slot } from '../party/champion.ts'
import { bitmapToCanvas } from '../render/bitmap.ts'

/** C042..C048_GRAPHIC_OBJECT_ICONS: icon i is in sheet i >> 5, at column i & 15, row (i >> 4) & 1. */
const OBJECT_ICON_SHEET_COUNT = 7

/** C033..C035 slot boxes: the 18x18 DM blits from each 32-wide graphic. */
export const slotBox = (index: number) => croppedGraphic(index, 18, 18)

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Icon indices for empty slots (DEFS.H C204_ICON_EMPTY_BOX .. C212_ICON_READY_HAND). */
const ICON_EMPTY_BOX = 204
const ICON_NECK = 208
const ICON_READY_HAND = 212

let sheets: OffscreenCanvas[] | null = null
let frames: OffscreenCanvas[] | null = null

/**
 * F038_OBJECT_DrawIconInSlotBox: icon i is on sheet i >> 5 (graphics #42-#48),
 * 16 icons of 16x16 per row.
 */
export function drawObjectIcon(ctx: Ctx2D, icon: number, x: number, y: number): void {
  sheets ??= Array.from({ length: OBJECT_ICON_SHEET_COUNT }, (_, i) => bitmapToCanvas(graphic(Graphic.FirstObjectIcons + i)))
  const local = icon & 31
  ctx.drawImage(sheets[icon >> 5], (local & 15) * 16, (local >> 4) * 16, 16, 16, x, y, 16, 16)
}

/**
 * Port of F291_CHAMPION_DrawSlot: the icon of the object in the slot, or
 * the slot's empty icon, at (x, y). Body slots (hands to feet) get an 18x18
 * frame one pixel up and to the left: red if that body part is wounded,
 * highlighted for the acting hand. Their empty icon is the body-part
 * outline, + 1 when wounded.
 */
export function drawSlot(ctx: Ctx2D, champion: Champion, slot: number, x: number, y: number, acting = false): void {
  const item = champion.slots[slot]
  let icon = ICON_EMPTY_BOX
  if (slot <= Slot.Feet) {
    const wounded = (champion.wounds & (1 << slot)) !== 0
    icon = ICON_READY_HAND + slot * 2 + (wounded ? 1 : 0)
    frames ??= [Graphic.SlotBoxNormal, Graphic.SlotBoxWounded, Graphic.SlotBoxActingHand].map((g) => bitmapToCanvas(slotBox(g)))
    const frame = acting && slot === Slot.ActionHand ? frames[2] : wounded ? frames[1] : frames[0]
    ctx.drawImage(frame, x - 1, y - 1)
  } else if (slot >= Slot.Neck && slot <= Slot.BackpackLine1_1) {
    icon = ICON_NECK + (slot - Slot.Neck)
  }
  drawObjectIcon(ctx, item ? iconIndex(item) : icon, x, y)
}
