import { Sound, SoundMode, requestPlaySound } from '../audio/sound.ts'
import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { FloorItems, ThingType } from '../items/items.ts'
import { DOOR_INFO } from '../data/tables.ts'
import { type Door, type DoorAxis, dmDoorState, doorClosedForState, isDoorPassable, setDoor, stepDoor } from './doors.ts'
import type { Group } from '../creatures/groups.ts'
import { CreatureAttribute, creatureHeight, creatureInfo, hasAttribute } from '../creatures/creatureInfo.ts'
import { Direction, type Party, normalizeDirection, relativeSquare } from './party.ts'
import { Effect, type Sensor, SensorType, WALL_ORNAMENT_INDICES } from './sensors.ts'

/** Square element types, numbered as DM's C00_ELEMENT_WALL .. C06_ELEMENT_FAKEWALL. */
export const Element = {
  Wall: 0,
  Corridor: 1,
  Pit: 2,
  Stairs: 3,
  Door: 4,
  Teleporter: 5,
  /**
   * A wall that can open (C07 events from sensors), and may be imaginary:
   * the party and projectiles pass through it while it still looks like a
   * wall. Open, it looks and acts like corridor.
   */
  FakeWall: 6,
} as const
export type Element = (typeof Element)[keyof typeof Element]

/** The low bits of a DM square byte that hold a pit's or teleporter's state (DEFS.H MASK0x000n_*). */
export const SquareMask = {
  /** MASK0x0001_PIT_IMAGINARY: looks like a pit (when open) but nothing falls. */
  PitImaginary: 0x0001,
  /** MASK0x0004_PIT_INVISIBLE: drawn with the faint "invisible pit" bitmaps (from D2 nearer only). */
  PitInvisible: 0x0004,
  /** MASK0x0008_PIT_OPEN: closed pits look and act like corridor. */
  PitOpen: 0x0008,
  /** MASK0x0004_TELEPORTER_VISIBLE: the blue field is drawn (when open). */
  TeleporterVisible: 0x0004,
  /** MASK0x0008_TELEPORTER_OPEN: closed teleporters do nothing. */
  TeleporterOpen: 0x0008,
  /** MASK0x0001_FAKEWALL_IMAGINARY: the party, projectiles and (sometimes) creatures go through it while closed. */
  FakeWallImaginary: 0x0001,
  /** MASK0x0004_FAKEWALL_OPEN. */
  FakeWallOpen: 0x0004,
  /** MASK0x0008_FAKEWALL_RANDOM_ORNAMENT_OR_FOOTPRINTS_ALLOWED: an open fake wall shows footprints (F0172). */
  FakeWallFootprintsAllowed: 0x0008,
} as const

/** TELEPORTER.A.Scope bits: who it teleports (0 means objects only). */
export const TeleporterScope = { Creatures: 0x0001, ObjectsOrParty: 0x0002 } as const

/** A TELEPORTER thing: the first thing of a Teleporter square. */
export interface Teleporter {
  readonly targetMapIndex: number
  readonly targetX: number
  readonly targetY: number
  /** Quarter turns: added to the direction, or the new direction if absoluteRotation. */
  readonly rotation: number
  readonly absoluteRotation: boolean
  /** TeleporterScope bits. */
  readonly scope: number
  /** Buzzes (no sound yet). */
  readonly audible: boolean
}

/** A TEXT thing on a square that isn't a wall. */
export interface FloorText {
  /** As F0168 decodes a message (C1_TEXT_TYPE_MESSAGE): a line feed first, line breaks as spaces. */
  readonly text: string
  /** TEXTSTRING.Visible: only visible texts are printed; corridor events show and hide them. */
  visible: boolean
}

export interface DungeonMap {
  /** Index in Dungeon.maps (MAP index). */
  readonly index: number
  /** MAP.A.Level: deeper levels have higher numbers; pits drop to level + 1 (F0154). */
  readonly level: number
  /** MAP.OffsetMapX / Y: where the map sits in dungeon coordinates, which line up between levels. */
  readonly offsetX: number
  readonly offsetY: number
  readonly width: number
  readonly height: number
  /** Row-major, indexed [y][x]. */
  readonly squares: readonly (readonly Element[])[]
  /** SquareMask bits of each square, [y][x]. Sensor events open and close pits and teleporters. */
  readonly attributes: number[][]
  /** Door data for each Door square, keyed by squareKey(). */
  readonly doors: ReadonlyMap<string, Door>
  /** Teleporter data for each Teleporter square, keyed by squareKey(). */
  readonly teleporters: ReadonlyMap<string, Teleporter>
  /**
   * F0171's pseudorandom wall ornaments: for each wall square that has any,
   * the global wall ornament index on each side (0 N .. 3 W) or null.
   * Sensors on a side replace it (see getWallOrnament).
   */
  readonly randomWallOrnaments: ReadonlyMap<string, readonly (number | null)[]>
  /** F0172's pseudorandom floor ornaments (global floor ornament index), on corridor squares that have one. */
  readonly randomFloorOrnaments: ReadonlyMap<string, number>
  /** Visible TEXT things on wall squares, drawn as inscriptions. */
  readonly inscriptions: ReadonlyMap<string, readonly Inscription[]>
  /** TEXT things on other squares: messages printed when the party arrives while they are visible (F0276, F0245). */
  readonly floorTexts: ReadonlyMap<string, FloorText[]>
  /** Which way the Stairs squares go and face. */
  readonly stairs: ReadonlyMap<string, Stairs>
  /**
   * The SENSOR things of each square, in thing list order (keyed by
   * squareKey()). Wall sensors sit on one side of their wall square
   * (Sensor.cell); the ornament drawn on a wall side is that of its last sensor.
   */
  readonly sensors: ReadonlyMap<string, Sensor[]>
  /** The objects lying on the map's squares. */
  readonly floorItems: FloorItems
  /**
   * G0264_puc_CurrentMapAllowedCreatureTypes: the creature types that can
   * live on this map. Their replacement colours set the map's palette.
   */
  readonly creatureTypes: readonly number[]
  /**
   * MAP.C.Difficulty. 0 means the level is always fully lit (F0337);
   * otherwise only torches and light spells light it. Mutable for debugging.
   */
  difficulty: number
}

/** A TEXT on one side of a wall square, as F0168 decodes it for an inscription. */
export interface Inscription {
  /** The side of the wall square (0 N .. 3 W). */
  readonly cell: number
  /** Up to four lines of inscription font codes (3.6 graphic 258: 8 pixels per code). */
  readonly lines: readonly (readonly number[])[]
  /** TEXTSTRING.Visible: only visible texts are drawn; wall events show and hide them (F0248). */
  visible: boolean
}

/** A stairs square (C03_ELEMENT_STAIRS). */
export interface Stairs {
  /** MASK0x0004_STAIRS_UP. */
  readonly up: boolean
  /** MASK0x0008_STAIRS_NORTH_SOUTH_ORIENTATION: they are climbed going north or south. */
  readonly northSouth: boolean
}

/** The whole dungeon: its maps, indexed like DM's G0277_ps_DungeonMaps. */
export interface Dungeon {
  readonly maps: readonly DungeonMap[]
}

export const squareKey = (x: number, y: number) => `${x},${y}`

/**
 * Hand-made 10x10 test levels. '#' = wall, '.' = corridor, 'D' = door,
 * 'P' = open pit, 'p' = closed pit, 'T' = visible teleporter, 't' =
 * invisible teleporter. Square details (doors, teleporters, sensors) are
 * listed per level below.
 *
 * Level 0: row 1 is a long straight run to see all four depths; rows 3-4
 * are a 2-wide hall; there are junctions and a loop. The keyhole at the
 * east end of row 1 takes an iron key and covers the pit south of it; a
 * pressure plate in the hall opens a pit trap ahead of it while someone
 * stands on it; another plate, only for creatures, works the portcullis.
 * A teleporter in the south-east room sends the party back to the start.
 *
 * Level 1 lies under level 0 (same coordinates): whatever falls through a
 * pit lands on the square below. A teleporter brings the party back up.
 */
const LEVEL0_LAYOUT = [
  '##########',
  '#..D.D...#',
  '#.##.###P#',
  '#.#......#',
  '#.#..p...#',
  '#...##.###',
  '###.#...##',
  '#.....#..#',
  '#.###...T#',
  '##########',
]

const LEVEL1_LAYOUT = [
  '##########',
  '#........#',
  '#.######.#',
  '#.#.....##',
  '#.#.#....#',
  '#...#....#',
  '#.######.#',
  '#...T....#',
  '#.########',
  '##########',
]

/** The door sets the mock doors use (0 is the portcullis, 1 the wooden door). */
const MOCK_DOOR_SET = { portcullis: 0, wood: 1 } as const

/** DEFS.H C176 object type (ObjectInfo.Type) of the iron key. */
const OBJECT_TYPE_IRON_KEY = 176

/** A sensor with DM's usual defaults. */
const sensor = (spec: Partial<Sensor> & Pick<Sensor, 'type'>): Sensor => ({
  data: 0,
  multiple: 0,
  cell: 0,
  effect: Effect.Set,
  onceOnly: false,
  revertEffect: false,
  audible: false,
  delay: 0,
  localEffect: null,
  target: { x: 0, y: 0, cell: 0 },
  ornament: null,
  ...spec,
})

interface LevelSpec {
  readonly layout: readonly string[]
  readonly level: number
  readonly doors?: Record<string, Omit<Door, 'axis'>>
  readonly teleporters?: Record<string, Teleporter>
  readonly sensors?: Record<string, Sensor[]>
  readonly creatureTypes: readonly number[]
  readonly difficulty: number
}

const LEVELS: readonly LevelSpec[] = [
  {
    layout: LEVEL0_LAYOUT,
    level: 0,
    doors: {
      // Wooden double door with its own push button; closed.
      [squareKey(3, 1)]: { mechanism: 'split', doorSet: MOCK_DOOR_SET.wood, seeThrough: false, ornament: null, animated: false, destroyed: false, meleeDestructible: true, magicDestructible: true, button: true, closed: 1, target: 1 },
      // Portcullis worked by the lever opposite (2, 1) and the creature plate; closed.
      [squareKey(5, 1)]: { mechanism: 'vertical', doorSet: MOCK_DOOR_SET.portcullis, seeThrough: true, ornament: null, animated: false, destroyed: false, meleeDestructible: false, magicDestructible: false, button: false, closed: 1, target: 1 },
    },
    teleporters: {
      // Back to the start, facing east whichever way the party came in.
      [squareKey(8, 8)]: { targetMapIndex: 0, targetX: 1, targetY: 1, rotation: 1, absoluteRotation: true, scope: 3, audible: true },
    },
    sensors: {
      // North wall of (2, 1), facing south: a lever. Each pull toggles the
      // portcullis and rotates the two sensors, so the ornament (that of the
      // last sensor) flips between lever up and down.
      [squareKey(2, 0)]: [
        sensor({ type: SensorType.WallOrnamentClick, cell: 2, effect: Effect.Toggle, target: { x: 5, y: 1, cell: 0 }, ornament: WALL_ORNAMENT_INDICES.leverUp, audible: true }),
        sensor({ type: SensorType.WallOrnamentClick, cell: 2, effect: Effect.Toggle, localEffect: Effect.Toggle, ornament: WALL_ORNAMENT_INDICES.leverDown }),
      ],
      // North wall of (4, 1): a push button that also works the wooden door.
      [squareKey(4, 0)]: [sensor({ type: SensorType.WallOrnamentClick, cell: 2, effect: Effect.Toggle, target: { x: 3, y: 1, cell: 0 }, ornament: WALL_ORNAMENT_INDICES.button, audible: true })],
      // East end of row 1, facing west: an iron keyhole. The key is used up
      // (C004) and the pit at (8, 2) closes for good.
      [squareKey(9, 1)]: [
        sensor({ type: SensorType.WallOrnamentClickWithSpecificObjectRemoved, data: OBJECT_TYPE_IRON_KEY, cell: 3, effect: Effect.Clear, onceOnly: true, target: { x: 8, y: 2, cell: 0 }, ornament: WALL_ORNAMENT_INDICES.keyhole, audible: true }),
      ],
      // A hidden pressure plate (party only) in the hall: the pit trap at
      // (5, 4) opens while the party stands on it (HOLD), and closes behind it.
      [squareKey(6, 4)]: [sensor({ type: SensorType.FloorParty, effect: Effect.Hold, target: { x: 5, y: 4, cell: 0 } })],
      // A plate only creatures trigger, west of the hall: each arrival toggles the portcullis.
      [squareKey(3, 4)]: [sensor({ type: SensorType.FloorCreature, effect: Effect.Toggle, target: { x: 5, y: 1, cell: 0 } })],
      // A plate in the south room that holds the wooden door open while a
      // club lies on it (C004 checks the object type, there is no weight).
      [squareKey(7, 7)]: [sensor({ type: SensorType.FloorObject, data: 47 /* CLUB */, effect: Effect.Hold, revertEffect: false, target: { x: 3, y: 1, cell: 0 } })],
    },
    // Mummy, Trolin, Screamer, Skeleton (the test creatures in main.ts).
    creatureTypes: [10, 16, 6, 12],
    // A dark level: only torches and light spells light it.
    difficulty: 1,
  },
  {
    layout: LEVEL1_LAYOUT,
    level: 1,
    teleporters: {
      // Back up to level 0, by the start.
      [squareKey(4, 7)]: { targetMapIndex: 0, targetX: 1, targetY: 3, rotation: 0, absoluteRotation: false, scope: 3, audible: true },
    },
    creatureTypes: [10, 16, 6, 12],
    difficulty: 1,
  },
]

function buildMap(spec: LevelSpec, index: number): DungeonMap {
  const rows = spec.layout
  const squares = rows.map((row) =>
    [...row].map((c) => {
      switch (c) {
        case '#':
          return Element.Wall
        case 'D':
          return Element.Door
        case 'P':
        case 'p':
          return Element.Pit
        case 'T':
        case 't':
          return Element.Teleporter
        default:
          return Element.Corridor
      }
    }),
  )
  const attributes = rows.map((row) =>
    [...row].map((c) => {
      switch (c) {
        case 'P':
          return SquareMask.PitOpen
        case 'T':
          return SquareMask.TeleporterOpen | SquareMask.TeleporterVisible
        case 't':
          return SquareMask.TeleporterOpen
        default:
          return 0
      }
    }),
  )
  const isWall = (x: number, y: number) => squares[y]?.[x] === undefined || squares[y][x] === Element.Wall
  const doors = new Map<string, Door>()
  const teleporters = new Map<string, Teleporter>()
  squares.forEach((row, y) =>
    row.forEach((element, x) => {
      const key = squareKey(x, y)
      if (element === Element.Door) {
        const door = spec.doors?.[key]
        if (!door) throw new Error(`Door at ${x},${y} of level ${spec.level} has no door entry`)
        // A door sits in a wall: walls north and south mean you walk through west-east.
        const axis: DoorAxis = isWall(x, y - 1) && isWall(x, y + 1) ? 'westEast' : 'northSouth'
        doors.set(key, { axis, ...door })
      } else if (element === Element.Teleporter) {
        const teleporter = spec.teleporters?.[key]
        if (!teleporter) throw new Error(`Teleporter at ${x},${y} of level ${spec.level} has no teleporter entry`)
        teleporters.set(key, teleporter)
      }
    }),
  )
  return {
    index,
    level: spec.level,
    offsetX: 0,
    offsetY: 0,
    width: rows[0].length,
    height: rows.length,
    squares,
    attributes,
    doors,
    teleporters,
    randomWallOrnaments: new Map(),
    randomFloorOrnaments: new Map(),
    inscriptions: new Map(),
    floorTexts: new Map(),
    stairs: new Map(),
    sensors: new Map(Object.entries(spec.sensors ?? {}).map(([key, list]) => [key, list.map((s) => ({ ...s }))])),
    floorItems: new FloorItems(),
    creatureTypes: spec.creatureTypes,
    difficulty: spec.difficulty,
  }
}

export const MOCK_DUNGEON: Dungeon = { maps: LEVELS.map(buildMap) }

/**
 * F0797_STARTEND_DrawEntranceMicroDungeon: the 5 x 5 squares the entrance
 * doors open onto, walls but for a corridor down column 2 and an opening
 * at (1, 2). The view is from (2, 0) looking south.
 */
export function buildEntranceMicroDungeon(): DungeonMap {
  return buildMap({ layout: ['##.##', '##.##', '#..##', '##.##', '##.##'], level: 0, creatureTypes: [], difficulty: 0 }, 0)
}
export const ENTRANCE_VIEW = { x: 2, y: 0, direction: Direction.South } as const

/** Where the party starts in MOCK_DUNGEON: the west end of the top corridor, looking east down its full length. */
export const MOCK_PARTY_START = { mapIndex: 0, x: 1, y: 1, direction: Direction.East } as const

/** Squares outside the map read as solid wall. */
export function getSquareType(map: DungeonMap, x: number, y: number): Element {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return Element.Wall
  return map.squares[y][x]
}

/** A square's SquareMask bits (0 outside the map). */
export function getSquareAttributes(map: DungeonMap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return 0
  return map.attributes[y][x]
}

export function setSquareAttribute(map: DungeonMap, x: number, y: number, mask: number, on: boolean): void {
  if (on) map.attributes[y][x] |= mask
  else map.attributes[y][x] &= ~mask
}

/** A fake wall that is closed (it looks like a wall, imaginary or not). */
export function isClosedFakeWall(map: DungeonMap, x: number, y: number): boolean {
  return getSquareType(map, x, y) === Element.FakeWall && !(getSquareAttributes(map, x, y) & SquareMask.FakeWallOpen)
}

/** A fake wall that is closed and not imaginary: it stops what a wall stops. */
export function isSolidFakeWall(map: DungeonMap, x: number, y: number): boolean {
  return getSquareType(map, x, y) === Element.FakeWall && !(getSquareAttributes(map, x, y) & (SquareMask.FakeWallOpen | SquareMask.FakeWallImaginary))
}

/**
 * The element a square looks like (F0172's SquareAspect[C0_ELEMENT] for
 * fake walls): a closed fake wall is drawn as wall, an open one as corridor.
 */
export function getSquareAspectType(map: DungeonMap, x: number, y: number): Element {
  const type = getSquareType(map, x, y)
  if (type !== Element.FakeWall) return type
  return getSquareAttributes(map, x, y) & SquareMask.FakeWallOpen ? Element.Corridor : Element.Wall
}

/** Port of F0223_GROUP_IsLordChaosAllowed: a corridor, teleporter, pit or door square. */
export function isLordChaosAllowed(map: DungeonMap, x: number, y: number): boolean {
  const type = getSquareType(map, x, y)
  return type === Element.Corridor || type === Element.Teleporter || type === Element.Pit || type === Element.Door
}

/** An open pit things fall into (open and not imaginary). */
export function isOpenPit(map: DungeonMap, x: number, y: number): boolean {
  return getSquareType(map, x, y) === Element.Pit && (getSquareAttributes(map, x, y) & (SquareMask.PitOpen | SquareMask.PitImaginary)) === SquareMask.PitOpen
}

export function getDoor(map: DungeonMap, x: number, y: number): Door | undefined {
  return map.doors.get(squareKey(x, y))
}

export function getTeleporter(map: DungeonMap, x: number, y: number): Teleporter | undefined {
  return map.teleporters.get(squareKey(x, y))
}

/** The sensors of a square, in thing list order (empty if none). */
export function getSensors(map: DungeonMap, x: number, y: number): Sensor[] {
  return (map.sensors as Map<string, Sensor[]>).get(squareKey(x, y)) ?? []
}

/**
 * The global wall ornament on side `side` (0 N, 1 E, 2 S, 3 W) of a wall
 * square, as F0172_DUNGEON_SetSquareAspect decides it: F0171's random
 * ornament, replaced by that of each sensor on that side in turn (an
 * ornament ordinal of 0 clears it).
 */
export function getWallOrnament(map: DungeonMap, x: number, y: number, side: Direction): number | null {
  let ornament = map.randomWallOrnaments.get(squareKey(x, y))?.[side] ?? null
  for (const s of getSensors(map, x, y)) if (s.cell === side) ornament = s.ornament
  return ornament
}

/** The inscription on side `side` of a wall square, if any (F0172 lets a visible TEXT override the ornament). */
export function getInscription(map: DungeonMap, x: number, y: number, side: Direction): Inscription | undefined {
  return map.inscriptions.get(squareKey(x, y))?.find((i) => i.cell === side && i.visible)
}

/**
 * The champion portrait of a Hall of Champions mirror on this wall square,
 * if any. BUG0_05: DM draws it whichever side of the wall is seen, over the
 * D1C front ornament.
 */
export function getChampionPortrait(map: DungeonMap, x: number, y: number): number | null {
  let portrait: number | null = null
  for (const s of getSensors(map, x, y)) if (s.type === SensorType.ChampionPortrait) portrait = s.data
  return portrait
}

/**
 * The global floor ornament of a non-wall square (F0172): a corridor's
 * random ornament, replaced by that of each sensor on the square in turn.
 */
export function getFloorOrnament(map: DungeonMap, x: number, y: number): number | null {
  let ornament = map.randomFloorOrnaments.get(squareKey(x, y)) ?? null
  for (const s of getSensors(map, x, y)) ornament = s.ornament
  return ornament
}

export function getStairs(map: DungeonMap, x: number, y: number): Stairs | undefined {
  return map.stairs.get(squareKey(x, y))
}

/**
 * Port of F0154_DUNGEON_GetLocationAfterLevelChange: the map and square
 * `levelDelta` levels below (or above, if negative) a square, lining maps
 * up by their offsets. Null if no map covers that spot.
 */
export function getLocationAfterLevelChange(dungeon: Dungeon, mapIndex: number, levelDelta: number, x: number, y: number): { mapIndex: number; x: number; y: number } | null {
  const from = dungeon.maps[mapIndex]
  const dungeonX = from.offsetX + x
  const dungeonY = from.offsetY + y
  const level = from.level + levelDelta
  for (const map of dungeon.maps) {
    // MAP.A.Width / Height are the last column and row, hence the <=.
    if (map.level !== level) continue
    if (dungeonX < map.offsetX || dungeonX > map.offsetX + map.width - 1) continue
    if (dungeonY < map.offsetY || dungeonY > map.offsetY + map.height - 1) continue
    return { mapIndex: map.index, x: dungeonX - map.offsetX, y: dungeonY - map.offsetY }
  }
  return null
}

/** Port of F0153_DUNGEON_GetRelativeSquareType. */
export function getRelativeSquareType(
  map: DungeonMap,
  dir: Direction,
  forward: number,
  right: number,
  x: number,
  y: number,
): Element {
  const sq = relativeSquare(dir, forward, right, x, y)
  return getSquareType(map, sq.x, sq.y)
}

/** Whether the party can enter a square (F0366: walls, closed fake walls that aren't imaginary, and doors more than a quarter closed, block). */
export function isPassable(map: DungeonMap, x: number, y: number): boolean {
  const type = getSquareType(map, x, y)
  if (type === Element.Wall) return false
  if (type === Element.FakeWall) return !isSolidFakeWall(map, x, y)
  if (type === Element.Door) return isDoorPassable(getDoor(map, x, y)!)
  return true
}

/** What a closing door can hit (F0241). */
export interface DoorContext {
  readonly party: Party
  /** F0175_GROUP_GetThing on any map. */
  readonly groupAt: (x: number, y: number, mapIndex: number) => Group | undefined
  /** The creatures of a group under a closing door are hit (F0191 for 5, then a C29 reaction). */
  readonly doorHit: (group: Group) => void
  /** The champions under a closing door are hit; returns how many were hurt (F0324). */
  readonly damageParty: () => number
}

/**
 * Port of F0241_TIMELINE_ProcessEvent1_DoorAnimation for every moving door,
 * on every map; call once per game tick. It stands in for each door's
 * self-rescheduling C01_EVENT_DOOR_ANIMATION event. A closing door that
 * meets the party (once it has begun to close) springs fully open and
 * hits every champion; one that comes down on a material creature (as low
 * as its height for a door sliding down, at its first step for a split
 * door) hits the whole group and goes back up a step with a thud. Either
 * way it tries again 2 ticks later, and again, until the way is clear.
 */
export function stepDoors(dungeon: Dungeon, ctx: DoorContext): void {
  const { party } = ctx
  for (const map of dungeon.maps) {
    for (const [key, door] of map.doors) {
      if (door.destroyed) continue
      if (door.waitTicks) {
        door.waitTicks--
        continue
      }
      if (door.closed === door.target) continue
      const [x, y] = key.split(',').map(Number)
      const state = dmDoorState(door.closed)
      if (door.target === 1) {
        if (map.index === party.mapIndex && x === party.x && y === party.y && state !== DOOR_STATE_OPEN) {
          if (party.champions.length) {
            door.closed = doorClosedForState(DOOR_STATE_OPEN)
            if (ctx.damageParty()) requestPlaySound(Sound.PartyDamaged, map.index, x, y, SoundMode.PlayIfPrioritized)
          }
          door.waitTicks = DOOR_RETRY_WAIT_TICKS
          continue
        }
        const group = ctx.groupAt(x, y, map.index)
        if (group && !hasAttribute(creatureInfo(group.type), CreatureAttribute.NonMaterial)) {
          const reach = door.mechanism === 'vertical' ? creatureHeight(creatureInfo(group.type)) : 1
          if (state >= reach) {
            ctx.doorHit(group)
            door.closed = doorClosedForState(Math.max(DOOR_STATE_OPEN, state - 1))
            requestPlaySound(Sound.WoodenThud, map.index, x, y, SoundMode.PlayIfPrioritized)
            door.waitTicks = DOOR_RETRY_WAIT_TICKS
            continue
          }
        }
      }
      if (stepDoor(door)) requestPlaySound(Sound.DoorRattle, map.index, x, y, SoundMode.PlayIfPrioritized)
    }
  }
}

/** C0_DOOR_STATE_OPEN. */
const DOOR_STATE_OPEN = 0
/** F0241 reschedules a door that hit something 2 ticks later: it skips one tick. */
const DOOR_RETRY_WAIT_TICKS = 1

/**
 * Port of F0244_TIMELINE_ProcessEvent10_Square_Door: SET opens a door, CLEAR
 * closes it, TOGGLE closes a fully open door and opens any other.
 */
export function registerDoorEvents(engine: TickEngine, dungeon: Dungeon): void {
  // F0243_TIMELINE_ProcessEvent2_DoorDestruction.
  engine.timeline.on(EventType.DoorDestruction, ({ payload }) => destroyDoor(getDoor(dungeon.maps[payload.mapIndex], payload.x, payload.y)!))
  engine.timeline.on(EventType.Door, ({ payload }) => {
    const door = getDoor(dungeon.maps[payload.mapIndex], payload.x, payload.y)
    // F0244: a destroyed door stays as it is.
    if (!door || door.destroyed) return
    const effect = payload.effect === Effect.Toggle ? (door.closed === 0 && door.target === 0 ? Effect.Clear : Effect.Set) : payload.effect
    setDoor(door, effect === Effect.Set)
  })
}

/** M037_SET_DOOR_STATE(C5_DOOR_STATE_DESTROYED): the door is broken, open for good. */
function destroyDoor(door: Door): void {
  door.destroyed = true
  door.closed = 0
  door.target = 0
  door.waitTicks = 0
}

/**
 * Port of F0232_GROUP_IsDoorDestroyedByAttack: a closed door that a melee
 * (or magic) attack can break breaks when the attack reaches its type's
 * defense (DOOR_INFO). After `ticks` (C02 event; pending door events on
 * its square are then dropped, F0238), or at once.
 */
export function isDoorDestroyedByAttack(engine: TickEngine, map: DungeonMap, x: number, y: number, attack: number, magic: boolean, ticks: number): boolean {
  const mapIndex = map.index
  const door = getDoor(map, x, y)
  if (!door || !(magic ? door.magicDestructible : door.meleeDestructible)) return false
  if (attack < DOOR_INFO[door.doorSet].defense || door.destroyed || door.closed !== 1) return false
  if (ticks) {
    engine.timeline.deleteWhere((e) => e.eventType === EventType.Door && isEventAt(e.payload, mapIndex, x, y))
    engine.schedule(ticks, EventType.DoorDestruction, { mapIndex, x, y })
  } else {
    destroyDoor(door)
  }
  return true
}

const isEventAt = (payload: unknown, mapIndex: number, x: number, y: number) => {
  const p = payload as { mapIndex: number; x: number; y: number }
  return p.mapIndex === mapIndex && p.x === x && p.y === y
}

/**
 * `quarterTurns` > 0 turns right, < 0 turns left. Port of
 * F0284_CHAMPION_SetPartyDirection: champions rotate with the party, so their
 * cells and facings turn by the same amount.
 */
export function turn(party: Party, quarterTurns: number): void {
  for (const champion of party.champions) {
    champion.cell = (champion.cell + quarterTurns) & 3
    champion.direction = normalizeDirection(champion.direction + quarterTurns)
  }
  party.direction = normalizeDirection(party.direction + quarterTurns)
}

/** Test objects for main.ts: what lies on each level at the start, as [mapIndex, x, y, cell, item]. */
export const MOCK_FLOOR_ITEMS = [
  // A dagger at the party's feet, a club and a screamer slice just ahead.
  [0, 1, 1, 1, { thingType: ThingType.Weapon, type: 8 }],
  [0, 2, 1, 0, { thingType: ThingType.Weapon, type: 23 }],
  [0, 2, 1, 3, { thingType: ThingType.Junk, type: 33 }],
  // The iron key for the keyhole, in the west corridor.
  [0, 1, 3, 2, { thingType: ThingType.Junk, type: 9 }],
] as const
