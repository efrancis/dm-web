/**
 * A small PNG decoder for the graphics in public/a36m/graphics. The
 * browser's own decoders only give colours; the game draws with palette
 * indices, so indexed PNGs are read here, keeping each pixel's index.
 * Truecolour and greyscale PNGs (an image editor's or an upscaler's output)
 * are read too, as RGBA. Not supported: interlacing, 16-bit channels.
 */

/** An indexed PNG: one palette index per pixel, PLTE as RGB triples, tRNS alpha per index (255 if absent). */
export interface IndexedPng {
  readonly kind: 'indexed'
  readonly width: number
  readonly height: number
  readonly indices: Uint8Array
  readonly palette: Uint8Array
  readonly alpha: Uint8Array
}

/** Any other PNG: 4 bytes (R, G, B, A) per pixel. */
export interface RgbaPng {
  readonly kind: 'rgba'
  readonly width: number
  readonly height: number
  readonly rgba: Uint8Array
}

export type DecodedPng = IndexedPng | RgbaPng

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const GREYSCALE = 0
const TRUECOLOUR = 2
const INDEXED = 3
const GREYSCALE_ALPHA = 4
const TRUECOLOUR_ALPHA = 6
const CHANNELS: Record<number, number> = { [GREYSCALE]: 1, [TRUECOLOUR]: 3, [INDEXED]: 1, [GREYSCALE_ALPHA]: 2, [TRUECOLOUR_ALPHA]: 4 }

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Undo the per-row filters (none, sub, up, average, Paeth) in place; returns the rows without their filter bytes. */
function unfilter(data: Uint8Array, rowBytes: number, height: number, bpp: number): Uint8Array {
  const out = new Uint8Array(rowBytes * height)
  for (let y = 0; y < height; y++) {
    const filter = data[y * (rowBytes + 1)]
    const src = y * (rowBytes + 1) + 1
    const row = y * rowBytes
    const prior = row - rowBytes
    for (let x = 0; x < rowBytes; x++) {
      const a = x >= bpp ? out[row + x - bpp] : 0
      const b = y ? out[prior + x] : 0
      const c = x >= bpp && y ? out[prior + x - bpp] : 0
      let v = data[src + x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (filter !== 0) throw new Error(`PNG row filter ${filter}`)
      out[row + x] = v
    }
  }
  return out
}

export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  if (SIGNATURE.some((b, i) => bytes[i] !== b)) throw new Error('Not a PNG')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let palette: Uint8Array = new Uint8Array()
  let transparency: Uint8Array = new Uint8Array()
  const idat: Uint8Array[] = []
  for (let o = 8; o < bytes.length; ) {
    const length = view.getUint32(o)
    const type = String.fromCharCode(...bytes.subarray(o + 4, o + 8))
    const body = bytes.subarray(o + 8, o + 8 + length)
    if (type === 'IHDR') {
      width = view.getUint32(o + 8)
      height = view.getUint32(o + 12)
      bitDepth = body[8]
      colorType = body[9]
      if (body[12]) throw new Error('Interlaced PNGs are not supported')
    } else if (type === 'PLTE') palette = body
    else if (type === 'tRNS') transparency = body
    else if (type === 'IDAT') idat.push(body)
    else if (type === 'IEND') break
    o += length + 12
  }
  const channels = CHANNELS[colorType]
  if (!channels || bitDepth > 8 || (bitDepth < 8 && channels > 1)) throw new Error(`PNG colour type ${colorType} at ${bitDepth} bits is not supported`)
  const compressed = new Uint8Array(idat.reduce((n, d) => n + d.length, 0))
  idat.reduce((o, d) => (compressed.set(d, o), o + d.length), 0)
  const rowBytes = Math.ceil((width * channels * bitDepth) / 8)
  const rows = unfilter(await inflate(compressed), rowBytes, height, Math.max(1, (channels * bitDepth) >> 3))

  // One sample per pixel for 1-, 2- and 4-bit images (indexed or grey).
  const sample = (x: number, y: number, channel = 0): number => {
    if (bitDepth === 8) return rows[y * rowBytes + x * channels + channel]
    const bit = x * bitDepth
    return (rows[y * rowBytes + (bit >> 3)] >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1)
  }

  if (colorType === INDEXED) {
    const indices = new Uint8Array(width * height)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) indices[y * width + x] = sample(x, y)
    const alpha = new Uint8Array(256).fill(255)
    alpha.set(transparency.subarray(0, 256))
    return { kind: 'indexed', width, height, indices, palette, alpha }
  }

  const rgba = new Uint8Array(width * height * 4)
  const greyScale = 255 / ((1 << bitDepth) - 1)
  // tRNS for grey or truecolour: the one fully transparent colour, a 16-bit word per channel.
  const transparentKey = transparency.length >= 2 ? Array.from({ length: transparency.length >> 1 }, (_, i) => (transparency[i * 2] << 8) | transparency[i * 2 + 1]) : null
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4
      if (colorType === GREYSCALE || colorType === GREYSCALE_ALPHA) {
        const v = sample(x, y)
        rgba[p] = rgba[p + 1] = rgba[p + 2] = Math.round(v * greyScale)
        rgba[p + 3] = colorType === GREYSCALE_ALPHA ? sample(x, y, 1) : transparentKey && transparentKey[0] === v ? 0 : 255
      } else {
        const r = sample(x, y, 0)
        const g = sample(x, y, 1)
        const b = sample(x, y, 2)
        rgba[p] = r
        rgba[p + 1] = g
        rgba[p + 2] = b
        rgba[p + 3] = colorType === TRUECOLOUR_ALPHA ? sample(x, y, 3) : transparentKey && transparentKey[0] === r && transparentKey[1] === g && transparentKey[2] === b ? 0 : 255
      }
    }
  }
  return { kind: 'rgba', width, height, rgba }
}
