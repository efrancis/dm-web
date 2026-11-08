import type { A36MData } from '../data/a36m.ts'
import type { IndexedBitmap } from '../data/graphicsDat.ts'
import { ARROW_POINTER, HAND_POINTER, INVISIBILITY_PALETTE_CHANGES, POINTER_PALETTE, POINTER_SCREEN_REGIONS } from '../data/tables.ts'
import type { Party } from '../dungeon/party.ts'
import { iconIndex } from '../items/items.ts'
import { amigaRgb } from '../render/surface.ts'
import type { ScreenPoint } from './input.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** C0_POINTER_ARROW, C1_POINTER_HAND, C2_POINTER_OBJECT_ICON. */
const PointerType = { Arrow: 0, Hand: 1, Object: 2 } as const
type PointerType = (typeof PointerType)[keyof typeof PointerType]

/** G3115: each pointer's hot spot; an object's is the middle of its 18 x 18 bitmap (icon and shadow); a champion icon's (10, 7) of 21 x 16. */
const OBJECT_HOTSPOT = 8
const CHAMPION_ICON_HOTSPOT = { x: 10, y: 7 } as const
/** C028_GRAPHIC_CHAMPION_ICONS: one 19 x 14 arrow per view-relative facing. */
const GRAPHIC_CHAMPION_ICONS = 28
const CHAMPION_ICON_WIDTH = 19
const CHAMPION_ICON_HEIGHT = 14
/** G2185 / G2186: the shadow's offset. */
const SHADOW_OFFSET = 2
/** Sprite colour 0 is transparent; the pointer bitmaps use colour 12 (black in G3197) for black. */
const TRANSPARENT = 0
const COLOR_DARKEST_GRAY = 12
const POINTER_RGB = amigaRgb(POINTER_PALETTE)

/** F1036_Mouse1's planar sprite image: `bytes` holds 4 bit planes of `height` rows of 2 words. */
function decodeSprite(bytes: readonly number[], width = 32, height = 18): IndexedBitmap {
  const rowBytes = width / 8
  const planeBytes = rowBytes * height
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let color = 0
      for (let plane = 0; plane < 4; plane++) color |= ((bytes[plane * planeBytes + y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1) << plane
      pixels[y * width + x] = color
    }
  }
  return { width, height, pixels }
}

/**
 * F0068_MOUSE_SetPointerToObject (F1037_Mouse2): the object's icon over a
 * black shadow 2 pixels down and right (G0045), with colours 0 and 12
 * swapped (G3101) so the background is the sprite's transparent colour 0
 * and black is colour 12.
 */
function objectPointerBitmap(icon: IndexedBitmap): IndexedBitmap {
  const size = icon.width + SHADOW_OFFSET
  const pixels = new Uint8Array(size * size).fill(COLOR_DARKEST_GRAY)
  for (const offset of [SHADOW_OFFSET, 0]) {
    for (let y = 0; y < icon.height; y++) {
      for (let x = 0; x < icon.width; x++) {
        const c = icon.pixels[y * icon.width + x]
        if (c !== COLOR_DARKEST_GRAY) pixels[(y + offset) * size + x + offset] = offset ? 0 : c
      }
    }
  }
  for (let i = 0; i < pixels.length; i++) pixels[i] = pixels[i] === 0 ? COLOR_DARKEST_GRAY : pixels[i] === COLOR_DARKEST_GRAY ? 0 : pixels[i]
  return { width: size, height: size, pixels }
}

/**
 * F0070 / F1037_Mouse2 with transparent colour 0: the champion's icon
 * (F0622: their colour, the arrow of their facing) over its shadow 2
 * pixels down and right (G3100), colours 0 and 12 swapped (G3101).
 */
function championIconPointerBitmap(arrows: IndexedBitmap, color: number, facing: number, invisible: boolean): IndexedBitmap {
  const w = CHAMPION_ICON_WIDTH
  const h = CHAMPION_ICON_HEIGHT
  const icon = new Uint8Array(w * h).fill(color)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = arrows.pixels[y * arrows.width + facing * w + x]
      if (c !== COLOR_DARKEST_GRAY) icon[y * w + x] = c
    }
  }
  // F0622: an invisible party's icon has its palette changes (G2362).
  if (invisible) for (let i = 0; i < icon.length; i++) icon[i] = INVISIBILITY_PALETTE_CHANGES[icon[i]]
  const width = w + SHADOW_OFFSET
  const height = h + SHADOW_OFFSET
  const pixels = new Uint8Array(width * height).fill(COLOR_DARKEST_GRAY)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = icon[y * w + x]
      if (c !== 0 && c !== COLOR_DARKEST_GRAY) pixels[(y + SHADOW_OFFSET) * width + x + SHADOW_OFFSET] = 0
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = icon[y * w + x]
      if (c !== 0) pixels[y * width + x] = c
    }
  }
  for (let i = 0; i < pixels.length; i++) pixels[i] = pixels[i] === 0 ? COLOR_DARKEST_GRAY : pixels[i] === COLOR_DARKEST_GRAY ? 0 : pixels[i]
  return { width, height, pixels }
}

function toCanvas(bitmap: IndexedBitmap): OffscreenCanvas {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(bitmap.width, bitmap.height)
  bitmap.pixels.forEach((c, i) => {
    if (c === TRANSPARENT) return
    const rgb = POINTER_RGB[c]
    image.data.set([rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff, 255], i * 4)
  })
  ctx.putImageData(image, 0, 0)
  return canvas
}

/**
 * The mouse pointer, drawn over the screen with its own palette (on the
 * Amiga it is a set of hardware sprites using colours 16-31). The arrow,
 * the hand, or the object in the leader's hand, by screen area (F1039).
 */
export class SoftwarePointer {
  private readonly data: A36MData
  private readonly arrow = toCanvas(decodeSprite(ARROW_POINTER))
  private readonly hand = toCanvas(decodeSprite(HAND_POINTER))
  private readonly objects = new Map<number, OffscreenCanvas>()
  private readonly championIcons = new Map<string, OffscreenCanvas>()

  constructor(data: A36MData) {
    this.data = data
  }

  /**
   * `carriedChampion`: a champion icon on the pointer (C3_POINTER_CHAMPION_ICON,
   * F0070), in their colour and facing (view-relative); it replaces any other pointer.
   */
  draw(ctx: Ctx2D, point: ScreenPoint | null, party: Party, carriedChampion: { color: number; facing: number; invisible: boolean } | null = null): void {
    if (!point) return
    if (carriedChampion) {
      const key = `${carriedChampion.color},${carriedChampion.facing},${carriedChampion.invisible}`
      let canvas = this.championIcons.get(key)
      if (!canvas) {
        canvas = toCanvas(championIconPointerBitmap(this.data.bitmap(GRAPHIC_CHAMPION_ICONS), carriedChampion.color, carriedChampion.facing, carriedChampion.invisible))
        this.championIcons.set(key, canvas)
      }
      ctx.drawImage(canvas, point.x - CHAMPION_ICON_HOTSPOT.x, point.y - CHAMPION_ICON_HOTSPOT.y)
      return
    }
    const held = party.leaderHandObject
    const type = pointerType(point, party, held !== null)
    if (type === PointerType.Object) ctx.drawImage(this.objectPointer(iconIndex(held!)), point.x - OBJECT_HOTSPOT, point.y - OBJECT_HOTSPOT)
    else ctx.drawImage(type === PointerType.Hand ? this.hand : this.arrow, point.x, point.y)
  }

  private objectPointer(icon: number): OffscreenCanvas {
    let canvas = this.objects.get(icon)
    if (!canvas) {
      canvas = toCanvas(objectPointerBitmap(this.data.objectIcon(icon)))
      this.objects.set(icon, canvas)
    }
    return canvas
  }
}

/**
 * F1039's choice from G2052_as_MousePointerScreenRegions: each region's
 * pointer, the object instead of the hand when one is held. Over a living
 * champion's status box the arrow replaces the hand on the name strip, or
 * anywhere while that champion's inventory is open.
 */
function pointerType({ x, y }: ScreenPoint, party: Party, holding: boolean): PointerType {
  const handOrObject = holding ? PointerType.Object : PointerType.Hand
  for (const [rx, ry, width, height, type, ordinal] of POINTER_SCREEN_REGIONS) {
    if (x < rx || x >= rx + width || y < ry || y >= ry + height) continue
    if (!ordinal) return type === PointerType.Hand ? handOrObject : PointerType.Arrow
    const index = (ordinal & 7) - 1
    const champion = party.champions[index]
    if (champion?.currentHealth && (index === party.inventoryIndex || ordinal >> 3)) return PointerType.Arrow
    return handOrObject
  }
  return PointerType.Arrow
}
