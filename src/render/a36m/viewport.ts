/**
 * The Amiga 3.6 dungeon view (A36M DUNVIEW.C F0128_DUNGEONVIEW_Draw_CPSF), drawn
 * like the original into an indexed 224 x 136 viewport bitmap through the
 * zones of the layout graphic (src/data/zoneLayout.ts), then shown with
 * the 3.6 dungeon view palette.
 *
 * So far: floor, ceiling, walls, stairs, doors with their frames, buttons,
 * ornaments and the destroyed-door hole, floor and ceiling pits, wall
 * ornaments (with inscriptions and Hall of Champions portraits) and floor
 * ornaments, and the things on each square (things.ts: objects, also in
 * alcoves, creatures, projectiles and explosions, with F0128's D4 pass).
 * Teleporter and Fluxcage fields shimmer with a new random pattern each
 * game tick. Not yet: footprints and the Thieves' Eye / Window hole.
 *
 * DM uses wall set 0 and floor set 0 on every map, so their graphics are
 * fixed here (F0094 / F0095 load set n from 78 + 2n and 86 + 40n).
 */

import { type FootprintsView, hasFootprints } from '../../party/scents.ts'
import type { A36MData } from '../../data/a36m.ts'
import { type IndexedBitmap as Bitmap, shrinkBitmap } from '../../data/graphicsDat.ts'
import { type Door, isDoorFacing } from '../../dungeon/doors.ts'
import {
  type DungeonMap,
  Element,
  SquareMask,
  getChampionPortrait,
  getDoor,
  getFloorOrnament,
  getInscription,
  getSquareAttributes,
  getSquareAspectType,
  getSquareType,
  getStairs,
  getWallOrnament,
} from '../../dungeon/mockMap.ts'
import { type Direction, type Party, normalizeDirection, relativeSquare } from '../../dungeon/party.ts'
import type { Box } from '../../core/geometry.ts'
import { type SquareThings, type ThingPainter, ViewSquareIndex, drawSquareThings } from './things.ts'
import type { Group } from '../../creatures/groups.ts'
import type { Explosion, Projectile } from '../../dungeon/projectiles.ts'
import type { FloorItem } from '../../items/items.ts'
import { CREATURE_ASPECTS, CREATURE_INFO } from '../../data/tables.ts'


/** G2073 / G2074. */
export const VIEWPORT_WIDTH = 224
export const VIEWPORT_HEIGHT = 136

/** C10_COLOR_FLESH: the transparent colour of everything drawn here except the centre walls and the floor. */
const COLOR_FLESH = 10
const NO_TRANSPARENCY = -1

/** M644_GRAPHIC_FIRST_FLOOR_SET: floor, then ceiling (C002_FLOOR_SET_GRAPHIC_COUNT). */
const FLOOR_GRAPHIC = 78
const CEILING_GRAPHIC = 79
/**
 * Wall set 0 (M646_GRAPHIC_FIRST_WALL_SET, 40 graphics, F0095): 7 door
 * frames, then the 15 walls in G2107_WallSet order C00_WALL_D0R ..
 * C14_WALL_D3C, then 18 stairs (M645_GRAPHIC_FIRST_STAIRS, G0079 order).
 */
const DOOR_FRAME = { FrontD0C: 86, LeftD1C: 87, LeftD2C: 88, LeftD3C: 89, LeftD3L: 90, TopD1LCR: 91, TopD2LCR: 92 } as const
const FIRST_WALL_GRAPHIC = 93
const FIRST_STAIRS_GRAPHIC = 108
/** M633_GRAPHIC_FIRST_DOOR_SET: 3 graphics per door set (D3, D2, D1). */
const FIRST_DOOR_SET_GRAPHIC = 246

const Wall = { D0R: 0, D0L: 1, D1R: 2, D1L: 3, D1C: 4, D2R2: 5, D2L2: 6, D2R: 7, D2L: 8, D2C: 9, D3R2: 10, D3L2: 11, D3R: 12, D3L: 13, D3C: 14 } as const
type Wall = (typeof Wall)[keyof typeof Wall]

/** C00..C17_STAIRS_BITMAP_*. */
const Stairs = {
  UpFrontD3L: 0, UpFrontD3C: 1, UpFrontD2L: 2, UpFrontD2C: 3, UpFrontD1L: 4, UpFrontD1C: 5, UpFrontD0CLeft: 6,
  DownFrontD3L: 7, DownFrontD3C: 8, DownFrontD2L: 9, DownFrontD2C: 10, DownFrontD1L: 11, DownFrontD1C: 12, DownFrontD0CLeft: 13,
  SideD2L: 14, UpSideD1L: 15, DownSideD1L: 16, SideD0L: 17,
} as const

/**
 * G3048_WallSetFlipped, built by F0096 with F1000: on odd squares (x + y +
 * direction) the view uses each wall's mirror twin, so the stone pattern
 * doesn't stay fixed as the party steps.
 */
const FLIPPED_TWIN: readonly Wall[] = [
  Wall.D0L, Wall.D0R, Wall.D1L, Wall.D1R, Wall.D1C, Wall.D2L2, Wall.D2R2, Wall.D2L, Wall.D2R, Wall.D2C, Wall.D3L2, Wall.D3R2, Wall.D3L, Wall.D3R, Wall.D3C,
]

/**
 * What a draw call blits: a graphic, optionally just its columns x .. x + w
 * (the G2002_NegativeBitmaps sub-rectangles), optionally mirrored (F0105:
 * the sub-rectangle is then taken from the mirrored bitmap).
 */
interface Source {
  readonly graphic: number
  readonly x?: number
  readonly width?: number
  readonly flip?: boolean
}
interface Draw extends Source {
  readonly zone: number
}

const src = (graphic: number, x?: number, width?: number): Source => ({ graphic, x, width })
const stairs = (index: number): Source => src(FIRST_STAIRS_GRAPHIC + index)
const flip = (source: Source): Source => ({ ...source, flip: true })
const at = (source: Source, zone: number): Draw => ({ ...source, zone })

/** G2002_NegativeBitmaps entries used by the view (STARTUP2.C F0460 points them at these graphics). */
const NEG = {
  StairsUpD3L2: src(FIRST_STAIRS_GRAPHIC + Stairs.UpFrontD3L, 50, 7), // M714
  StairsUpD3R2: src(FIRST_STAIRS_GRAPHIC + Stairs.UpFrontD3L, 6, 7), // M715
  StairsDownD3L2: src(FIRST_STAIRS_GRAPHIC + Stairs.DownFrontD3L, 62, 7), // M716
  StairsDownD3R2: src(FIRST_STAIRS_GRAPHIC + Stairs.DownFrontD3L, 6, 7), // M717
  DoorFrameRightD3L: src(DOOR_FRAME.LeftD3L, 7, 4), // G2121
  DoorFrameLeftD3R: src(DOOR_FRAME.LeftD3L, 6, 4), // G2122
  DoorFrameLeftD3L: src(DOOR_FRAME.LeftD3L), // G2120
  DoorFrameLeftD3C: src(DOOR_FRAME.LeftD3C), // G2119
  DoorFrameLeftD2C: src(DOOR_FRAME.LeftD2C), // G2118
  DoorFrameLeftD1C: src(DOOR_FRAME.LeftD1C), // G2117
  DoorFrameRightD1C: flip(src(DOOR_FRAME.LeftD1C)), // G2196, made by F1000
  DoorFrameFrontD0C: src(DOOR_FRAME.FrontD0C), // G2116
  DoorFrameTopD2L: src(DOOR_FRAME.TopD2LCR, 16, 60), // G2114
  DoorFrameTopD2LCR: src(DOOR_FRAME.TopD2LCR), // G2115
  DoorFrameTopD2R: src(DOOR_FRAME.TopD2LCR, 16, 60), // G2113
  DoorFrameTopD1L: src(DOOR_FRAME.TopD1LCR, 16, 32), // G2111
  DoorFrameTopD1LCR: src(DOOR_FRAME.TopD1LCR), // G2112
  DoorFrameTopD1R: src(DOOR_FRAME.TopD1LCR, 16, 32), // G2110
} as const

/** M615 / M616 / M617 / M634 / M648 / M649 / C026: ornament graphics (2 per wall ornament, 6 per floor ornament). */
const FIRST_WALL_ORNAMENT_GRAPHIC = 259
const FIRST_FLOOR_ORNAMENT_GRAPHIC = 385
/** M639_GRAPHIC_FLOOR_ORNAMENT_15_D3L_FOOTPRINTS: the footprints' first graphic (floor ornament 15, coordinate set 0). */
const FOOTPRINTS_GRAPHIC = 379
const FIRST_DOOR_ORNAMENT_GRAPHIC = 441
const DOOR_BUTTON_GRAPHIC = 453
const INSCRIPTION_FONT_GRAPHIC = 258
const DOOR_MASK_DESTROYED_GRAPHIC = 439
/** C440_GRAPHIC_DOOR_MASK_THIEVES_EYE (door ornament 16, coordinate set 1 like the destroyed mask), C041_GRAPHIC_HOLE_IN_WALL. */
const DOOR_MASK_THIEVES_EYE_GRAPHIC = 440
const HOLE_IN_WALL_GRAPHIC = 41
/** M631_ZONE_DOOR_D1C: the only door Thieves Eye sees through. C736: where the hole goes in the D0C door frame. */
const ZONE_DOOR_D1C = 3790
const ZONE_THIEVES_EYE_HOLE_IN_DOOR_FRAME = 736
/** G2002_NegativeBitmaps entries 52 (M710, the view behind the D1C wall that shows through) and 51 (M711, the hole's strip for door frames). */
const THIEVES_EYE_AREA = { x: 64, y: 19, width: 96, height: 95 } as const
const HOLE_IN_DOOR_FRAME = { x: 32, width: 32 } as const
const CHAMPION_PORTRAITS_GRAPHIC = 26
/** The wall ornament dm-web's Inscription stands for (G0265_i_CurrentMapInscriptionWallOrnamentIndex: global ornament 0). */
const INSCRIPTION_ORNAMENT = 0
/** G0192_auc_Graphic558_AlcoveOrnamentIndices: square alcove, Vi altar, arched alcove. */
const ALCOVE_ORNAMENTS: readonly number[] = [1, 2, 3]
/** G0194 / G0196 / G0197 (A36M DUNVIEW.C): coordinate set of each global wall / door ornament, and of the door button. Floor ornaments all use set 0 (G0195). */
const WALL_ORNAMENT_COORDINATE_SETS: readonly number[] = [
  7, 1, 1, 1, 0, 0, 0, 8, 0, 8, 0, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 2, 2, 1, 1, 1, 1, 1, 4, 4, 4, 5, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0, 2, 6, 6, 6, 6,
]
const DOOR_ORNAMENT_COORDINATE_SETS: readonly number[] = [0, 1, 1, 1, 0, 1, 2, 1, 1, 1, 1, 1]
const DOOR_BUTTON_COORDINATE_SET = 0
/** STARTUP2.C F0460: the destroyed-door mask is door ornament 15 with coordinate set 1. */
const DOOR_MASK_COORDINATE_SET = 1
/** G0190: per view wall, which of the 4 derived bitmaps of a wall ornament (and the G0204 row). */
const WALL_ORNAMENT_DERIVED_INCREMENT: readonly number[] = [0, 0, 0, 0, 1, 1, 1, 2, 2, 3, 3, 3, 4, 4]
/** G0191: per view floor, which of a floor ornament's 6 graphics. */
const FLOOR_ORNAMENT_GRAPHIC_INCREMENT: readonly number[] = [0, 0, 0, 1, 0, 2, 3, 2, 4, 5, 4]
/** G0204_auc_Graphic558_UnreadableInscriptionBoxY2: how many rows of the plaque a text of 1-3 lines covers, per G0190 row. */
const UNREADABLE_INSCRIPTION_HEIGHTS: readonly number[] = [5, 8, 13, 7, 13, 20, 5, 12, 19, 10, 17, 27, 11, 22, 33]
/** G0198 / G0199 / G0200 / G0201 palette changes for shrunk ornaments. */
const PALETTE_WALL_ORNAMENT_D3: readonly number[] = [0, 0, 12, 3, 4, 3, 0, 6, 3, 9, 10, 11, 0, 1, 0, 2]
const PALETTE_WALL_ORNAMENT_D2: readonly number[] = [0, 12, 1, 3, 4, 3, 6, 7, 5, 9, 10, 11, 0, 2, 14, 13]
const PALETTE_DOOR_ORNAMENT_D3: readonly number[] = [0, 12, 1, 3, 4, 3, 0, 6, 3, 9, 10, 11, 0, 2, 0, 13]
const PALETTE_DOOR_ORNAMENT_D2: readonly number[] = [0, 1, 2, 3, 4, 3, 6, 7, 5, 9, 10, 11, 12, 13, 14, 15]
/** C14_SCALE_ / C21_SCALE_ / C30_SCALE_, in 32nds (M078_SCALED_DIMENSION). */
const SCALE_D3 = 14
const SCALE_D2 = 21
const SCALE_D3_SIDE_WIDTH = 30
const scaled = (dimension: number, scale: number) => (dimension * scale + (scale >> 1)) >> 5

/** C09_COLOR_GOLD: transparent in door ornaments (drawn onto the door bitmap). C01_COLOR_DARK_GRAY: around champion portraits. */
const COLOR_GOLD = 9
const COLOR_DARK_GRAY = 1
/** C1004 / C1500 / C1950 / C2000 / C1000 / C735 / M635 zones. */
const ZONE_WALL_ORNAMENT = 1004
const ZONE_FLOOR_ORNAMENT = 1500
const ZONE_DOOR_BUTTON = 1950
const ZONE_DOOR_ORNAMENT = 2000
const ZONE_INSCRIPTION = 1000
const ZONE_INSCRIPTION_WALL_PATCH = 735
const ZONE_PORTRAIT_ON_WALL = 737
/** M712: the patch of D1C wall drawn behind a readable inscription (G2002 entry 50: x 90, y 28, 4 x 26). */
const INSCRIPTION_WALL_PATCH = { x: 90, y: 28, width: 4, height: 26 }
/** G2089 / G2090, G2078 / G2079. */
const INSCRIPTION_CHARACTER_SIZE = 8
const PORTRAIT_WIDTH = 32
const PORTRAIT_HEIGHT = 29
/** M587_VIEW_WALL_D1C_FRONT. */
const VIEW_WALL_D1C_FRONT = 14

/** M652_GRAPHIC_FIRST_FIELD_MASK, C076_GRAPHIC_FIRST_FIELD (teleporter, then Fluxcage). */
const FIRST_FIELD_MASK_GRAPHIC = 70
const FIRST_FIELD_GRAPHIC = 76
/**
 * G0188_aauc_Graphic558_FieldAspects (A36M), by G2035 field aspect index:
 * native bitmap (relative to C076), base last unit, transparent colour (bit
 * 7: no mask; 0xFF: none), mask (bit 7: mirrored; 0xFF: none), width,
 * height. The last two bytes (x, bitplane word count) don't matter here.
 */
const FIELD_ASPECTS: readonly (readonly number[])[] = [
  [0, 0x3f, 0x0a, 0x00, 0x24, 0x31], [0, 0x3f, 0x0a, 0x80, 0x24, 0x31], [0, 0x3f, 0x8a, 0xff, 0x46, 0x31], [0, 0x3f, 0x0a, 0x01, 0x53, 0x31],
  [0, 0x3f, 0x0a, 0x81, 0x53, 0x31], [0, 0x3f, 0x0a, 0x02, 0x08, 0x34], [0, 0x3f, 0x0a, 0x82, 0x08, 0x34], [0, 0x3c, 0x8a, 0xff, 0x6a, 0x4a],
  [0, 0x3f, 0x0a, 0x03, 0x4e, 0x4a], [0, 0x3f, 0x0a, 0x83, 0x4e, 0x4a], [0, 0x3d, 0x8a, 0xff, 0xa0, 0x6f], [0, 0x3f, 0x0a, 0x04, 0x3c, 0x6f],
  [0, 0x3f, 0x0a, 0x84, 0x3c, 0x6f], [0, 0x3b, 0x8a, 0xff, 0xe0, 0x88], [0, 0x3f, 0x0a, 0x05, 0x21, 0x88], [0, 0x3f, 0x0a, 0x85, 0x21, 0x88],
]
/** G2035_ac_ViewSquareIndexToFieldAspectIndex, by view square index. */
const FIELD_ASPECT_INDEX = [13, 14, 15, 10, 11, 12, 7, 8, 9, 5, 6, 2, 3, 4, 0, 1, -1, -1, -1]
/** C702_ZONE_WALL_D3L2: F0115 draws a Fluxcage in zone C702 + field aspect index. */
const ZONE_FIRST_FIELD = 702
/** C004_ZONE_EXPLOSION_PATTERN_D0C, and F0115's F0133 arguments for it (units 87-90 last, first 0-63). */
const ZONE_EXPLOSION_PATTERN_D0C = 4
const EXPLOSION_PATTERN_LAST_UNIT = 87
/** F0133 reads its source as a stream of 16-pixel units. */
const UNIT = 16

/** C049 / M754..M767 floor pits, C064..C069 ceiling pits. */
const PIT = { D3L2: 49, D3L: 50, D3C: 51, D2L: 52, D2C: 53, D1L: 54, D1C: 55, D0L: 56, D0C: 57, InvisibleD2L: 58, InvisibleD2C: 59, InvisibleD1L: 60, InvisibleD1C: 61, InvisibleD0L: 62, InvisibleD0C: 63 } as const
const CEILING_PIT = { D2L: 64, D2C: 65, D1L: 66, D1C: 67, D0L: 68, D0C: 69 } as const

/**
 * One view square of F0128, with what F0676-F0679 and F0116-F0127 draw for each
 * square aspect (F0172). Squares without a key draw nothing for that aspect.
 */
interface ViewSquare {
  readonly forward: number
  readonly right: number
  /** M609..M599 / C09..C15_VIEW_SQUARE_*: the square's row in F0115's tables. */
  readonly index: number
  /**
   * F0115 cell orders (C0x... constants): for corridor, pit, teleporter and
   * stairs seen from the front; for stairs and doors seen side-on; the two
   * passes either side of a door seen from the front. `alcove`: a wall whose
   * front ornament is an alcove shows its objects. `always`: F0115 is called
   * whatever the square is (D0C and the D4 squares).
   */
  readonly floorOrder?: number
  readonly sideOrder?: number
  readonly doorOrders?: readonly [number, number]
  /** The zone F0113 draws a visible teleporter's field in (the square's wall zone). */
  readonly fieldZone?: number
  readonly alcove?: boolean
  readonly always?: number
  /** Wall bitmap and zone; centre walls are blitted without transparency (F0765). */
  readonly wall?: { readonly wall: Wall; readonly zone: number; readonly opaque?: boolean }
  /** Stairs seen from the front (C19), going up / down. */
  readonly stairsUp?: readonly Draw[]
  readonly stairsDown?: readonly Draw[]
  /** Stairs seen from the side (C18), going up / down. */
  readonly stairsSideUp?: readonly Draw[]
  readonly stairsSideDown?: readonly Draw[]
  /** A door seen from the front (C17): the frame pieces, and F0111's zone and door bitmap depth (0 D3, 1 D2, 2 D1). */
  readonly doorFrames?: readonly Draw[]
  readonly door?: { readonly zone: number; readonly depth: number }
  /** A door seen from the side (C16). */
  readonly doorSide?: readonly Draw[]
  /** An open pit (C02): visible / invisible bitmap (no invisible one: not drawn when invisible, as at D3). */
  readonly pit?: { readonly zone: number; readonly visible: Source; readonly invisible?: Source }
  /** F0112: the hole of an open pit on the level above. */
  readonly ceilingPit?: Draw
  /**
   * Which aspects reach F0112: D2 and D1 squares call it for everything but
   * plain walls, D0L / D0R only for corridor, pit, teleporter and a door
   * seen side-on, D0C always.
   */
  readonly ceilingPitOn?: 'notWall' | 'floorOrDoorSide' | 'always'
  /** F0107: the wall faces seen (C00..C14_VIEW_WALL_*), in drawing order. */
  readonly viewWalls?: readonly { readonly face: 'left' | 'front' | 'right'; readonly view: number }[]
  /** F0108: C00..C10_VIEW_FLOOR_* for the floor ornament of a non-wall square. */
  readonly viewFloor?: number
  /** F0110: C0..C3_VIEW_DOOR_BUTTON_* of a door seen from the front with a button. */
  readonly doorButton?: number
}

const SQUARES: readonly ViewSquare[] = [
  // F0128 first calls F0115 for the D4 squares, where only explosions can show.
  { forward: 4, right: -1, index: ViewSquareIndex.D4L, always: 0x0001 },
  { forward: 4, right: 1, index: ViewSquareIndex.D4R, always: 0x0001 },
  { forward: 4, right: 0, index: ViewSquareIndex.D4C, always: 0x0001 },
  { // F0676 D3L2
    forward: 3, right: -2,
    index: ViewSquareIndex.D3L2, floorOrder: 0x3421, sideOrder: 0x0321, doorOrders: [0x0218, 0x0349],
    viewWalls: [{ face: 'right', view: 0 }], viewFloor: 0,
    wall: { wall: Wall.D3L2, zone: 702 },
    stairsUp: [at(NEG.StairsUpD3L2, 800)], stairsDown: [at(NEG.StairsDownD3L2, 813)],
    door: { zone: 3700, depth: 0 },
    pit: { zone: 850, visible: src(PIT.D3L2) },
  },
  { // F0677 D3R2
    forward: 3, right: 2,
    index: ViewSquareIndex.D3R2, floorOrder: 0x4312, sideOrder: 0x0412, doorOrders: [0x0128, 0x0439],
    viewWalls: [{ face: 'left', view: 1 }], viewFloor: 1,
    wall: { wall: Wall.D3R2, zone: 703 },
    stairsUp: [at(flip(NEG.StairsUpD3R2), 801)], stairsDown: [at(flip(NEG.StairsDownD3R2), 814)],
    door: { zone: 3710, depth: 0 },
    pit: { zone: 851, visible: flip(src(PIT.D3L2)) },
  },
  { // F0116 D3L
    forward: 3, right: -1,
    index: ViewSquareIndex.D3L, floorOrder: 0x3421, sideOrder: 0x0321, doorOrders: [0x0218, 0x0349], alcove: true,
    viewWalls: [{ face: 'right', view: 2 }, { face: 'front', view: 4 }], viewFloor: 2,
    wall: { wall: Wall.D3L, zone: 705 },
    stairsUp: [at(stairs(Stairs.UpFrontD3L), 802)], stairsDown: [at(stairs(Stairs.DownFrontD3L), 815)],
    doorFrames: [at(NEG.DoorFrameLeftD3L, 718), at(flip(NEG.DoorFrameRightD3L), 719)],
    door: { zone: 3720, depth: 0 },
    pit: { zone: 852, visible: src(PIT.D3L) },
  },
  { // F0117 D3R
    forward: 3, right: 1,
    index: ViewSquareIndex.D3R, floorOrder: 0x4312, sideOrder: 0x0412, doorOrders: [0x0128, 0x0439], alcove: true,
    viewWalls: [{ face: 'left', view: 3 }, { face: 'front', view: 6 }], viewFloor: 4, doorButton: 0,
    wall: { wall: Wall.D3R, zone: 706 },
    stairsUp: [at(flip(stairs(Stairs.UpFrontD3L)), 804)], stairsDown: [at(flip(stairs(Stairs.DownFrontD3L)), 817)],
    doorFrames: [at(NEG.DoorFrameLeftD3R, 720), at(flip(NEG.DoorFrameLeftD3L), 721)],
    door: { zone: 3740, depth: 0 },
    pit: { zone: 854, visible: flip(src(PIT.D3L)) },
  },
  { // F0118 D3C
    forward: 3, right: 0,
    index: ViewSquareIndex.D3C, floorOrder: 0x3421, doorOrders: [0x0218, 0x0349], alcove: true,
    viewWalls: [{ face: 'front', view: 5 }], viewFloor: 3, doorButton: 1,
    wall: { wall: Wall.D3C, zone: 704, opaque: true },
    stairsUp: [at(stairs(Stairs.UpFrontD3C), 803)], stairsDown: [at(stairs(Stairs.DownFrontD3C), 816)],
    doorFrames: [at(NEG.DoorFrameLeftD3C, 722), at(flip(NEG.DoorFrameLeftD3C), 723)],
    door: { zone: 3730, depth: 0 },
    pit: { zone: 853, visible: src(PIT.D3C) },
  },
  { forward: 2, right: -2, index: ViewSquareIndex.D2L2, wall: { wall: Wall.D2L2, zone: 707 } }, // F0678 D2L2
  { forward: 2, right: 2, index: ViewSquareIndex.D2R2, wall: { wall: Wall.D2R2, zone: 708 } }, // F0679 D2R2
  { // F0119 D2L
    forward: 2, right: -1,
    index: ViewSquareIndex.D2L, floorOrder: 0x3421, sideOrder: 0x0342, doorOrders: [0x0218, 0x0349], alcove: true,
    viewWalls: [{ face: 'right', view: 7 }, { face: 'front', view: 9 }], viewFloor: 5,
    wall: { wall: Wall.D2L, zone: 710 },
    stairsUp: [at(stairs(Stairs.UpFrontD2L), 805)], stairsDown: [at(stairs(Stairs.DownFrontD2L), 818)],
    stairsSideUp: [at(stairs(Stairs.SideD2L), 826)], stairsSideDown: [at(stairs(Stairs.SideD2L), 826)],
    doorFrames: [at(NEG.DoorFrameTopD2L, 729)],
    door: { zone: 3750, depth: 1 },
    pit: { zone: 855, visible: src(PIT.D2L), invisible: src(PIT.InvisibleD2L) },
    ceilingPit: at(src(CEILING_PIT.D2L), 864),
  },
  { // F0120 D2R
    forward: 2, right: 1,
    index: ViewSquareIndex.D2R, floorOrder: 0x4312, sideOrder: 0x0431, doorOrders: [0x0128, 0x0439], alcove: true,
    viewWalls: [{ face: 'left', view: 8 }, { face: 'front', view: 11 }], viewFloor: 7,
    wall: { wall: Wall.D2R, zone: 711 },
    stairsUp: [at(flip(stairs(Stairs.UpFrontD2L)), 807)], stairsDown: [at(flip(stairs(Stairs.DownFrontD2L)), 820)],
    stairsSideUp: [at(flip(stairs(Stairs.SideD2L)), 827)], stairsSideDown: [at(flip(stairs(Stairs.SideD2L)), 827)],
    doorFrames: [at(NEG.DoorFrameTopD2R, 731)],
    door: { zone: 3770, depth: 1 },
    pit: { zone: 857, visible: flip(src(PIT.D2L)), invisible: flip(src(PIT.InvisibleD2L)) },
    ceilingPit: at(flip(src(CEILING_PIT.D2L)), 866),
  },
  { // F0121 D2C
    forward: 2, right: 0,
    index: ViewSquareIndex.D2C, floorOrder: 0x3421, doorOrders: [0x0218, 0x0349], alcove: true,
    viewWalls: [{ face: 'front', view: 10 }], viewFloor: 6, doorButton: 2,
    wall: { wall: Wall.D2C, zone: 709, opaque: true },
    stairsUp: [at(stairs(Stairs.UpFrontD2C), 806)], stairsDown: [at(stairs(Stairs.DownFrontD2C), 819)],
    doorFrames: [at(NEG.DoorFrameTopD2LCR, 730), at(NEG.DoorFrameLeftD2C, 724), at(flip(NEG.DoorFrameLeftD2C), 725)],
    door: { zone: 3760, depth: 1 },
    pit: { zone: 856, visible: src(PIT.D2C), invisible: src(PIT.InvisibleD2C) },
    ceilingPit: at(src(CEILING_PIT.D2C), 865),
  },
  { // F0122 D1L
    forward: 1, right: -1,
    index: ViewSquareIndex.D1L, floorOrder: 0x0032, sideOrder: 0x0032, doorOrders: [0x0028, 0x0039],
    viewWalls: [{ face: 'right', view: 12 }], viewFloor: 8,
    wall: { wall: Wall.D1L, zone: 713 },
    stairsUp: [at(stairs(Stairs.UpFrontD1L), 808)], stairsDown: [at(stairs(Stairs.DownFrontD1L), 821)],
    stairsSideUp: [at(stairs(Stairs.UpSideD1L), 828)], stairsSideDown: [at(stairs(Stairs.DownSideD1L), 830)],
    doorFrames: [at(NEG.DoorFrameTopD1L, 732)],
    door: { zone: 3780, depth: 2 },
    pit: { zone: 858, visible: src(PIT.D1L), invisible: src(PIT.InvisibleD1L) },
    ceilingPit: at(src(CEILING_PIT.D1L), 867),
  },
  { // F0123 D1R
    forward: 1, right: 1,
    index: ViewSquareIndex.D1R, floorOrder: 0x0041, sideOrder: 0x0041, doorOrders: [0x0018, 0x0049],
    viewWalls: [{ face: 'left', view: 13 }], viewFloor: 10,
    wall: { wall: Wall.D1R, zone: 714 },
    stairsUp: [at(flip(stairs(Stairs.UpFrontD1L)), 810)], stairsDown: [at(flip(stairs(Stairs.DownFrontD1L)), 823)],
    stairsSideUp: [at(flip(stairs(Stairs.UpSideD1L)), 829)], stairsSideDown: [at(flip(stairs(Stairs.DownSideD1L)), 831)],
    doorFrames: [at(NEG.DoorFrameTopD1R, 734)],
    door: { zone: 3800, depth: 2 },
    pit: { zone: 860, visible: flip(src(PIT.D1L)), invisible: flip(src(PIT.InvisibleD1L)) },
    ceilingPit: at(flip(src(CEILING_PIT.D1L)), 869),
  },
  { // F0124 D1C
    forward: 1, right: 0,
    index: ViewSquareIndex.D1C, floorOrder: 0x3421, doorOrders: [0x0218, 0x0349], alcove: true,
    viewWalls: [{ face: 'front', view: VIEW_WALL_D1C_FRONT }], viewFloor: 9, doorButton: 3,
    wall: { wall: Wall.D1C, zone: 712, opaque: true },
    stairsUp: [at(stairs(Stairs.UpFrontD1C), 809)], stairsDown: [at(stairs(Stairs.DownFrontD1C), 822)],
    doorFrames: [at(NEG.DoorFrameTopD1LCR, 733), at(NEG.DoorFrameLeftD1C, 726), at(NEG.DoorFrameRightD1C, 727)],
    door: { zone: 3790, depth: 2 },
    pit: { zone: 859, visible: src(PIT.D1C), invisible: src(PIT.InvisibleD1C) },
    ceilingPit: at(src(CEILING_PIT.D1C), 868),
  },
  { // F0125 D0L
    forward: 0, right: -1,
    index: ViewSquareIndex.D0L, floorOrder: 0x0002, sideOrder: 0x0002,
    wall: { wall: Wall.D0L, zone: 716 },
    stairsSideUp: [at(stairs(Stairs.SideD0L), 832)], stairsSideDown: [at(stairs(Stairs.SideD0L), 832)],
    pit: { zone: 861, visible: src(PIT.D0L), invisible: src(PIT.InvisibleD0L) },
    ceilingPit: at(src(CEILING_PIT.D0L), 870),
    ceilingPitOn: 'floorOrDoorSide',
  },
  { // F0126 D0R
    forward: 0, right: 1,
    index: ViewSquareIndex.D0R, floorOrder: 0x0001, sideOrder: 0x0001,
    wall: { wall: Wall.D0R, zone: 717 },
    stairsSideUp: [at(flip(stairs(Stairs.SideD0L)), 833)], stairsSideDown: [at(flip(stairs(Stairs.SideD0L)), 833)],
    pit: { zone: 863, visible: flip(src(PIT.D0L)), invisible: flip(src(PIT.InvisibleD0L)) },
    ceilingPit: at(flip(src(CEILING_PIT.D0L)), 872),
    ceilingPitOn: 'floorOrDoorSide',
  },
  { // F0127 D0C: the party's own square
    forward: 0, right: 0,
    index: ViewSquareIndex.D0C, always: 0x0021, fieldZone: 715,
    stairsUp: [at(stairs(Stairs.UpFrontD0CLeft), 811), at(flip(stairs(Stairs.UpFrontD0CLeft)), 812)],
    stairsDown: [at(stairs(Stairs.DownFrontD0CLeft), 824), at(flip(stairs(Stairs.DownFrontD0CLeft)), 825)],
    doorSide: [at(NEG.DoorFrameFrontD0C, 728)],
    pit: { zone: 862, visible: src(PIT.D0C), invisible: src(PIT.InvisibleD0C) },
    ceilingPit: at(src(CEILING_PIT.D0C), 871),
    ceilingPitOn: 'always',
  },
]

/** G0021_aaui_Graphic562_Palette_DungeonView from A36M DATA.C: Amiga $0RGB, brightest first. */
export const DUNGEON_VIEW_PALETTES: readonly (readonly number[])[] = [
  [0x000, 0x666, 0x888, 0x620, 0x0cc, 0x840, 0x080, 0x0c0, 0xf00, 0xfa0, 0xc86, 0xff0, 0x444, 0xaaa, 0x00f, 0xfff],
  [0x000, 0x444, 0x666, 0x620, 0x0cc, 0x820, 0x060, 0x0a0, 0xc00, 0x000, 0x000, 0xfc0, 0x222, 0x888, 0x00c, 0xccc],
  [0x000, 0x222, 0x444, 0x420, 0x0cc, 0x620, 0x040, 0x080, 0xa00, 0x000, 0x000, 0xfa0, 0x000, 0x666, 0x00a, 0xaaa],
  [0x000, 0x000, 0x222, 0x200, 0x0cc, 0x420, 0x020, 0x060, 0x800, 0x000, 0x000, 0xc80, 0x000, 0x444, 0x008, 0x888],
  [0x000, 0x000, 0x000, 0x000, 0x0cc, 0x200, 0x000, 0x040, 0x600, 0x000, 0x000, 0xa60, 0x000, 0x222, 0x006, 0x666],
  [0x000, 0x000, 0x000, 0x000, 0x0cc, 0x000, 0x000, 0x020, 0x400, 0x000, 0x000, 0x640, 0x000, 0x000, 0x004, 0x444],
]
/**
 * G0220_as_Graphic558_CreatureReplacementColorSets from A36M DUNVIEW.C: the
 * six palettes' colour for 9 or 10, and the index it becomes in creatures
 * shrunk to D2 / D3.
 */
export const REPLACEMENT_COLOR_SETS: readonly { readonly rgb: readonly number[]; readonly d2: number; readonly d3: number }[] = [
  { rgb: [0xca0, 0xa80, 0x860, 0x640, 0x420, 0x200], d2: 9, d3: 9 }, { rgb: [0x060, 0x040, 0x020, 0x000, 0x000, 0x000], d2: 0, d3: 0 },
  { rgb: [0x860, 0x640, 0x420, 0x200, 0x000, 0x000], d2: 10, d3: 10 }, { rgb: [0x640, 0x420, 0x200, 0x000, 0x000, 0x000], d2: 9, d3: 0 },
  { rgb: [0x00a, 0x008, 0x006, 0x004, 0x002, 0x000], d2: 9, d3: 10 }, { rgb: [0x008, 0x006, 0x004, 0x002, 0x000, 0x000], d2: 10, d3: 0 },
  { rgb: [0x808, 0x606, 0x404, 0x202, 0x000, 0x000], d2: 9, d3: 0 }, { rgb: [0xa0a, 0x808, 0x606, 0x404, 0x202, 0x000], d2: 10, d3: 9 },
  { rgb: [0xfa0, 0xc80, 0xa60, 0x840, 0x620, 0x400], d2: 10, d3: 5 }, { rgb: [0xf80, 0xc60, 0xa40, 0x820, 0x600, 0x200], d2: 5, d3: 3 },
  { rgb: [0x800, 0x600, 0x400, 0x200, 0x000, 0x000], d2: 10, d3: 10 }, { rgb: [0x600, 0x400, 0x200, 0x000, 0x000, 0x000], d2: 12, d3: 0 },
  { rgb: [0xc86, 0xa64, 0x842, 0x620, 0x400, 0x200], d2: 10, d3: 5 },
]
/** G0222 / G0221: creature palette changes at D2 / D3, before the map's replacement colours. */
const CREATURE_PALETTE_D2: readonly number[] = [0, 1, 2, 3, 4, 3, 6, 7, 5, 0, 0, 11, 12, 13, 14, 15]
const CREATURE_PALETTE_D3: readonly number[] = [0, 12, 1, 3, 4, 3, 0, 6, 3, 0, 0, 11, 0, 2, 0, 13]

interface MapColors {
  /** The six dungeon view palettes as 24-bit RGB. */
  readonly view: Uint32Array[]
  readonly creatureD2: readonly number[]
  readonly creatureD3: readonly number[]
}

/**
 * F0096's colour part: colours 9 (gold) and 10 (flesh) start as replacement
 * sets 8 and 12, then each creature type allowed on the map may replace
 * them (F0093), in the six view palettes and in the D2 / D3 creature
 * palette changes.
 */
function mapColors(creatureTypes: readonly number[]): MapColors {
  const palettes = DUNGEON_VIEW_PALETTES.map((p) => [...p])
  const creatureD2 = [...CREATURE_PALETTE_D2]
  const creatureD3 = [...CREATURE_PALETTE_D3]
  const apply = (color: number, index: number) => {
    const set = REPLACEMENT_COLOR_SETS[index]
    palettes.forEach((p, i) => (p[color] = set.rgb[i]))
    creatureD2[color] = set.d2
    creatureD3[color] = set.d3
  }
  apply(9, 8)
  apply(10, 12)
  for (const type of creatureTypes) {
    const indices = CREATURE_ASPECTS[CREATURE_INFO[type].aspectIndex].replacementColorSetIndices
    if (indices & 0x0f) apply(9, (indices & 0x0f) - 1)
    if (indices >> 4) apply(10, (indices >> 4) - 1)
  }
  // Amiga 4-bit channels: 0-15 -> 0-255.
  const view = palettes.map((p) => Uint32Array.from(p, (c) => (((c >> 8) & 15) * 17 << 16) | (((c >> 4) & 15) * 17 << 8) | ((c & 15) * 17)))
  return { view, creatureD2, creatureD3 }
}

/** M036 door states: C0 open .. C4 closed, C5 destroyed. */
const DOOR_STATE_OPEN = 0
const DOOR_STATE_CLOSED = 4
/** F0111: zone offset of the right half of an opening split door, and of its left half after that. */
const ZONE_DOOR_RIGHT_HALF = 6
const ZONE_DOOR_LEFT_HALF = 3

/** What drawing the view needs of the party: where it stands and looks, Thieves Eye, and its footprints. */
export type ViewParty = Pick<Party, 'x' | 'y' | 'direction' | 'thievesEyeCount'> & FootprintsView

export interface ViewContentsA36M {
  /** G0304_i_DungeonViewPaletteIndex: 0 brightest .. 5 darkest. */
  readonly paletteIndex: number
  /** F0112: whether the square on the level above is an open pit. */
  readonly ceilingPitAt: (x: number, y: number) => boolean
  /** The game tick, for F0111's random flips of animated doors. */
  readonly gameTime: number
  readonly floorItemsAt: (x: number, y: number) => readonly FloorItem[]
  /** F0175_GROUP_GetThing. */
  readonly groupAt: (x: number, y: number) => Group | undefined
  /** F0176_GROUP_GetCreatureOrdinalInCell. */
  readonly creatureOrdinalInCell: (group: Group, cell: number) => number
  /** Projectiles and explosions on the map. */
  readonly projectiles: readonly Projectile[]
  readonly explosions: readonly Explosion[]
}

export class ViewportA36M {
  /** G0296_puc_Bitmap_Viewport: one palette index per pixel. */
  readonly pixels = new Uint8Array(VIEWPORT_WIDTH * VIEWPORT_HEIGHT)
  /** G0407_s_Party.Event73Count_ThievesEye while drawing: the view shows through the wall or door ahead. */
  private thievesEye = false
  /** The party being drawn for (its scents give footprints), and G0076_B_UseFlippedWallAndFootprintsBitmaps. */
  private party: ViewParty | null = null
  private flipped = false
  private readonly data: A36MData
  private readonly colors = new WeakMap<DungeonMap, MapColors>()
  /** The current map's colours, for the creatures drawn by things.ts. */
  private mapColors: MapColors = mapColors([])

  constructor(data: A36MData, objectGrabBoxes: (Box | null)[] = [null, null, null, null, null]) {
    this.data = data
    this.objectGrabBoxes = objectGrabBoxes
  }

  /**
   * F0128_DUNGEONVIEW_Draw_CPSF into `pixels`. The screen shows them with
   * palette(paletteIndex) (F0097_DUNGEONVIEW_DrawViewport).
   */
  draw(map: DungeonMap, party: ViewParty, contents: ViewContentsA36M): void {
    const { direction, x, y } = party
    const flipped = ((x + y + direction) & 1) === 1
    this.thievesEye = party.thievesEyeCount > 0
    this.party = party
    this.flipped = flipped
    this.frontOrnamentBox = null
    this.frontOrnament = null
    this.objectGrabBoxes.fill(null)
    // Fields shimmer once per game tick (each time the original redraws the view), not every frame.
    this.seed = (contents.gameTime * 2654435761 + x * 31 + y * 17 + direction) >>> 0 || 1
    let colors = this.colors.get(map)
    if (!colors) {
      colors = mapColors(map.creatureTypes)
      this.colors.set(map, colors)
    }
    this.mapColors = colors
    // F0098: the black area is cleared, then F0128 blits ceiling and floor, one of them mirrored.
    this.pixels.fill(0)
    if (flipped) {
      this.blit(this.data.bitmap(CEILING_GRAPHIC), ZONE_CEILING, NO_TRANSPARENCY)
      this.blit(this.data.flippedBitmap(FLOOR_GRAPHIC), ZONE_FLOOR, COLOR_FLESH)
    } else {
      this.blit(this.data.flippedBitmap(CEILING_GRAPHIC), ZONE_CEILING, COLOR_FLESH)
      this.blit(this.data.bitmap(FLOOR_GRAPHIC), ZONE_FLOOR, NO_TRANSPARENCY)
    }
    for (const square of SQUARES) {
      const sq = relativeSquare(direction, square.forward, square.right, x, y)
      this.drawSquare(map, square, sq.x, sq.y, direction, flipped, contents)
    }
  }

  /** G0021_aaui_Graphic562_Palette_DungeonView[paletteIndex] with the last drawn map's replacement colours (F0093), as 24-bit RGB. */
  palette(paletteIndex: number): Uint32Array {
    return this.mapColors.view[paletteIndex]
  }

  /**
   * G2210_aai_XYZ_DungeonViewClickable[C05_VIEW_CELL_DOOR_BUTTON_OR_WALL_ORNAMENT]
   * from the last draw: the D1C wall ornament or door button (viewport-local),
   * or null.
   */
  frontOrnamentBox: Box | null = null
  /** The global index of the ornament on the wall ahead, from the last draw (for G0286 / G0288: alcove, fountain). */
  frontOrnament: number | null = null
  /**
   * G2210_aai_XYZ_DungeonViewClickable for view cells 0-3 from the last
   * draw: where the top object of each reachable pile is (viewport-local).
   */
  readonly objectGrabBoxes: (Box | null)[]
  private readonly derived = new Map<string, Bitmap>()
  private readonly painter: ThingPainter = {
    bitmap: (graphic) => this.data.bitmap(graphic),
    scaled: (graphic, flip, scale, palette) => this.scaledThing(graphic, flip, scale, palette),
    blit: (bitmap, zone, transparent, shiftX, shiftY) => this.blit(bitmap, zone, transparent, 0, shiftX, shiftY),
    creaturePalette: (depth) => (depth === 2 ? this.mapColors.creatureD2 : this.mapColors.creatureD3),
    drawFluxcage: (viewSquare) => {
      const index = FIELD_ASPECT_INDEX[viewSquare]
      if (index >= 0) this.drawField(index, ZONE_FIRST_FIELD + index, true)
    },
    drawExplosionPattern: (graphic, palette) => {
      let source = this.data.bitmap(graphic)
      if (palette) source = { ...source, pixels: source.pixels.map((c) => palette[c]) }
      const box = this.data.layout.zone(ZONE_EXPLOSION_PATTERN_D0C)
      if (box) this.fillWithPattern(source, box, null, COLOR_FLESH, this.random(4) + EXPLOSION_PATTERN_LAST_UNIT, this.random(64))
    },
  }
  /** Seed of the visual-only random numbers (F0113 / F0115's M003 / M005), reset each game tick. */
  private seed = 1

  /** One of F0676-F0679 / F0116-F0127, by the square's aspect (F0172). */
  private drawSquare(map: DungeonMap, square: ViewSquare, x: number, y: number, direction: Direction, flipped: boolean, contents: ViewContentsA36M): void {
    const things = (order: number | undefined) => {
      if (order === undefined) return
      const squareThings: SquareThings = {
        items: contents.floorItemsAt(x, y),
        group: contents.groupAt(x, y),
        creatureOrdinalInCell: contents.creatureOrdinalInCell,
        projectiles: contents.projectiles.filter((p) => p.x === x && p.y === y),
        explosions: contents.explosions.filter((e) => e.x === x && e.y === y),
        x,
        y,
      }
      drawSquareThings(this.painter, squareThings, direction, square.index, order, this.objectGrabBoxes)
    }
    if (square.always !== undefined && square.forward === 4) {
      things(square.always)
      return
    }
    // F0172: a closed fake wall is drawn as wall, an open one as corridor.
    const type = getSquareAspectType(map, x, y)
    const stairs = getStairs(map, x, y)
    const door = type === Element.Door ? getDoor(map, x, y) : undefined
    // Whether this aspect reaches F0112 (see ViewSquare.ceilingPitOn).
    const on = square.ceilingPitOn ?? 'notWall'
    let ceilingPit = true
    if (stairs) {
      if (on === 'floorOrDoorSide') ceilingPit = false
      // F0172: stairs are seen from the front when the party faces along them.
      const front = stairs.northSouth === (direction % 2 === 0)
      this.drawAll(front ? (stairs.up ? square.stairsUp : square.stairsDown) : stairs.up ? square.stairsSideUp : square.stairsSideDown)
      this.drawFloorOrnament(map, x, y, square.viewFloor)
      if (ceilingPit && square.ceilingPit && contents.ceilingPitAt(x, y)) this.drawSource(square.ceilingPit, square.ceilingPit.zone)
      ceilingPit = false
      things(front ? square.floorOrder : square.sideOrder)
    } else if (type === Element.Wall) {
      // F0124: with Thieves Eye, what lies beyond the D1C wall is kept and shows through the hole after the wall is drawn.
      const visibleArea = this.thievesEye && square.index === ViewSquareIndex.D1C ? this.thievesEyeVisibleArea() : null
      if (square.wall) this.blit(this.wallBitmap(square.wall.wall, flipped), square.wall.zone, square.wall.opaque ? NO_TRANSPARENCY : COLOR_FLESH)
      let alcove = false
      for (const { face, view } of square.viewWalls ?? []) {
        const offset = face === 'front' ? 2 : face === 'right' ? 1 : 3
        const isAlcove = this.drawWallOrnament(map, x, y, normalizeDirection(direction + offset), view)
        if (face === 'front') alcove = isAlcove
      }
      ceilingPit = on === 'always'
      if (alcove && square.alcove) {
        if (ceilingPit || on === 'notWall') this.drawCeilingPit(square, x, y, contents)
        ceilingPit = false
        things(0)
      }
      if (visibleArea) this.copyRect(visibleArea, 0, 0, THIEVES_EYE_AREA.x, THIEVES_EYE_AREA.y, visibleArea.width, visibleArea.height, COLOR_GOLD)
    } else if (door) {
      this.drawFloorOrnament(map, x, y, square.viewFloor, true)
      if (isDoorFacing(door, direction)) {
        if (on === 'floorOrDoorSide') ceilingPit = false
        if (square.doorOrders) things(square.doorOrders[0])
        this.drawAll(square.doorFrames)
        if (door.button && square.doorButton !== undefined) this.drawDoorButton(square.doorButton)
        if (square.door) this.drawDoor(door, square.door.zone, square.door.depth, x, y, contents.gameTime)
        if (ceilingPit) this.drawCeilingPit(square, x, y, contents)
        ceilingPit = false
        if (square.doorOrders) things(square.doorOrders[1])
      } else {
        if (this.thievesEye && square.index === ViewSquareIndex.D0C) this.drawThievesEyeDoorFrame()
        else this.drawAll(square.doorSide)
        if (ceilingPit) this.drawCeilingPit(square, x, y, contents)
        ceilingPit = false
        things(square.sideOrder)
      }
    } else {
      // F0172: a closed pit is drawn as corridor.
      const attributes = getSquareAttributes(map, x, y)
      if (type === Element.Pit && square.pit && attributes & SquareMask.PitOpen) {
        const pit = attributes & SquareMask.PitInvisible ? square.pit.invisible : square.pit.visible
        if (pit) this.drawSource(pit, square.pit.zone)
      }
      // F0172: footprints show but on open pits that aren't imaginary, and on open fake walls that allow them.
      const footprintsAllowed =
        getSquareType(map, x, y) === Element.FakeWall
          ? (attributes & SquareMask.FakeWallFootprintsAllowed) !== 0
          : type !== Element.Pit || !(attributes & SquareMask.PitOpen) || (attributes & SquareMask.PitImaginary) !== 0
      this.drawFloorOrnament(map, x, y, square.viewFloor, footprintsAllowed) // drawn over open pits too (BUG0_64)
      if (ceilingPit) this.drawCeilingPit(square, x, y, contents)
      ceilingPit = false
      things(square.floorOrder)
    }
    if (ceilingPit) this.drawCeilingPit(square, x, y, contents)
    // F0127: D0C draws its things whatever the square.
    if (square.always !== undefined) things(square.always)
    // F0172: a teleporter only shows (as a field over everything on it) when open and visible.
    const field = SquareMask.TeleporterOpen | SquareMask.TeleporterVisible
    if (type === Element.Teleporter && (getSquareAttributes(map, x, y) & field) === field) {
      const index = FIELD_ASPECT_INDEX[square.index]
      const zone = square.fieldZone ?? square.wall?.zone
      if (index >= 0 && zone !== undefined) this.drawField(index, zone, false)
    }
  }

  /**
   * F0113_DUNGEONVIEW_DrawField: the 32 x 32 teleporter (or Fluxcage) field
   * pattern fills the zone, shaped by the aspect's mask (mirrored on the
   * left-hand squares) unless the aspect says not to.
   */
  private drawField(index: number, zone: number, fluxcage: boolean): void {
    const [native, lastUnit, transparentByte, maskByte, width, height] = FIELD_ASPECTS[index]
    const box = this.data.layout.resolve(zone, 0, 0, width, height)
    if (!box) return
    const useMask = transparentByte !== 0xff && !(transparentByte & 0x80) && maskByte !== 0xff
    const mask = useMask ? (maskByte & 0x80 ? this.data.flippedBitmap(FIRST_FIELD_MASK_GRAPHIC + (maskByte & 0x7f)) : this.data.bitmap(FIRST_FIELD_MASK_GRAPHIC + (maskByte & 0x7f))) : null
    const transparent = transparentByte === 0xff ? NO_TRANSPARENCY : transparentByte & 0x7f
    const source = this.data.bitmap(FIRST_FIELD_GRAPHIC + native + (fluxcage ? 1 : 0))
    this.fillWithPattern(source, box, mask, transparent, this.random(2) + lastUnit, this.random(32))
  }

  /**
   * F0133_VIDEO_BlitBoxFilledWithMaskedBitmap: fill the box with `source`
   * read as a stream of 16-pixel units, starting at unit `firstUnit` and
   * wrapping back to unit 0 after `lastUnit`, so the pattern never lines
   * up. Where the mask is 0 (or the pixel is `transparent`) the view shows
   * through.
   */
  private fillWithPattern(source: Bitmap, box: { x: number; y: number; width: number; height: number }, mask: Bitmap | null, transparent: number, lastUnit: number, firstUnit: number): void {
    const unitsPerRow = source.width / UNIT
    let unit = firstUnit
    for (let row = 0; row < box.height; row++) {
      for (let x0 = 0; x0 < box.width; x0 += UNIT) {
        const sourceRow = Math.floor(unit / unitsPerRow) % source.height
        const sourceX = (unit % unitsPerRow) * UNIT
        for (let i = 0; i < UNIT && x0 + i < box.width; i++) {
          const x = box.x + x0 + i
          const y = box.y + row
          if (x < 0 || x >= VIEWPORT_WIDTH || y < 0 || y >= VIEWPORT_HEIGHT) continue
          if (mask && !mask.pixels[row * mask.width + x0 + i]) continue
          const c = source.pixels[sourceRow * source.width + sourceX + i]
          if (c !== transparent) this.pixels[y * VIEWPORT_WIDTH + x] = c
        }
        if (++unit > lastUnit) unit = 0
      }
    }
  }

  /** A visual-only random number 0 .. n - 1 (xorshift), so the game's random sequence is left alone. */
  private random(n: number): number {
    let s = this.seed
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.seed = s >>> 0
    return this.seed % n
  }

  /** F0112_DUNGEONVIEW_DrawCeilingPit for the square's view. */
  private drawCeilingPit(square: ViewSquare, x: number, y: number, contents: ViewContentsA36M): void {
    if (square.ceilingPit && contents.ceilingPitAt(x, y)) this.drawSource(square.ceilingPit, square.ceilingPit.zone)
  }

  /** F0675 for things: native size (with flips) at scale 32 without palette changes, else shrunk. Cached. */
  private scaledThing(graphic: number, flip: number, scale: number, palette: readonly number[] | null): Bitmap {
    const key = `t|${graphic}|${flip}|${scale}|${palette?.join(',') ?? ''}`
    let bitmap = this.derived.get(key)
    if (!bitmap) {
      const native = this.data.bitmap(graphic)
      bitmap = scale === 32 && !palette ? native : shrinkBitmap(native, Math.max(1, scaled(native.width, scale)), Math.max(1, scaled(native.height, scale)), palette ?? undefined)
      if (flip & 1) bitmap = flipBitmap(bitmap, false)
      if (flip & 2) bitmap = flipBitmap(bitmap, true)
      this.derived.set(key, bitmap)
    }
    return bitmap
  }

  /**
   * F0111_DUNGEONVIEW_DrawDoor: the door bitmap is copied and its ornament
   * drawn on the copy (F0109), or the destroyed-door mask that cuts the hole
   * (C5). A closed or destroyed door is drawn in `zone`; one in state 1-3
   * in zone + state, and if it splits, as two halves: the right half in
   * zone + state + 6, the left in zone + state + 3.
   */
  private drawDoor(door: Door, zone: number, depth: number, x: number, y: number, gameTime: number): void {
    const state = door.destroyed ? DOOR_STATE_CLOSED : Math.round(door.closed * DOOR_STATE_CLOSED)
    if (state === DOOR_STATE_OPEN) return
    let bitmap = copyBitmap(this.data.bitmap(FIRST_DOOR_SET_GRAPHIC + 3 * door.doorSet + depth))
    if (door.ornament !== null) this.drawDoorOrnament(bitmap, FIRST_DOOR_ORNAMENT_GRAPHIC + door.ornament, DOOR_ORNAMENT_COORDINATE_SETS[door.ornament], depth)
    if (door.animated) {
      // M004_RANDOM(4) on each redraw: bit 0 mirrors left to right, bit 1 upside down. Stable within a tick here.
      const roll = ((gameTime * 31 + x * 7 + y * 13) >>> 0) % 4
      if (roll & 1) bitmap = flipBitmap(bitmap, false)
      if (roll & 2) bitmap = flipBitmap(bitmap, true)
    }
    // BUG0_83: the Thieves Eye hole is cut before the door opens, so it moves with the door.
    if (this.thievesEye && zone === ZONE_DOOR_D1C) this.drawDoorOrnament(bitmap, DOOR_MASK_THIEVES_EYE_GRAPHIC, DOOR_MASK_COORDINATE_SET, depth)
    if (door.destroyed) this.drawDoorOrnament(bitmap, DOOR_MASK_DESTROYED_GRAPHIC, DOOR_MASK_COORDINATE_SET, depth)
    if (state === DOOR_STATE_CLOSED) {
      this.blit(bitmap, zone, COLOR_FLESH)
      return
    }
    zone += state
    if (door.mechanism === 'vertical') {
      // Slides up: the zone's box clips what is still visible.
      this.blit(bitmap, zone, COLOR_FLESH)
      return
    }
    const half = bitmap.width >> 1
    this.blit(bitmap, zone + ZONE_DOOR_RIGHT_HALF, COLOR_FLESH, half, half)
    this.blit(bitmap, zone + ZONE_DOOR_LEFT_HALF, COLOR_FLESH, 0, half)
  }

  /**
   * F0109_DUNGEONVIEW_DrawDoorOrnament onto the door bitmap `door`: native
   * at D1, shrunk with palette changes at D2 / D3, gold transparent.
   */
  private drawDoorOrnament(door: Bitmap, graphic: number, coordinateSet: number, depth: number): void {
    const bitmap = depth === 2 ? this.data.bitmap(graphic) : this.scaled(graphic, false, depth === 0 ? SCALE_D3 : SCALE_D2, depth === 0 ? SCALE_D3 : SCALE_D2, depth === 0 ? PALETTE_DOOR_ORNAMENT_D3 : PALETTE_DOOR_ORNAMENT_D2)
    this.blit(bitmap, ZONE_DOOR_ORNAMENT + coordinateSet * 3 + depth, COLOR_GOLD, 0, 0, 0, 0, door)
  }

  /**
   * F0124's C001_DERIVED_BITMAP_THIEVES_EYE_VISIBLE_AREA: the part of the
   * view already drawn beyond the D1C wall (M710), with the hole in the
   * wall (C041) drawn over it: gold all around the hole, flesh in it.
   */
  private thievesEyeVisibleArea(): Bitmap {
    const { x, y, width, height } = THIEVES_EYE_AREA
    const area: Bitmap = { width, height, pixels: new Uint8Array(width * height) }
    this.copyRect({ width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT, pixels: this.pixels }, x, y, 0, 0, width, height, NO_TRANSPARENCY, area)
    this.copyRect(this.data.bitmap(HOLE_IN_WALL_GRAPHIC), 0, 0, 0, 0, width, height, COLOR_FLESH, area)
    return area
  }

  /**
   * F0127's door frame with Thieves Eye: the hole (M711, columns 32-63 of
   * C041) cut into a copy of the D0C door frame (C736), which is then drawn.
   */
  private drawThievesEyeDoorFrame(): void {
    const frame = copyBitmap(this.data.bitmap(NEG.DoorFrameFrontD0C.graphic))
    const hole = this.data.bitmap(HOLE_IN_WALL_GRAPHIC)
    const box = this.data.layout.resolve(ZONE_THIEVES_EYE_HOLE_IN_DOOR_FRAME, HOLE_IN_DOOR_FRAME.width, hole.height)
    if (box) this.copyRect(hole, box.sourceX + HOLE_IN_DOOR_FRAME.x, box.sourceY, box.x, box.y, box.width, box.height, COLOR_GOLD, frame)
    this.blit(frame, 728, COLOR_FLESH)
  }

  /** F0110_DUNGEONVIEW_DrawDoorButton: native at D1C, shrunk at D2C / D3C / D3R. */
  private drawDoorButton(view: number): void {
    const bitmap = view === 3 ? this.data.bitmap(DOOR_BUTTON_GRAPHIC) : view === 2 ? this.scaled(DOOR_BUTTON_GRAPHIC, false, SCALE_D2, SCALE_D2, PALETTE_WALL_ORNAMENT_D2) : this.scaled(DOOR_BUTTON_GRAPHIC, false, SCALE_D3, SCALE_D3, PALETTE_WALL_ORNAMENT_D3)
    const box = this.blit(bitmap, ZONE_DOOR_BUTTON + DOOR_BUTTON_COORDINATE_SET + view, COLOR_FLESH)
    if (view === 3 && box) this.frontOrnamentBox = box
  }

  /**
   * F0108_DUNGEONVIEW_DrawFloorOrnament (no footprints yet): one of the
   * ornament's 6 graphics per view floor, mirrored on the right-hand squares.
   */
  private drawFloorOrnament(map: DungeonMap, x: number, y: number, view: number | undefined, footprintsAllowed = false): void {
    if (view === undefined) return
    const ornament = getFloorOrnament(map, x, y)
    // F0172's MASK0x8000_FOOTPRINTS: Magic Footprints on a square the party stepped on since.
    const footprints = footprintsAllowed && this.party !== null && hasFootprints(this.party, map.index, x, y)
    const rightView = view === 10 || view === 7 || view === 4 || view === 1
    if (ornament !== null) {
      const graphic = FIRST_FLOOR_ORNAMENT_GRAPHIC + ornament * 6 + FLOOR_ORNAMENT_GRAPHIC_INCREMENT[view]
      this.blit(rightView ? this.data.flippedBitmap(graphic) : this.data.bitmap(graphic), ZONE_FLOOR_ORNAMENT + view, COLOR_FLESH)
    }
    if (footprints) {
      // F0108 with C15_FLOOR_ORNAMENT_FOOTPRINTS: mirrored on the right, and in the middle when the view is.
      const graphic = FOOTPRINTS_GRAPHIC + FLOOR_ORNAMENT_GRAPHIC_INCREMENT[view]
      const flip = rightView || (this.flipped && (view === 9 || view === 6 || view === 3))
      this.blit(flip ? this.data.flippedBitmap(graphic) : this.data.bitmap(graphic), ZONE_FLOOR_ORNAMENT + view, COLOR_FLESH)
    }
  }

  /**
   * F0107_DUNGEONVIEW_IsDrawnWallOrnamentAnAlcove_CPSF: the ornament (or
   * inscription) on one side of a wall square. Side views use the
   * ornament's first graphic, front views its second; D3 and D2 are shrunk
   * with palette changes, the right-hand squares' left faces mirrored. At
   * D1C a readable inscription is written in the inscription font instead,
   * and a Hall of Champions portrait is drawn over the ornament (BUG0_05).
   * Returns whether it is an alcove.
   */
  private drawWallOrnament(map: DungeonMap, x: number, y: number, side: Direction, view: number): boolean {
    const inscription = getInscription(map, x, y, side)
    const ornament = inscription ? INSCRIPTION_ORNAMENT : getWallOrnament(map, x, y, side)
    if (ornament === null) return false
    const zone = ZONE_WALL_ORNAMENT + WALL_ORNAMENT_COORDINATE_SETS[ornament] * 15 + view
    const native = FIRST_WALL_ORNAMENT_GRAPHIC + ornament * 2
    let bitmap: Bitmap
    if (view >= 12) {
      if (view === VIEW_WALL_D1C_FRONT && inscription) {
        this.drawInscription(inscription.lines)
        return false
      }
      const front = view === VIEW_WALL_D1C_FRONT
      bitmap = view === 13 ? this.data.flippedBitmap(native) : this.data.bitmap(native + (front ? 1 : 0))
    } else {
      const flip = view === 8 || view === 3 || view === 1
      const front = !flip && view >= 4 && view !== 7
      const graphic = native + (front ? 1 : 0)
      if (view <= 1) bitmap = this.scaled(graphic, flip, SCALE_D3_SIDE_WIDTH, SCALE_D3, PALETTE_WALL_ORNAMENT_D3)
      else if (view <= 6) bitmap = this.scaled(graphic, flip, SCALE_D3, SCALE_D3, PALETTE_WALL_ORNAMENT_D3)
      else bitmap = this.scaled(graphic, flip, SCALE_D2, SCALE_D2, PALETTE_WALL_ORNAMENT_D2)
    }
    let height = 0
    if (inscription && inscription.lines.length < 4) {
      // Seen from afar, a short text only covers the top of its plaque.
      height = UNREADABLE_INSCRIPTION_HEIGHTS[WALL_ORNAMENT_DERIVED_INCREMENT[view] * 3 + inscription.lines.length - 1]
    }
    const box = this.blit(bitmap, zone, COLOR_FLESH, 0, height ? bitmap.width : 0, height)
    if (view === VIEW_WALL_D1C_FRONT) {
      this.frontOrnamentBox = box
      this.frontOrnament = inscription ? null : ornament
      const portrait = getChampionPortrait(map, x, y)
      if (portrait !== null) {
        this.blit(this.data.bitmap(CHAMPION_PORTRAITS_GRAPHIC), ZONE_PORTRAIT_ON_WALL, COLOR_DARK_GRAY, (portrait & 7) * PORTRAIT_WIDTH, PORTRAIT_WIDTH, PORTRAIT_HEIGHT, Math.floor(portrait / 8) * PORTRAIT_HEIGHT)
      }
    }
    return !inscription && ALCOVE_ORNAMENTS.includes(ornament)
  }

  /** F0107 at D1C: the wall patch behind the text, then each line in zone C1000 + line, 8 pixels per character. */
  private drawInscription(lines: readonly (readonly number[])[]): void {
    const wall = this.data.bitmap(FIRST_WALL_GRAPHIC + Wall.D1C)
    const patch = INSCRIPTION_WALL_PATCH
    this.blit(wall, ZONE_INSCRIPTION_WALL_PATCH, COLOR_FLESH, patch.x, patch.width, patch.height, patch.y)
    const font = this.data.bitmap(INSCRIPTION_FONT_GRAPHIC)
    lines.forEach((line, i) => {
      if (!line.length) return
      const box = this.data.layout.resolve(ZONE_INSCRIPTION + i, 0, 0, INSCRIPTION_CHARACTER_SIZE * line.length, INSCRIPTION_CHARACTER_SIZE)
      if (!box) return
      line.forEach((code, k) => {
        this.copyRect(font, code * INSCRIPTION_CHARACTER_SIZE, 0, box.x + k * INSCRIPTION_CHARACTER_SIZE, box.y, INSCRIPTION_CHARACTER_SIZE, Math.min(INSCRIPTION_CHARACTER_SIZE, font.height), COLOR_FLESH)
      })
    })
  }

  /** F0675_DUNGEONVIEW_GetScaledBitmap: graphic shrunk to scale / 32 (F0129) with palette changes, optionally mirrored. Cached. */
  private scaled(graphic: number, flip: boolean, horizontalScale: number, verticalScale: number, palette: readonly number[]): Bitmap {
    const key = `${graphic}|${flip}|${horizontalScale}|${verticalScale}|${palette.join(',')}`
    let bitmap = this.derived.get(key)
    if (!bitmap) {
      const native = this.data.bitmap(graphic)
      bitmap = shrinkBitmap(native, scaled(native.width, horizontalScale), scaled(native.height, verticalScale), palette)
      if (flip) bitmap = flipBitmap(bitmap, false)
      this.derived.set(key, bitmap)
    }
    return bitmap
  }

  private drawAll(draws: readonly Draw[] | undefined): void {
    for (const d of draws ?? []) this.drawSource(d, d.zone)
  }

  /** F0104 / F0105 for a graphic or negative bitmap sub-rectangle. */
  private drawSource(source: Source, zone: number): void {
    const bitmap = source.flip ? this.data.flippedBitmap(source.graphic) : this.data.bitmap(source.graphic)
    this.blit(bitmap, zone, COLOR_FLESH, source.x ?? 0, source.width ?? 0)
  }

  /** Wall `wall` of the current wall set, or its flipped twin on odd squares (G2107 / G3048). */
  private wallBitmap(wall: Wall, flipped: boolean): Bitmap {
    return flipped ? this.data.flippedBitmap(FIRST_WALL_GRAPHIC + FLIPPED_TWIN[wall]) : this.data.bitmap(FIRST_WALL_GRAPHIC + wall)
  }

  /**
   * F0635_ + F0132: place `bitmap` in zone `zone` and blit it into `target`
   * (the viewport, or a bitmap such as a door being decorated), skipping
   * colour `transparent`. A non-zero `width` / `height` is the size of the
   * part starting at column `sourceX` / row `sourceY` that is placed (the
   * G2002 sub-rectangles); otherwise the whole bitmap. Returns the
   * destination box (inclusive, target-local) or null if nothing shows.
   */
  private blit(bitmap: Bitmap, zone: number, transparent: number, sourceX = 0, width = 0, height = 0, sourceY = 0, target?: Bitmap): Box | null {
    const box = this.data.layout.resolve(zone, bitmap.width, bitmap.height, width, height)
    if (!box) return null
    this.copyRect(bitmap, sourceX + box.sourceX, sourceY + box.sourceY, box.x, box.y, box.width, box.height, transparent, target)
    return { x1: box.x, x2: box.x + box.width - 1, y1: box.y, y2: box.y + box.height - 1 }
  }

  /** Copy a `width` x `height` rectangle of `bitmap` to (x, y) of `target` (default: the viewport), clipped to both. */
  private copyRect(bitmap: Bitmap, sourceX: number, sourceY: number, x: number, y: number, width: number, height: number, transparent: number, target?: Bitmap): void {
    const dest = target ?? { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT, pixels: this.pixels }
    for (let row = 0; row < height; row++) {
      const sy = sourceY + row
      const dy = y + row
      if (sy < 0 || sy >= bitmap.height || dy < 0 || dy >= dest.height) continue
      for (let col = 0; col < width; col++) {
        const sx = sourceX + col
        const dx = x + col
        if (sx < 0 || sx >= bitmap.width || dx < 0 || dx >= dest.width) continue
        const c = bitmap.pixels[sy * bitmap.width + sx]
        if (c !== transparent) dest.pixels[dy * dest.width + dx] = c
      }
    }
  }
}

/** C700 / C701. */
const ZONE_CEILING = 700
const ZONE_FLOOR = 701

function copyBitmap(bitmap: Bitmap): Bitmap {
  return { width: bitmap.width, height: bitmap.height, pixels: bitmap.pixels.slice() }
}

/** F1006 (left to right) / F1030 (upside down) on a copy. */
function flipBitmap(bitmap: Bitmap, vertical: boolean): Bitmap {
  const { width, height } = bitmap
  const pixels = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels[y * width + x] = vertical ? bitmap.pixels[(height - 1 - y) * width + x] : bitmap.pixels[y * width + width - 1 - x]
    }
  }
  return { width, height, pixels }
}

/** The squares F0128 looks at (not D4, where only explosions show), relative to the party. */
export const VIEWED_SQUARES: readonly { readonly forward: number; readonly right: number }[] = SQUARES.filter((s) => s.forward < 4)
