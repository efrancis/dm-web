/**
 * Reader for the GRAPHICS.DAT container and its bitmap format.
 *
 * Layout (MEMORY.C F477/F467/F479):
 *
 *   Atari ST / Amiga 2.x: big-endian word graphic count N, then N compressed
 *     byte counts, then N decompressed byte counts, then the graphics back to
 *     back.
 *   Amiga 3.x: word 0x8001 (bit 15 = new format, low bits = format 1), word
 *     N, the two count tables, then N (width, height) word pairs, then the
 *     graphics.
 *
 * The counts are equal for every graphic in both (no LZW layer); bitmaps use
 * the run-length format expanded by F466 below.
 */

/** A decoded 4-bit-per-pixel bitmap: one palette index (0-15) per byte. */
export interface IndexedBitmap {
  readonly width: number
  readonly height: number
  readonly pixels: Uint8Array
}

export class GraphicsDat {
  readonly count: number
  /** 0 = old header (ST, Amiga 2.x), 1 = 3.x header with a width/height table. */
  readonly format: number
  private readonly data: Uint8Array
  private readonly offsets: number[] = []
  private readonly sizes: number[] = []
  private readonly dimensions: { width: number; height: number }[] = []

  constructor(data: Uint8Array) {
    this.data = data
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    let pos = 0
    const first = view.getUint16(0)
    this.format = first & 0x8000 ? first & 0x7fff : 0
    if (first & 0x8000) {
      if (this.format !== 1) throw new Error(`Unknown GRAPHICS.DAT format ${this.format}`)
      pos = 2
    }
    this.count = view.getUint16(pos)
    pos += 2
    const tables = pos
    let offset = tables + this.count * (this.format === 1 ? 8 : 4)
    for (let i = 0; i < this.count; i++) {
      const compressed = view.getUint16(tables + i * 2)
      const decompressed = view.getUint16(tables + (this.count + i) * 2)
      if (compressed !== decompressed) throw new Error(`Graphic #${i} is LZW-compressed; not supported`)
      this.offsets.push(offset)
      this.sizes.push(compressed)
      if (this.format === 1) {
        const o = tables + this.count * 4 + i * 4
        this.dimensions.push({ width: view.getUint16(o), height: view.getUint16(o + 2) })
      }
      offset += compressed
    }
    if (offset !== data.length) throw new Error(`GRAPHICS.DAT is ${data.length} bytes, header describes ${offset}`)
  }

  /** Width and height from the 3.x header table (G2005), or null for the old format. */
  size(index: number): { width: number; height: number } | null {
    return this.dimensions[index] ?? null
  }

  /** Raw bytes of graphic `index`. */
  raw(index: number): Uint8Array {
    return this.data.subarray(this.offsets[index], this.offsets[index] + this.sizes[index])
  }

  /** Decode bitmap graphic `index` (F490 + F466). */
  bitmap(index: number): IndexedBitmap {
    return expandGraphic(this.raw(index), this.format === 1)
  }
}

/**
 * Port of F466_EXPAND_GraphicToBitmap. The graphic starts with its width and
 * height (big-endian words); rows are padded to a multiple of 16 pixels.
 * Commands:
 *
 *   0nnn cccc            n = 0: one pixel of colour c; else n + 1 pixels
 *   1x0y cccc N [N2]     run of N + 1 pixels of colour c
 *   1x11 cccc N [N2]     copy N + 1 pixels from the row above, then one
 *                        pixel of colour c
 *   1x01 cccc N [N2]     N + 1 literal pixels, two per byte (high nibble
 *                        first); if the count is odd the first pixel is c
 *
 * Bit 6 (x) set means the count is 16 bits (N, N2) rather than 8.
 *
 * Amiga 3.x additions: leading 0xFF81 words before the width are skipped,
 * and 1x10 is no longer a colour run but skips pixels, leaving them as they
 * were in the destination (filled with `skipColor` here): s = (x << 4) |
 * cccc; s < 0x1D skips s + 1 pixels, 0x1D skips N + 1, 0x1E skips 0x100 + N
 * + 1, 0x1F skips (N << 8 | N2) + 1. The ST file never contains 0xFF81 and
 * `amiga3` must be false for it, since there 1x10 is a run. 3.x rows are
 * not padded to a multiple of 16 pixels.
 * Returns the bitmap cropped to its declared width.
 */
export function expandGraphic(g: Uint8Array, amiga3 = false, skipColor = 0): IndexedBitmap {
  let i = 0
  if (amiga3) while (g[i] === 0xff && g[i + 1] === 0x81) i += 2
  const width = (g[i] << 8) | g[i + 1]
  const height = (g[i + 2] << 8) | g[i + 3]
  // ST rows are padded to 16 pixels; 3.x rows are exactly `width` pixels (F466 tracks x against the real width).
  const stride = amiga3 ? width : (width + 15) & ~15
  const total = stride * height
  const out = new Uint8Array(total)
  let p = 0
  i += 4
  const put = (c: number) => {
    if (p < total) out[p] = c
    p++
  }

  while (p < total && i < g.length) {
    const cmd = g[i++]
    const color = cmd & 0x0f
    if (cmd < 0x80) {
      const n = cmd >> 4
      for (let k = n === 0 ? 1 : n + 1; k > 0; k--) put(color)
      continue
    }
    if (amiga3 && (cmd & 0x30) === 0x20) {
      const s = ((cmd & 0x40) >> 2) | color
      let skip = s
      if (s === 0x1d) skip = g[i++]
      else if (s === 0x1e) skip = 0x100 | g[i++]
      else if (s === 0x1f) {
        skip = (g[i] << 8) | g[i + 1]
        i += 2
      }
      for (skip++; skip > 0; skip--) put(skipColor)
      continue
    }
    let count = g[i++]
    if (cmd & 0x40) count = (count << 8) | g[i++]
    count++
    if (!(cmd & 0x10)) {
      for (; count > 0; count--) put(color)
    } else if (cmd & 0x20) {
      for (; count > 0; count--) put(p >= stride ? out[p - stride] : 0)
      put(color)
    } else {
      if (count & 1) put(color)
      for (let k = count >> 1; k > 0; k--) {
        put(g[i] >> 4)
        put(g[i] & 0x0f)
        i++
      }
    }
  }
  if (p !== total) throw new Error(`Bitmap expanded to ${p} pixels, expected ${total}`)
  return crop({ width: stride, height, pixels: out }, 0, 0, width, height)
}

/**
 * Decode an uncompressed ST 4-plane bitmap (as stored in graphic #562 for
 * the mouse pointers): each 16-pixel unit is 4 big-endian words, one per
 * bitplane, leftmost pixel in bit 15.
 */
export function decodePlanar(bytes: Uint8Array, width: number, height: number): IndexedBitmap {
  const pixels = new Uint8Array(width * height)
  const units = width / 16
  for (let y = 0; y < height; y++) {
    for (let u = 0; u < units; u++) {
      const o = (y * units + u) * 8
      for (let bit = 0; bit < 16; bit++) {
        let c = 0
        for (let plane = 0; plane < 4; plane++) {
          const word = (bytes[o + plane * 2] << 8) | bytes[o + plane * 2 + 1]
          c |= ((word >> (15 - bit)) & 1) << plane
        }
        pixels[y * width + u * 16 + bit] = c
      }
    }
  }
  return { width, height, pixels }
}

export function crop(bmp: IndexedBitmap, x: number, y: number, width: number, height: number): IndexedBitmap {
  const pixels = new Uint8Array(width * height)
  for (let row = 0; row < height; row++) {
    const src = (y + row) * bmp.width + x
    pixels.set(bmp.pixels.subarray(src, src + width), row * width)
  }
  return { width, height, pixels }
}

/**
 * Port of F129_VIDEO_BlitShrinkWithPaletteChanges: nearest-neighbour resize
 * sampling at the centre of each destination pixel (DM's 16.16 fixed-point
 * stepper starts half a step in), optionally remapping palette indices.
 */
export function shrinkBitmap(bmp: IndexedBitmap, width: number, height: number, paletteChanges?: readonly number[]): IndexedBitmap {
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const sy = Math.floor(((2 * y + 1) * bmp.height) / (2 * height))
    for (let x = 0; x < width; x++) {
      const sx = Math.floor(((2 * x + 1) * bmp.width) / (2 * width))
      const c = bmp.pixels[sy * bmp.width + sx]
      pixels[y * width + x] = paletteChanges ? paletteChanges[c] : c
    }
  }
  return { width, height, pixels }
}

/** F099/F130: mirror left to right. */
export function flipHorizontal(bmp: IndexedBitmap): IndexedBitmap {
  const pixels = new Uint8Array(bmp.pixels.length)
  for (let y = 0; y < bmp.height; y++) {
    for (let x = 0; x < bmp.width; x++) pixels[y * bmp.width + x] = bmp.pixels[y * bmp.width + bmp.width - 1 - x]
  }
  return { width: bmp.width, height: bmp.height, pixels }
}
