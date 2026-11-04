/**
 * The Amiga 3.x screen layout (COORD.C), which replaces the hardcoded frame
 * and box tables of the ST version: every place the game draws or tests the
 * mouse is a numbered zone, defined by graphic #696 (C696_GRAPHIC_LAYOUT).
 *
 * Graphic #696 (F639_LoadLayoutRanges): word 0xFC0D, word range count R,
 * R (first, last) zone index pairs, then for each range one 8-byte
 * LAYOUT_RECORD per zone: RecordType, ParentRecordIndex, Data1, Data2
 * (big-endian words, the last three signed).
 *
 * Record types:
 *   0-8    a point (Data1, Data2) in the parent, where the drawn bitmap is
 *          anchored by its 0 centre, 1 top left, 2 top right, 3 bottom
 *          right, 4 bottom left, 5 top centre, 6 right centre, 7 bottom
 *          centre, 8 left centre.
 *   9      a box of size Data1 x Data2. Child points are positioned inside
 *          it and drawing is clipped to it. Not drawable itself.
 *   10-18  like 0-8, but the point is the parent's own anchor point 0-8
 *          (relative to the box the parent sits in), offset by (Data1,
 *          Data2).
 * Parent 0 means the record is relative to the screen.
 */

export interface LayoutRecord {
  readonly type: number
  readonly parent: number
  readonly data1: number
  readonly data2: number
}

/** A resolved, clipped screen rectangle, plus the offset into the bitmap of its visible part. */
export interface ResolvedZone {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** Pixels clipped off the bitmap's left / top edge. */
  readonly sourceX: number
  readonly sourceY: number
}

/** Zone index bit: (x, y) passed to resolve() are an offset to add to the anchor point (G2154/G2155 shifts). */
export const ZONE_SHIFT = 0x8000

const LAYOUT_SIGNATURE = 0xfc0d

export class ZoneLayout {
  /** Ranges in file order, as F634 searches them. */
  private readonly ranges: { first: number; last: number; records: LayoutRecord[] }[] = []

  constructor(bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (view.getUint16(0) !== LAYOUT_SIGNATURE) throw new Error('Not a layout graphic (expected 0xFC0D)')
    const rangeCount = view.getUint16(2)
    let pos = 4 + rangeCount * 4
    for (let r = 0; r < rangeCount; r++) {
      const first = view.getInt16(4 + r * 4)
      const last = view.getInt16(6 + r * 4)
      const records: LayoutRecord[] = []
      for (let zone = first; zone <= last; zone++, pos += 8) {
        records.push({ type: view.getUint16(pos), parent: view.getInt16(pos + 2), data1: view.getInt16(pos + 4), data2: view.getInt16(pos + 6) })
      }
      this.ranges.push({ first, last, records })
    }
    if (pos > bytes.length) throw new Error('Layout graphic truncated')
  }

  /** F634_GetLayoutRecord: undefined for index 0 or an index in no range. */
  record(index: number): LayoutRecord | undefined {
    if (!index) return undefined
    for (const range of this.ranges) {
      if (range.first <= index && index <= range.last) return range.records[index - range.first]
    }
    return undefined
  }

  /** Every zone index defined in the layout. */
  *indices(): Generator<number> {
    for (const range of this.ranges) for (let i = range.first; i <= range.last; i++) yield i
  }

  /**
   * Port of F635: place a `bitmapWidth` x `bitmapHeight` bitmap in zone
   * `zoneIndex` and clip it to the zone's enclosing boxes. A non-zero
   * `width` / `height` overrides the bitmap's size; with ZONE_SHIFT in the
   * index they are instead added to the anchor point. Returns null when the
   * zone is undefined, is a box (type 9) or is clipped away entirely.
   */
  resolve(zoneIndex: number, bitmapWidth: number, bitmapHeight: number, width = 0, height = 0): ResolvedZone | null {
    if (zoneIndex === -1 || zoneIndex === 0xffff) return null
    const shift = zoneIndex & ZONE_SHIFT
    let record = this.record(zoneIndex & ~ZONE_SHIFT)
    if (!record) return null

    // Visible area, narrowed by each enclosing box (starts as 20000 x 20000 at 0, 0).
    let clipX = 0
    let clipY = 0
    let clipWidth = 20000
    let clipHeight = 20000
    const clipTo = (left: number, top: number, boxWidth: number, boxHeight: number, add: boolean) => {
      if (add) {
        clipX += left
        clipY += top
      }
      if (clipX < left) clipX = left
      if (clipX + clipWidth - 1 >= boxWidth + left) clipWidth = boxWidth - clipX + left
      if (clipY < top) clipY = top
      if (clipY + clipHeight - 1 >= boxHeight + top) clipHeight = boxHeight - clipY + top
    }

    let anchor = record.type
    let pointX: number
    let pointY: number
    if (anchor <= 8) {
      pointX = record.data1
      pointY = record.data2
    } else {
      if (anchor === 9) return null
      anchor -= 10
      pointX = 0
      pointY = 0
    }
    if (shift) {
      pointX += width
      pointY += height
      width = 0
      height = 0
    }

    let pendingOrigin = false
    while (record.parent) {
      if (record.type >= 10 && record.type <= 18) {
        // Relative to the parent point's anchor: find where the parent sits in its own box.
        const parent = this.record(record.parent)
        if (!parent) break
        const box = this.record(parent.parent)
        if (!box) break
        let x = parent.data1
        let y = parent.data2
        switch (parent.type) {
          case 0: x -= (box.data1 + 1) >> 1; y -= (box.data2 + 1) >> 1; break
          case 5: x -= (box.data1 + 1) >> 1; break
          case 3: x -= box.data1 - 1; y -= box.data2 - 1; break
          case 2: x -= box.data1 - 1; break
          case 6: x -= box.data1 - 1; y -= (box.data2 + 1) >> 1; break
          case 8: y -= (box.data2 + 1) >> 1; break
          case 7: x -= (box.data1 + 1) >> 1; y -= box.data2 - 1; break
          case 4: y -= box.data2 - 1; break
          case 1: break
          default: return null
        }
        clipTo(x, y, box.data1, box.data2, true)
        switch (record.type) {
          case 10: x += (box.data1 + 1) >> 1; y += (box.data2 + 1) >> 1; break
          case 15: x += (box.data1 + 1) >> 1; break
          case 13: x += box.data1 - 1; y += box.data2 - 1; break
          case 12: x += box.data1 - 1; break
          case 16: x += box.data1 - 1; y += (box.data2 + 1) >> 1; break
          case 18: y += (box.data2 + 1) >> 1; break
          case 17: x += (box.data1 + 1) >> 1; y += box.data2 - 1; break
          case 14: y += box.data2 - 1; break
          case 11: break
          default: return null
        }
        pointX += x + record.data1
        pointY += y + record.data2
        record = box
      } else {
        const parent = this.record(record.parent)
        if (!parent) break
        let x = parent.data1
        let y = parent.data2
        if (parent.type === 1) {
          pointX += x
          pointY += y
          clipX += x
          clipY += y
        } else if (parent.type === 9) {
          // Top left of the parent box, given that `record` (its anchor point) is at (Data1, Data2).
          const w = x
          const h = y
          switch (record.type) {
            case 0: x = record.data1 - ((w + 1) >> 1); y = record.data2 - ((h + 1) >> 1); break
            case 1: x = record.data1; y = record.data2; break
            case 2: x = record.data1 - (w - 1); y = record.data2; break
            case 3: x = record.data1 - (w - 1); y = record.data2 - (h - 1); break
            case 4: x = record.data1; y = record.data2 - (h - 1); break
            case 5: x = record.data1 - ((w + 1) >> 1); y = record.data2; break
            case 6: x = record.data1 - (w - 1); y = record.data2 - ((h + 1) >> 1); break
            case 7: x = record.data1 - ((w + 1) >> 1); y = record.data2 - (h - 1); break
            case 8: x = record.data1; y = record.data2 - ((h + 1) >> 1); break
          }
          // After a point-in-point chain, the box's origin is added to both the point and the clip area.
          clipTo(x, y, w, h, pendingOrigin)
          if (pendingOrigin) {
            pendingOrigin = false
            pointX += x
            pointY += y
          }
        } else if (parent.type <= 8) {
          pendingOrigin = true
        }
        record = parent
      }
    }

    const w = width || bitmapWidth
    const h = height || bitmapHeight
    let left: number
    let top: number
    switch (anchor) {
      case 0: left = pointX - ((w + 1) >> 1); top = pointY - ((h + 1) >> 1); break
      case 1: left = pointX; top = pointY; break
      case 2: left = pointX - (w - 1); top = pointY; break
      case 3: left = pointX - (w - 1); top = pointY - (h - 1); break
      case 4: left = pointX; top = pointY - (h - 1); break
      case 5: left = pointX - ((w + 1) >> 1); top = pointY; break
      case 6: left = pointX - (w - 1); top = pointY - ((h + 1) >> 1); break
      case 7: left = pointX - ((w + 1) >> 1); top = pointY - (h - 1); break
      case 8: left = pointX; top = pointY - ((h + 1) >> 1); break
      default: return null
    }

    const dx = clipX - left
    const dy = clipY - top
    let sourceX = 0
    let sourceY = 0
    let outWidth: number
    let outHeight: number
    if (dx <= 0) {
      outWidth = Math.min(w, clipWidth + dx)
    } else {
      sourceX = dx
      left = clipX
      outWidth = Math.min(w - dx, clipWidth)
    }
    if (dy <= 0) {
      outHeight = Math.min(h, clipHeight + dy)
    } else {
      sourceY = dy
      top = clipY
      outHeight = Math.min(h - dy, clipHeight)
    }
    if (outWidth <= 0 || outHeight <= 0) return null
    return { x: left, y: top, width: outWidth, height: outHeight, sourceX, sourceY }
  }

  /**
   * F637/F638: the zone sized like the box it sits in (scaled by
   * `scaleX` / `scaleY` in 1/10000ths). Used for UI areas and mouse boxes.
   */
  zone(zoneIndex: number, scaleX = 10000, scaleY = 10000): ResolvedZone | null {
    const record = this.record(zoneIndex)
    if (!record || !record.parent) return null
    const box = this.record(record.parent)
    if (!box || box.type !== 9) return null
    const width = scaleX === 10000 ? box.data1 : Math.trunc((box.data1 * scaleX) / 10000)
    const height = scaleY === 10000 ? box.data2 : Math.trunc((box.data2 * scaleY) / 10000)
    if (width <= 0 || height <= 0) return null
    return this.resolve(zoneIndex, 0, 0, width, height)
  }

  /** F629: is (x, y) inside zone `zoneIndex`? */
  contains(zoneIndex: number, x: number, y: number): boolean {
    const z = this.zone(zoneIndex)
    return !!z && x >= z.x && x < z.x + z.width && y >= z.y && y < z.y + z.height
  }

  /** F636: top left of the zone for a 1 x 1 bitmap (text positions). */
  topLeft(zoneIndex: number): { x: number; y: number } | null {
    const z = this.resolve(zoneIndex, 0, 0, 1, 1)
    return z && { x: z.x, y: z.y }
  }
}
