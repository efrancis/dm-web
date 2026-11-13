/**
 * Reader for the Amiga 3.6 DUNGEON.DAT (compressed, see
 * decompressDungeonDat), big-endian, after
 * F0434_STARTEND_IsLoadDungeonSuccessful_CPSC (LOADSAVE.C). Decompressed, the
 * file is the dungeon's memory image, read in this order:
 *
 *   DUNGEON_HEADER                      44 bytes (MapCount is followed by a pad byte)
 *   MAP[MapCount]                       16 bytes each
 *   ColumnsCumulativeSquareThingCount   one word per map column, all maps
 *   SquareFirstThings                   one THING per square that has a thing list
 *   TextData                            TextDataWordCount words of 5-bit codes
 *   Thing data, types 0..15             ThingCount[type] records of THING_DATA_BYTES[type]
 *   RawMapData                          per map: squares (column-major), then its
 *                                       creature types, wall, floor and door ornament indices
 *   Checksum                            16-bit sum of every byte above
 *
 * Bit fields are allocated from the least significant bit up, so
 * `struct { Level:6; Width:5; Height:5 }` reads as Level = bits 0-5.
 *
 * parseDungeonDat() decodes the whole file as it is; buildDungeon() turns
 * its first maps into the game's Dungeon, with the party's starting
 * square, the creature groups and the Hall of Champions mirrors.
 */

import type { CreatureType } from '../creatures/creatureInfo.ts'
import type { Behavior } from '../creatures/groups.ts'
import { FloorItems, type Item, ThingType } from '../items/items.ts'
import { DOOR_INFO, ESCAPE_CHARACTERS, INSCRIPTION_ESCAPE_STRINGS, MESSAGE_ESCAPE_STRINGS } from '../data/tables.ts'
import type { Door } from './doors.ts'
import { type Dungeon, type DungeonMap, Element, type FloorText, type Inscription, SquareMask, type Stairs, type Teleporter, squareKey } from './mockMap.ts'
import type { Direction } from './party.ts'
import { type Effect, type Sensor, SensorType } from './sensors.ts'

/** G0235_auc_Graphic559_ThingDataByteCount, from the DEFS.H structs. */
const THING_DATA_BYTES = [4, 6, 4, 8, 16, 4, 4, 4, 4, 8, 4, 0, 0, 0, 8, 4] as const

const HEADER_BYTES = 44
const MAP_BYTES = 16

/** DEFS.H C00..C10 thing types (projectiles and explosions only exist in saved games). */
export const DatThingType = {
  Door: 0,
  Teleporter: 1,
  Text: 2,
  Sensor: 3,
  Group: 4,
  Weapon: 5,
  Armour: 6,
  Scroll: 7,
  Potion: 8,
  Container: 9,
  Junk: 10,
} as const

/** C0xFFFE_THING_ENDOFLIST and C0xFFFF_THING_NONE. */
export const THING_END_OF_LIST = 0xfffe
export const THING_NONE = 0xffff

/** MASK0x0010_THING_LIST_PRESENT in a square byte. */
const SQUARE_HAS_THINGS = 0x10

/** A THING: bits 15-14 cell, 13-10 type, 9-0 index (M011 / M012 / M013). */
export interface ThingRef {
  readonly cell: number
  readonly type: number
  readonly index: number
}

export const decodeThing = (thing: number): ThingRef => ({ cell: thing >> 14, type: (thing >> 10) & 0xf, index: thing & 0x3ff })

export interface DatHeader {
  readonly ornamentRandomSeed: number
  readonly rawMapDataByteCount: number
  readonly mapCount: number
  readonly textDataWordCount: number
  /** InitialPartyLocation, always on map 0: bits 4-0 X, 9-5 Y, 11-10 direction. */
  readonly partyStart: { readonly x: number; readonly y: number; readonly direction: number }
  readonly squareFirstThingCount: number
  readonly thingCounts: readonly number[]
}

export interface DatMap {
  readonly index: number
  readonly rawMapDataByteOffset: number
  readonly offsetX: number
  readonly offsetY: number
  /** MAP.A.Level. */
  readonly level: number
  /** Columns and rows (MAP.A.Width / Height are the last column and row, so these are one more). */
  readonly width: number
  readonly height: number
  readonly randomWallOrnamentCount: number
  readonly randomFloorOrnamentCount: number
  readonly difficulty: number
  readonly floorSet: number
  readonly wallSet: number
  readonly doorSets: readonly [number, number]
  /** Square bytes, column-major: square (x, y) is squares[x * height + y]. Bits 7-5 element, 4 thing list present, 3-0 element state. */
  readonly squares: Uint8Array
  /** Global creature types (G0243 indices) allowed on the map. */
  readonly creatureTypes: readonly number[]
  /** Global wall / floor / door ornament indices, by map ornament ordinal - 1. */
  readonly wallOrnaments: readonly number[]
  readonly floorOrnaments: readonly number[]
  readonly doorOrnaments: readonly number[]
  /** G0270: per column, the index in squareFirstThings of its first square with things. */
  readonly columnFirstThingIndex: readonly number[]
}

export interface DatDoor {
  /** DOOR.Type: 0 uses the map's DoorSet0, 1 DoorSet1. */
  readonly type: number
  readonly ornamentOrdinal: number
  readonly vertical: boolean
  readonly button: boolean
  readonly magicDestructible: boolean
  readonly meleeDestructible: boolean
}

export interface DatTeleporter {
  readonly targetX: number
  readonly targetY: number
  readonly rotation: number
  readonly absoluteRotation: boolean
  readonly scope: number
  readonly audible: boolean
  readonly targetMapIndex: number
}

export interface DatText {
  readonly visible: boolean
  readonly textDataWordOffset: number
}

export interface DatSensor {
  /** M039_TYPE: Type_Data bits 6-0. */
  readonly type: number
  /** M040_DATA: Type_Data bits 15-7. */
  readonly data: number
  readonly onceOnly: boolean
  readonly effect: number
  readonly revertEffect: boolean
  readonly audible: boolean
  readonly value: number
  readonly localEffect: boolean
  readonly ornamentOrdinal: number
  /** SENSOR.B.A, for remote targets. */
  readonly targetCell: number
  readonly targetX: number
  readonly targetY: number
  /** SENSOR.B.B.Multiple: the local effect, launcher energies or generator ticks. */
  readonly multiple: number
}

export interface DatGroup {
  /** Possessions: the first thing of the group's object list. */
  readonly slot: number
  readonly creatureType: number
  /** Two bits per creature (M050), or 255 for one centred creature. */
  readonly cells: number
  readonly health: readonly number[]
  readonly behavior: number
  /** Creatures in the group minus one. */
  readonly count: number
  readonly direction: number
}

export interface DatWeapon {
  readonly type: number
  /** DoNotDiscard: F0165 never recycles the object. */
  readonly doNotDiscard: boolean
  readonly cursed: boolean
  readonly poisoned: boolean
  readonly chargeCount: number
  readonly broken: boolean
  readonly lit: boolean
}

export interface DatArmour {
  readonly type: number
  readonly doNotDiscard: boolean
  readonly cursed: boolean
  readonly chargeCount: number
  readonly broken: boolean
}

export interface DatScroll {
  readonly textThingIndex: number
  readonly closed: number
}

export interface DatPotion {
  readonly power: number
  readonly type: number
  readonly doNotDiscard: boolean
}

export interface DatContainer {
  readonly slot: number
  readonly type: number
}

export interface DatJunk {
  readonly type: number
  readonly doNotDiscard: boolean
  readonly cursed: boolean
  readonly chargeCount: number
}

/** Per thing type, the decoded record and its Next link. */
export interface DatThings {
  readonly doors: readonly DatDoor[]
  readonly teleporters: readonly DatTeleporter[]
  readonly texts: readonly DatText[]
  readonly sensors: readonly DatSensor[]
  readonly groups: readonly DatGroup[]
  readonly weapons: readonly DatWeapon[]
  readonly armours: readonly DatArmour[]
  readonly scrolls: readonly DatScroll[]
  readonly potions: readonly DatPotion[]
  readonly containers: readonly DatContainer[]
  readonly junks: readonly DatJunk[]
  /** GENERIC.Next of every record, by thing type then index. */
  readonly next: readonly (readonly number[])[]
}

export interface DungeonDat {
  readonly header: DatHeader
  readonly maps: readonly DatMap[]
  readonly squareFirstThings: readonly number[]
  readonly textData: Uint16Array
  readonly things: DatThings
  /** Whether the trailing checksum matched. */
  readonly checksumValid: boolean
}

/** Bit field `width` bits wide at bit `shift` (LSB first). */
const bits = (word: number, shift: number, width: number) => (word >> shift) & ((1 << width) - 1)

/**
 * Port of F0455_FLOPPY_DecompressDungeon (DECOMPDU.C, CHANGE7_30), used for
 * the Amiga 3.x DUNGEON.DAT. Compressed file: word 0x8104, long decompressed
 * byte count, word dungeon ID, then a 20-byte table (4 most common bytes,
 * then 16 less common bytes) and a bit stream read MSB first from big-endian
 * words. Codes: 0 + 2 bits = common byte, 10 + 4 bits = less common byte,
 * 11 + 8 bits = literal byte.
 */
export function decompressDungeonDat(buffer: ArrayBuffer): ArrayBuffer {
  const view = new DataView(buffer)
  if (buffer.byteLength < 28 || view.getUint16(0) !== COMPRESSED_DUNGEON_SIGNATURE) throw new Error('Not an Amiga 3.x DUNGEON.DAT (no 0x8104 signature)')
  const size = view.getUint32(2)
  const table = new Uint8Array(buffer, 8, 20)
  const out = new Uint8Array(size)
  let pos = 28
  let acc = 0
  let bitCount = 0
  const read = (n: number) => {
    if (bitCount < n) {
      if (pos + 2 > buffer.byteLength) throw new Error('Compressed DUNGEON.DAT truncated')
      acc = ((acc << 16) | view.getUint16(pos)) & 0xffffff
      pos += 2
      bitCount += 16
    }
    bitCount -= n
    return (acc >> bitCount) & ((1 << n) - 1)
  }
  for (let i = 0; i < size; i++) {
    if (!read(1)) out[i] = table[read(2)]
    else if (!read(1)) out[i] = table[4 + read(4)]
    else out[i] = read(8)
  }
  return out.buffer
}

const COMPRESSED_DUNGEON_SIGNATURE = 0x8104

export function parseDungeonDat(file: ArrayBuffer): DungeonDat {
  const buffer = decompressDungeonDat(file)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  let pos = 0
  const word = () => {
    if (pos + 2 > bytes.length) throw new Error(`DUNGEON.DAT truncated at byte ${pos}`)
    const value = view.getUint16(pos)
    pos += 2
    return value
  }

  // DUNGEON_HEADER
  const ornamentRandomSeed = word()
  const rawMapDataByteCount = word()
  const mapCount = bytes[pos]
  pos += 2
  const textDataWordCount = word()
  const location = word()
  const squareFirstThingCount = word()
  const thingCounts = Array.from({ length: 16 }, word)
  const header: DatHeader = {
    ornamentRandomSeed,
    rawMapDataByteCount,
    mapCount,
    textDataWordCount,
    partyStart: { x: bits(location, 0, 5), y: bits(location, 5, 5), direction: bits(location, 10, 2) },
    squareFirstThingCount,
    thingCounts,
  }

  // MAP records; squares and ornament lists are filled in from RawMapData below.
  const mapRecords = Array.from({ length: mapCount }, (_, index) => {
    const start = HEADER_BYTES + index * MAP_BYTES
    const a = view.getUint16(start + 8)
    const b = view.getUint16(start + 10)
    const c = view.getUint16(start + 12)
    const d = view.getUint16(start + 14)
    return {
      index,
      rawMapDataByteOffset: view.getUint16(start),
      offsetX: bytes[start + 6],
      offsetY: bytes[start + 7],
      level: bits(a, 0, 6),
      width: bits(a, 6, 5) + 1,
      height: bits(a, 11, 5) + 1,
      wallOrnamentCount: bits(b, 0, 4),
      randomWallOrnamentCount: bits(b, 4, 4),
      floorOrnamentCount: bits(b, 8, 4),
      randomFloorOrnamentCount: bits(b, 12, 4),
      doorOrnamentCount: bits(c, 0, 4),
      creatureTypeCount: bits(c, 4, 4),
      difficulty: bits(c, 12, 4),
      floorSet: bits(d, 0, 4),
      wallSet: bits(d, 4, 4),
      doorSets: [bits(d, 8, 4), bits(d, 12, 4)] as const,
    }
  })
  pos = HEADER_BYTES + mapCount * MAP_BYTES

  const columnCount = mapRecords.reduce((sum, m) => sum + m.width, 0)
  const columnCounts = Array.from({ length: columnCount }, word)
  const squareFirstThings = Array.from({ length: squareFirstThingCount }, word)
  const textData = new Uint16Array(textDataWordCount)
  for (let i = 0; i < textDataWordCount; i++) textData[i] = word()

  // Thing data, in thing type order.
  const records: number[][][] = []
  for (let type = 0; type < 16; type++) {
    const words = THING_DATA_BYTES[type] / 2
    records.push(Array.from({ length: thingCounts[type] }, () => Array.from({ length: words }, word)))
  }
  const things = decodeThings(records)

  const rawMapDataStart = pos
  pos += rawMapDataByteCount
  if (pos + 2 > bytes.length) throw new Error(`DUNGEON.DAT truncated: map data and checksum need ${pos + 2} bytes, file has ${bytes.length}`)
  let sum = 0
  for (let i = 0; i < pos; i++) sum += bytes[i]
  const checksumValid = (sum & 0xffff) === view.getUint16(pos)

  let firstColumn = 0
  const maps = mapRecords.map((m): DatMap => {
    const start = rawMapDataStart + m.rawMapDataByteOffset
    const squares = bytes.slice(start, start + m.width * m.height)
    // F0173_DUNGEON_SetCurrentMap: the metadata follows the squares in this order.
    let meta = start + m.width * m.height
    const take = (count: number) => {
      const list = Array.from(bytes.subarray(meta, meta + count))
      meta += count
      return list
    }
    const creatureTypes = take(m.creatureTypeCount)
    const wallOrnaments = take(m.wallOrnamentCount)
    const floorOrnaments = take(m.floorOrnamentCount)
    const doorOrnaments = take(m.doorOrnamentCount)
    const columnFirstThingIndex = columnCounts.slice(firstColumn, firstColumn + m.width)
    firstColumn += m.width
    return {
      index: m.index,
      rawMapDataByteOffset: m.rawMapDataByteOffset,
      offsetX: m.offsetX,
      offsetY: m.offsetY,
      level: m.level,
      width: m.width,
      height: m.height,
      randomWallOrnamentCount: m.randomWallOrnamentCount,
      randomFloorOrnamentCount: m.randomFloorOrnamentCount,
      difficulty: m.difficulty,
      floorSet: m.floorSet,
      wallSet: m.wallSet,
      doorSets: m.doorSets,
      squares,
      creatureTypes,
      wallOrnaments,
      floorOrnaments,
      doorOrnaments,
      columnFirstThingIndex,
    }
  })

  return { header, maps, squareFirstThings, textData, things, checksumValid }
}

function decodeThings(records: number[][][]): DatThings {
  const flag = (word: number, bit: number) => ((word >> bit) & 1) === 1
  return {
    doors: records[DatThingType.Door].map(([, w]) => ({
      type: bits(w, 0, 1),
      ornamentOrdinal: bits(w, 1, 4),
      vertical: flag(w, 5),
      button: flag(w, 6),
      magicDestructible: flag(w, 7),
      meleeDestructible: flag(w, 8),
    })),
    teleporters: records[DatThingType.Teleporter].map(([, a, b]) => ({
      targetX: bits(a, 0, 5),
      targetY: bits(a, 5, 5),
      rotation: bits(a, 10, 2),
      absoluteRotation: flag(a, 12),
      scope: bits(a, 13, 2),
      audible: flag(a, 15),
      targetMapIndex: bits(b, 8, 8),
    })),
    texts: records[DatThingType.Text].map(([, w]) => ({ visible: flag(w, 0), textDataWordOffset: bits(w, 3, 13) })),
    sensors: records[DatThingType.Sensor].map(([, typeData, a, b]) => ({
      type: typeData & 0x7f,
      data: typeData >> 7,
      onceOnly: flag(a, 2),
      effect: bits(a, 3, 2),
      revertEffect: flag(a, 5),
      audible: flag(a, 6),
      value: bits(a, 7, 4),
      localEffect: flag(a, 11),
      ornamentOrdinal: bits(a, 12, 4),
      targetCell: bits(b, 4, 2),
      targetX: bits(b, 6, 5),
      targetY: bits(b, 11, 5),
      multiple: bits(b, 4, 12),
    })),
    // GROUP: Next, Slot, Type and Cells bytes, Health[4], then the bit field word.
    groups: records[DatThingType.Group].map(([, slot, typeCells, h0, h1, h2, h3, w]) => ({
      slot,
      creatureType: typeCells >> 8,
      cells: typeCells & 0xff,
      health: [h0, h1, h2, h3],
      behavior: bits(w, 0, 4),
      count: bits(w, 5, 2),
      direction: bits(w, 8, 2),
    })),
    weapons: records[DatThingType.Weapon].map(([, w]) => ({
      type: bits(w, 0, 7),
      doNotDiscard: flag(w, 7),
      cursed: flag(w, 8),
      poisoned: flag(w, 9),
      chargeCount: bits(w, 10, 4),
      broken: flag(w, 14),
      lit: flag(w, 15),
    })),
    armours: records[DatThingType.Armour].map(([, w]) => ({ type: bits(w, 0, 7), doNotDiscard: flag(w, 7), cursed: flag(w, 8), chargeCount: bits(w, 9, 4), broken: flag(w, 13) })),
    scrolls: records[DatThingType.Scroll].map(([, w]) => ({ textThingIndex: bits(w, 0, 10), closed: bits(w, 10, 6) })),
    potions: records[DatThingType.Potion].map(([, w]) => ({ power: bits(w, 0, 8), type: bits(w, 8, 7), doNotDiscard: flag(w, 15) })),
    containers: records[DatThingType.Container].map(([, slot, w]) => ({ slot, type: bits(w, 1, 2) })),
    junks: records[DatThingType.Junk].map(([, w]) => ({ type: bits(w, 0, 7), doNotDiscard: flag(w, 7), cursed: flag(w, 8), chargeCount: bits(w, 14, 2) })),
    next: records.map((list) => list.map((r) => r[0])),
  }
}

/** The square byte at (x, y) of a map (0 = wall, no things, outside it). */
export function datSquare(map: DatMap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return 0
  return map.squares[x * map.height + y]
}

/** Port of F0161_DUNGEON_GetSquareFirstThing (via F0160): THING_END_OF_LIST if the square has no things. */
export function datSquareFirstThing(dat: DungeonDat, map: DatMap, x: number, y: number): number {
  if (!(datSquare(map, x, y) & SQUARE_HAS_THINGS)) return THING_END_OF_LIST
  let index = map.columnFirstThingIndex[x]
  for (let row = 0; row < y; row++) if (map.squares[x * map.height + row] & SQUARE_HAS_THINGS) index++
  return dat.squareFirstThings[index]
}

/** The thing list of a square, following Next links (F0159). */
export function datThingList(dat: DungeonDat, map: DatMap, x: number, y: number): ThingRef[] {
  const list: ThingRef[] = []
  for (let thing = datSquareFirstThing(dat, map, x, y); thing !== THING_END_OF_LIST && thing !== THING_NONE; ) {
    const ref = decodeThing(thing)
    list.push(ref)
    thing = dat.things.next[ref.type][ref.index]
    if (list.length > 1024) throw new Error(`Thing list loop at map ${map.index} ${x},${y}`)
  }
  return list
}

/** A list of things linked from `first` (group possessions, container contents). */
export function datLinkedThings(dat: DungeonDat, first: number): ThingRef[] {
  const list: ThingRef[] = []
  for (let thing = first; thing !== THING_END_OF_LIST && thing !== THING_NONE && list.length < 1024; ) {
    const ref = decodeThing(thing)
    list.push(ref)
    thing = dat.things.next[ref.type][ref.index]
  }
  return list
}

/**
 * Port of F0168_DUNGEON_DecodeText, for any text (visible or not): three
 * 5-bit codes per word, high first. 0-25 are letters, 26 a space, 27 a
 * full stop, 28 the separator ('\n' for scrolls, ' ' for messages), 29 and 30 escapes and 31 the
 * end. Decodes as a message or scroll (C1 / C2); inscriptions, which F0168
 * leaves as wall font codes, aren't handled.
 */
export function decodeText(dat: DungeonDat, textIndex: number, separator = '\n'): string {
  let out = ''
  let offset = dat.things.texts[textIndex].textDataWordOffset
  let escape = 0
  for (;;) {
    const codes = dat.textData[offset++]
    if (codes === undefined) return out
    for (const code of [(codes >> 10) & 0x1f, (codes >> 5) & 0x1f, codes & 0x1f]) {
      if (escape) {
        out += (escape === 30 ? MESSAGE_ESCAPE_STRINGS : ESCAPE_CHARACTERS)[code]
        escape = 0
      } else if (code < 26) out += String.fromCharCode(65 + code)
      else if (code === 26) out += ' '
      else if (code === 27) out += '.'
      else if (code === 28) out += separator
      else if (code <= 30) escape = code
      else return out
    }
  }
}

// ---------------------------------------------------------------------------
// Ornaments and inscriptions (what F0171 / F0172 put on squares)

/** MASK0x0008 / 0x0004 / 0x0002 / 0x0001_WALL_<side>_RANDOM_ORNAMENT_ALLOWED, by side 0 N .. 3 W. */
const RANDOM_WALL_ORNAMENT_MASKS = [0x8, 0x4, 0x2, 0x1] as const
/** MASK0x0008_CORRIDOR_RANDOM_ORNAMENT_ALLOWED; on fake walls, MASK0x0008_FAKEWALL_RANDOM_ORNAMENT_OR_FOOTPRINTS_ALLOWED. */
const RANDOM_FLOOR_ORNAMENT_ALLOWED = 0x08

/** Port of F0169 + F0170, in 16-bit unsigned arithmetic. 0 = no ornament. */
function randomOrnamentOrdinal(dat: DungeonDat, map: DatMap, allowed: boolean, count: number, x: number, y: number, modulo: number): number {
  if (!allowed) return 0
  const value1 = (2000 + (x << 5) + y) & 0xffff
  const value2 = (3000 + (map.index << 6) + map.width + map.height) & 0xffff
  const index = ((((((value1 * 31417) & 0xffff) >> 1) + value2 * 11 + dat.header.ornamentRandomSeed) & 0xffff) >> 2) % modulo
  return index < count ? index + 1 : 0
}

/**
 * F0171: the random ornament on each side of a wall square, as global wall
 * ornament indices (null if the wall has none). The side facing direction d
 * is hashed with y' = (y + 1) * (d + 1).
 */
function randomWallOrnaments(dat: DungeonDat, map: DatMap, x: number, y: number, square: number): (number | null)[] | null {
  const sides = RANDOM_WALL_ORNAMENT_MASKS.map((mask, side) => {
    const ordinal = randomOrnamentOrdinal(dat, map, (square & mask) !== 0, map.randomWallOrnamentCount, x, (y + 1) * (side + 1), 30)
    return ordinal ? map.wallOrnaments[ordinal - 1] : null
  })
  return sides.some((o) => o !== null) ? sides : null
}

/** F0172: the random floor ornament of a corridor (or open fake wall) square, as a global floor ornament index. */
function randomFloorOrnament(dat: DungeonDat, map: DatMap, x: number, y: number, square: number): number | null {
  const ordinal = randomOrnamentOrdinal(dat, map, (square & RANDOM_FLOOR_ORNAMENT_ALLOWED) !== 0, map.randomFloorOrnamentCount, x, y, 30)
  return ordinal ? map.floorOrnaments[ordinal - 1] : null
}

/**
 * Port of F0168_DUNGEON_DecodeText for C0_TEXT_TYPE_INSCRIPTION: codes 0-27
 * stay inscription font codes, 28 starts a new line, 30 + n expands to G0257's
 * font codes (29 + n to G0256's character, which the font doesn't have).
 */
export function decodeInscription(dat: DungeonDat, textIndex: number): number[][] {
  const lines: number[][] = [[]]
  let offset = dat.things.texts[textIndex].textDataWordOffset
  let escape = 0
  for (;;) {
    const codes = dat.textData[offset++]
    if (codes === undefined) return lines
    for (const code of [(codes >> 10) & 0x1f, (codes >> 5) & 0x1f, codes & 0x1f]) {
      const line = lines[lines.length - 1]
      if (escape) {
        line.push(...(escape === 30 ? INSCRIPTION_ESCAPE_STRINGS[code] : [ESCAPE_CHARACTERS[code].charCodeAt(0)]))
        escape = 0
      } else if (code < 28) line.push(code)
      else if (code === 28) lines.push([])
      else if (code <= 30) escape = code
      else return lines
    }
  }
}

// ---------------------------------------------------------------------------
// Champion mirrors

/** A Hall of Champions mirror: a portrait sensor on a wall, as F0280 reads it. */
export interface ChampionMirror {
  readonly mapIndex: number
  /** The wall square and the side of it the mirror is on. */
  readonly x: number
  readonly y: number
  readonly side: number
  /** Where the party stands to look into it, facing the wall. */
  readonly standX: number
  readonly standY: number
  readonly portraitIndex: number
  readonly name: string
  /** The two title lines, joined as F0280 copies them. */
  readonly title: string
  /** The decoded text with '|' for each line break, as championFromMirrorText() reads it. */
  readonly text: string
  /** The champion's objects: those in the mirror's cell of the wall square (only weapons, armour and junk). */
  readonly items: readonly Item[]
}

/** G0233 / G0234: square steps for directions 0 N .. 3 W. */
const STEP_X = [0, 1, 0, -1] as const
const STEP_Y = [-1, 0, 1, 0] as const

/** The THING types the game has objects for, and how they become Items. */
function itemOf(dat: DungeonDat, thing: ThingRef): Item | null {
  switch (thing.type) {
    case DatThingType.Weapon: {
      const { type, chargeCount, lit, doNotDiscard, cursed, poisoned, broken } = dat.things.weapons[thing.index]
      return { thingType: ThingType.Weapon, type, chargeCount, lit, doNotDiscard, cursed, poisoned, broken }
    }
    case DatThingType.Armour: {
      const { type, chargeCount, doNotDiscard, cursed, broken } = dat.things.armours[thing.index]
      return { thingType: ThingType.Armour, type, chargeCount, doNotDiscard, cursed, broken }
    }
    case DatThingType.Junk: {
      const { type, chargeCount, doNotDiscard } = dat.things.junks[thing.index]
      return { thingType: ThingType.Junk, type, chargeCount, doNotDiscard }
    }
    case DatThingType.Potion: {
      const { type, power, doNotDiscard } = dat.things.potions[thing.index]
      return { thingType: ThingType.Potion, type, power, doNotDiscard }
    }
    case DatThingType.Scroll: {
      const { textThingIndex, closed } = dat.things.scrolls[thing.index]
      // F0341 decodes the text even if it is invisible (MASK0x8000_DECODE_EVEN_IF_INVISIBLE).
      return { thingType: ThingType.Scroll, type: 0, text: decodeText(dat, textThingIndex), closed: closed !== 0 }
    }
    case DatThingType.Container: {
      const { type, slot } = dat.things.containers[thing.index]
      const contents = slot === THING_END_OF_LIST || slot === THING_NONE ? [] : datLinkedThings(dat, slot).map((t) => itemOf(dat, t))
      return { thingType: ThingType.Container, type, contents: contents.filter((item) => item !== null) }
    }
    default:
      return null
  }
}

/**
 * Every champion mirror of a map. F0280 finds the champion's text as the
 * first TEXT on the party's square (in front of the mirror) and takes the
 * objects in the wall square's cell that faces the party.
 */
export function championMirrors(dat: DungeonDat, map: DatMap): ChampionMirror[] {
  const mirrors: ChampionMirror[] = []
  for (let x = 0; x < map.width; x++) {
    for (let y = 0; y < map.height; y++) {
      const things = datThingList(dat, map, x, y)
      for (const thing of things) {
        if (thing.type !== DatThingType.Sensor) continue
        const sensor = dat.things.sensors[thing.index]
        if (sensor.type !== SensorType.ChampionPortrait) continue
        const side = thing.cell
        const standX = x + STEP_X[side]
        const standY = y + STEP_Y[side]
        const text = datThingList(dat, map, standX, standY).find((t) => t.type === DatThingType.Text)
        if (!text) throw new Error(`Champion mirror at map ${map.index} ${x},${y} has no text in front of it`)
        const lines = decodeText(dat, text.index).split('\n')
        const items = things.filter((t) => t.type > DatThingType.Sensor && t.cell === side).map((t) => itemOf(dat, t))
        mirrors.push({
          mapIndex: map.index,
          x,
          y,
          side,
          standX,
          standY,
          portraitIndex: sensor.data,
          name: lines[0],
          title: lines[1] + lines[2],
          text: lines.join('|'),
          items: items.filter((item) => item !== null),
        })
      }
    }
  }
  return mirrors
}

// ---------------------------------------------------------------------------
// Conversion to the game's Dungeon

/** A creature group as the dungeon file places it (GROUP). */
export interface GroupPlacement {
  readonly mapIndex: number
  readonly x: number
  readonly y: number
  readonly type: CreatureType
  readonly direction: Direction
  readonly behavior: Behavior
  /** Cells == C0xFF_SINGLE_CENTERED_CREATURE. */
  readonly centered: boolean
  readonly creatures: readonly { readonly health: number; readonly cell: number }[]
  /** GROUP.Slot: the objects the group carries, dropped when it dies (F0188). */
  readonly possessions: readonly Item[]
}

export interface LoadedDungeon {
  readonly dat: DungeonDat
  readonly dungeon: Dungeon
  /** InitialPartyLocation; F0434 always starts the party on map 0. */
  readonly partyStart: { readonly mapIndex: number; readonly x: number; readonly y: number; readonly direction: Direction }
  readonly groups: readonly GroupPlacement[]
  readonly mirrors: readonly ChampionMirror[]
  /** What the game can't represent yet and was approximated or left out. */
  readonly notes: readonly string[]
}

/** DEFS.H MASK0x0008_DOOR_NORTH_SOUTH_ORIENTATION, door state 5. */
const DOOR_NORTH_SOUTH = 0x08
/** MASK0x0008_STAIRS_NORTH_SOUTH_ORIENTATION and MASK0x0004_STAIRS_UP. */
const STAIRS_NORTH_SOUTH = 0x08
const STAIRS_UP = 0x04
const DOOR_STATE_DESTROYED = 5
/** MASK0x0001_CREATURES_CAN_SEE_THROUGH and MASK0x0004_ANIMATED in DOOR_INFO.Attributes. */
const DOOR_SEE_THROUGH = 0x01
const DOOR_ANIMATED = 0x04

/**
 * Convert maps 0 .. mapCount - 1 into the game's Dungeon (map indices must
 * stay those of the file, so only a leading run of maps can be loaded).
 * Teleporters to maps that
 * aren't loaded are closed, and objects carried by creatures are left
 * out; each is reported in `notes`.
 */
export function buildDungeon(dat: DungeonDat, mapCount = dat.maps.length): LoadedDungeon {
  const notes: string[] = []
  const note = (message: string) => notes.push(message)
  if (!dat.checksumValid) note('Checksum mismatch: the file may be damaged')
  const groups: GroupPlacement[] = []
  const maps = dat.maps.slice(0, mapCount).map((m) => convertMap(dat, m, mapCount, groups, note))
  const { x, y, direction } = dat.header.partyStart
  return {
    dat,
    dungeon: { maps },
    partyStart: { mapIndex: 0, x, y, direction: direction as Direction },
    groups,
    mirrors: dat.maps.slice(0, mapCount).flatMap((m) => championMirrors(dat, m)),
    notes,
  }
}

function convertMap(dat: DungeonDat, m: DatMap, mapCount: number, groups: GroupPlacement[], note: (message: string) => void): DungeonMap {
  const squares: Element[][] = []
  const attributes: number[][] = []
  const doors = new Map<string, Door>()
  const teleporters = new Map<string, Teleporter>()
  const sensors = new Map<string, Sensor[]>()
  const randomWall = new Map<string, (number | null)[]>()
  const randomFloor = new Map<string, number>()
  const inscriptions = new Map<string, Inscription[]>()
  const floorTexts = new Map<string, FloorText[]>()
  const stairs = new Map<string, Stairs>()
  const floorItems = new FloorItems()
  const left = { objects: 0, teleporters: 0 }

  for (let y = 0; y < m.height; y++) {
    squares.push([])
    attributes.push([])
    for (let x = 0; x < m.width; x++) {
      const square = datSquare(m, x, y)
      const key = squareKey(x, y)
      const things = datThingList(dat, m, x, y)
      let element = (square >> 5) as number
      let attribute = 0
      let walls: (number | null)[] | null = null
      if (element === Element.Stairs) {
        stairs.set(key, { up: (square & STAIRS_UP) !== 0, northSouth: (square & STAIRS_NORTH_SOUTH) !== 0 })
      } else if (element === Element.FakeWall) {
        // Open and imaginary bits. F0172: open, it shows the random floor ornament of a corridor;
        // closed it is drawn as wall but gets no random wall ornaments (F0171 is skipped for fake walls).
        attribute = square & (SquareMask.FakeWallOpen | SquareMask.FakeWallImaginary | SquareMask.FakeWallFootprintsAllowed)
        const floor = randomFloorOrnament(dat, m, x, y, square)
        if (floor !== null) randomFloor.set(key, floor)
      } else if (element === Element.Wall) {
        walls = randomWallOrnaments(dat, m, x, y, square)
      } else if (element === Element.Corridor) {
        const floor = randomFloorOrnament(dat, m, x, y, square)
        if (floor !== null) randomFloor.set(key, floor)
      } else if (element === Element.Pit || element === Element.Teleporter) {
        attribute = square & 0x0f
      }
      if (walls) randomWall.set(key, walls)

      if (element === Element.Door) {
        const ref = things.find((t) => t.type === DatThingType.Door)
        if (!ref) throw new Error(`Door square ${x},${y} of map ${m.index} has no DOOR thing`)
        const door = dat.things.doors[ref.index]
        const state = square & 0x07
        const closed = state === DOOR_STATE_DESTROYED ? 0 : state / 4
        const doorInfo = DOOR_INFO[m.doorSets[door.type]]
        doors.set(key, {
          axis: square & DOOR_NORTH_SOUTH ? 'northSouth' : 'westEast',
          mechanism: door.vertical ? 'vertical' : 'split',
          doorSet: m.doorSets[door.type],
          seeThrough: (doorInfo.attributes & DOOR_SEE_THROUGH) !== 0,
          ornament: door.ornamentOrdinal ? m.doorOrnaments[door.ornamentOrdinal - 1] : null,
          animated: (doorInfo.attributes & DOOR_ANIMATED) !== 0,
          destroyed: state === DOOR_STATE_DESTROYED,
          meleeDestructible: door.meleeDestructible,
          magicDestructible: door.magicDestructible,
          button: door.button,
          closed,
          target: closed > 0 ? 1 : 0,
        })
      } else if (element === Element.Teleporter) {
        const ref = things.find((t) => t.type === DatThingType.Teleporter)
        if (!ref) throw new Error(`Teleporter square ${x},${y} of map ${m.index} has no TELEPORTER thing`)
        const t = dat.things.teleporters[ref.index]
        if (t.targetMapIndex >= mapCount) {
          attribute &= ~SquareMask.TeleporterOpen
          left.teleporters++
        }
        teleporters.set(key, {
          targetMapIndex: t.targetMapIndex,
          targetX: t.targetX,
          targetY: t.targetY,
          rotation: t.rotation,
          absoluteRotation: t.absoluteRotation,
          scope: t.scope,
          audible: t.audible,
        })
      }

      const squareSensors: Sensor[] = []
      for (const thing of things) {
        if (thing.type === DatThingType.Sensor) {
          const s = dat.things.sensors[thing.index]
          // Wall sensors show a wall ornament; on other squares the ordinal is a floor ornament.
          const ornaments = element === Element.Wall ? m.wallOrnaments : m.floorOrnaments
          squareSensors.push({
            type: s.type,
            data: s.data,
            cell: thing.cell,
            effect: s.effect as Effect,
            onceOnly: s.onceOnly,
            revertEffect: s.revertEffect,
            audible: s.audible,
            delay: s.value,
            localEffect: s.localEffect ? (s.multiple as Effect) : null,
            multiple: s.multiple,
            target: { x: s.targetX, y: s.targetY, cell: s.targetCell },
            ornament: s.ornamentOrdinal ? ornaments[s.ornamentOrdinal - 1] : null,
          })
        } else if (thing.type === DatThingType.Text) {
          // Visible texts on walls are inscriptions; on other squares they are messages.
          if (element === Element.Wall) {
            if (!stairs.has(key)) {
              const inscription = { cell: thing.cell, lines: decodeInscription(dat, thing.index), visible: dat.things.texts[thing.index].visible }
              inscriptions.set(key, [...(inscriptions.get(key) ?? []), inscription])
            }
          } else {
            const text = { text: `\n${decodeText(dat, thing.index, ' ')}`, visible: dat.things.texts[thing.index].visible }
            floorTexts.set(key, [...(floorTexts.get(key) ?? []), text])
          }
        } else if (thing.type === DatThingType.Group) {
          const g = dat.things.groups[thing.index]
          const centered = g.cells === 0xff
          groups.push({
            mapIndex: m.index,
            x,
            y,
            type: g.creatureType as CreatureType,
            direction: g.direction as Direction,
            behavior: g.behavior as Behavior,
            centered,
            creatures: Array.from({ length: g.count + 1 }, (_, i) => ({ health: g.health[i], cell: centered ? 0 : (g.cells >> (i * 2)) & 3 })),
            possessions:
              g.slot === THING_END_OF_LIST || g.slot === THING_NONE ? [] : datLinkedThings(dat, g.slot).flatMap((t) => itemOf(dat, t) ?? []),
          })
        } else if (thing.type > DatThingType.Group) {
          const item = itemOf(dat, thing)
          if (item) floorItems.add(x, y, thing.cell, item)
          else left.objects++
        }
      }
      if (squareSensors.length) sensors.set(key, squareSensors)
      squares[y].push(element as Element)
      attributes[y].push(attribute)
    }
  }

  const where = `map ${m.index}`
  if (left.teleporters) note(`${where}: ${left.teleporters} teleporters to maps that aren't loaded closed`)
  if (left.objects) note(`${where}: ${left.objects} objects of unknown types left out`)

  return {
    index: m.index,
    level: m.level,
    offsetX: m.offsetX,
    offsetY: m.offsetY,
    width: m.width,
    height: m.height,
    squares,
    attributes,
    doors,
    teleporters,
    randomWallOrnaments: randomWall,
    randomFloorOrnaments: randomFloor,
    inscriptions,
    floorTexts,
    stairs,
    sensors,
    floorItems,
    creatureTypes: m.creatureTypes,
    difficulty: m.difficulty,
  }
}

/** Fetch and convert DUNGEON.DAT (see buildDungeon for `mapCount`). */
export async function loadDungeon(url: string, mapCount?: number): Promise<LoadedDungeon> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Can't load ${url}: ${response.status} ${response.statusText}`)
  return buildDungeon(parseDungeonDat(await response.arrayBuffer()), mapCount)
}
