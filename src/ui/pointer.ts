import { Graphic, extraGraphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, crop } from '../data/graphicsDat.ts'
import type { Party } from '../dungeon/party.ts'
import { iconIndex } from '../items/items.ts'
import { bitmapToCanvas } from '../render/bitmap.ts'
import { POINTER_SHADOW_PALETTE } from './graphicsData.ts'
import type { ScreenPoint } from './input.ts'
import { STATUS_BOX_SPACING } from './statusPanel.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Pointer bitmaps use colour 12 (darkest grey) as transparency; hotspot is 0,0. */
const POINTER_TRANSPARENT = 12

/** F073: an object pointer's hotspot is the middle of the icon. */
const OBJECT_HOTSPOT = 8
/** F068: the shadow is offset by (2, 2), making an 18x18 pointer. */
const SHADOW_OFFSET = 2

/**
 * Port of F068_MOUSE_SetPointerToObject's pointer bitmap for an icon: a
 * black shadow 2 pixels down and right (G045), with the icon on top in its
 * own colours.
 */
function objectPointerBitmap(icon: number): IndexedBitmap {
  const local = icon & 31
  const bitmap = crop(graphic(Graphic.FirstObjectIcons + (icon >> 5)), (local & 15) * 16, (local >> 4) * 16, 16, 16)
  const size = 16 + SHADOW_OFFSET
  const pixels = new Uint8Array(size * size).fill(POINTER_TRANSPARENT)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const c = bitmap.pixels[y * 16 + x]
      if (c !== POINTER_TRANSPARENT) pixels[(y + SHADOW_OFFSET) * size + x + SHADOW_OFFSET] = POINTER_SHADOW_PALETTE[c]
    }
  }
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const c = bitmap.pixels[y * 16 + x]
      if (c !== POINTER_TRANSPARENT) pixels[y * size + x] = c
    }
  }
  return { width: size, height: size, pixels }
}

/**
 * Software mouse pointer drawn into the 320x200 back buffer, so it is
 * scaled and pixelated with the rest of the screen. With an object in the
 * leader's hand the pointer is that object (F068), in its own colours
 * everywhere. (The Atari ST original shows a cyan silhouette over the
 * dungeon view instead (F073, G044), because its hardware palette there is
 * the dungeon's; this renderer has no such constraint.)
 */
export class SoftwarePointer {
  private readonly hand = bitmapToCanvas(extraGraphic('hand_pointer'), { transparent: POINTER_TRANSPARENT })
  private readonly arrow = bitmapToCanvas(extraGraphic('arrow_pointer'), { transparent: POINTER_TRANSPARENT })
  private readonly objects = new Map<number, OffscreenCanvas>()

  draw(ctx: Ctx2D, point: ScreenPoint | null, party: Party): void {
    if (!point) return
    const held = party.leaderHandObject
    if (held) {
      ctx.drawImage(this.objectPointer(iconIndex(held)), point.x - OBJECT_HOTSPOT, point.y - OBJECT_HOTSPOT)
      return
    }
    ctx.drawImage(usesHand(point, party) ? this.hand : this.arrow, point.x, point.y)
  }

  private objectPointer(icon: number): OffscreenCanvas {
    let canvas = this.objects.get(icon)
    if (!canvas) {
      canvas = bitmapToCanvas(objectPointerBitmap(icon), { transparent: POINTER_TRANSPARENT })
      this.objects.set(icon, canvas)
    }
    return canvas
  }
}

/**
 * Pointer shape by screen area, from F073_MOUSE_BuildPointerScreenArea.
 * The arrow is used over:
 *   - the message area (y >= 169) and the right-hand menus (x >= 224);
 *   - the formation icons (x >= 274);
 *   - in a champion's status box, the name strip (y <= 6) and the whole left
 *     part if that champion's inventory is open.
 * Everywhere else (dungeon view, hands, bars, empty status boxes) gets the
 * hand. Object-in-hand pointers aren't implemented yet.
 */
function usesHand({ x, y }: ScreenPoint, party: Party): boolean {
  if (y >= 169 || x >= 274) return false
  if (y <= 28) {
    const index = Math.floor(x / STATUS_BOX_SPACING)
    if (index >= party.champions.length) return true
    if (x % STATUS_BOX_SPACING > 42) return true
    return index !== party.inventoryIndex && y > 6
  }
  return x < 224
}
