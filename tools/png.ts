/** Minimal PNG writer for the dump tools: 8-bit indexed, one filter byte (0) per row. Node 22.2+ (zlib.crc32). */

import { crc32, deflateSync } from 'node:zlib'
import type { IndexedBitmap } from '../src/data/graphicsDat.ts'

export type Rgb = readonly [number, number, number]

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** `transparent`: palette indices written as fully transparent (tRNS chunk); their PLTE colour stays. */
export function encodePng(bmp: IndexedBitmap, palette: readonly Rgb[], transparent: readonly number[] = []): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(bmp.width, 0)
  header.writeUInt32BE(bmp.height, 4)
  header[8] = 8 // bit depth
  header[9] = 3 // indexed colour
  const plte = Buffer.from(palette.flat())
  const raw = Buffer.alloc((bmp.width + 1) * bmp.height)
  for (let y = 0; y < bmp.height; y++) raw.set(bmp.pixels.subarray(y * bmp.width, (y + 1) * bmp.width), y * (bmp.width + 1) + 1)
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const chunks = [chunk('IHDR', header), chunk('PLTE', plte)]
  if (transparent.length) {
    const alpha = Buffer.alloc(Math.max(...transparent) + 1, 255)
    for (const index of transparent) alpha[index] = 0
    chunks.push(chunk('tRNS', alpha))
  }
  return Buffer.concat([signature, ...chunks, chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())])
}
