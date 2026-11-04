/**
 * Fixed screen-space geometry of DM's viewport, in viewport-local pixels
 * (224x136; the viewport zone origin is added at draw time). Nothing here is
 * computed: DM blits pre-drawn bitmaps at fixed positions, and these tables
 * are those positions.
 *
 * All coordinates are inclusive pixel positions.
 */

import type { Box } from '../core/geometry.ts'
import { WALL_FRAMES } from '../ui/graphicsData.ts'

export type { Box }

/**
 * A wall face with vertical left/right edges covering columns x1..x2. The
 * top and bottom edges are straight lines given by their y at x1 and at x2.
 * Values may lie outside the viewport where the face continues off-screen.
 */
export interface Face {
  readonly x1: number
  readonly x2: number
  readonly top1: number
  readonly top2: number
  readonly bottom1: number
  readonly bottom2: number
}

export interface WallShape {
  /** Face pointing at the party, or null if off-screen. */
  readonly front: Face | null
  /** Face pointing at the centre column, or null for centre squares. */
  readonly side: Face | null
}

export const VIEWPORT_WIDTH = 224
export const VIEWPORT_HEIGHT = 136

/**
 * View square indices (DEFS.H C00_VIEW_SQUARE_D3C .. C13_VIEW_SQUARE_D3L2).
 * D<depth><L|C|R>: depth 0 is the party's own row, L/R are lateral -1/+1,
 * L2/R2 are lateral -2/+2.
 */
export const ViewSquare = {
  D3C: 0,
  D3L: 1,
  D3R: 2,
  D2C: 3,
  D2L: 4,
  D2R: 5,
  D1C: 6,
  D1L: 7,
  D1R: 8,
  D0C: 9,
  D0L: 10,
  D0R: 11,
  D3R2: 12,
  D3L2: 13,
} as const
export type ViewSquare = (typeof ViewSquare)[keyof typeof ViewSquare]

/**
 * Destination boxes of G163_as_Graphic558_Frame_Walls, indexed by ViewSquare.
 * Each wall is clipped to its box, exactly as F100_DUNGEONVIEW_DrawWallSetBitmap clips the blit.
 */
export const WALL_FRAME_BOXES: readonly Box[] = WALL_FRAMES.map((frame) => frame.box)

function rect(x1: number, x2: number, y1: number, y2: number): Face {
  return { x1, x2, top1: y1, top2: y1, bottom1: y2, bottom2: y2 }
}

function trapezoid(x1: number, x2: number, top1: number, top2: number, bottom1: number, bottom2: number): Face {
  return { x1, x2, top1, top2, bottom1, bottom2 }
}

/**
 * Wall faces per view square, measured from the stone wall-set bitmaps
 * (graphics #84-89) blitted through their G163 frames with colour 10
 * transparent, as the game does. Front faces are the full-height columns;
 * side faces are the sloped columns, fitted with straight edges. Bottom
 * edges reproduce the bitmaps exactly; top edges are within 1 px (the art's
 * stair-stepping is slightly irregular).
 *
 * D0L/D0R have no front face (it is behind the eye). D3L2/D3R2 are drawn
 * by DM as a small slanted face, not a front-on sliver.
 */
export const WALL_SHAPES: readonly WallShape[] = [
  /* D3C  */ { front: rect(74, 149, 25, 75), side: null },
  /* D3L  */ { front: rect(0, 74, 25, 75), side: trapezoid(75, 83, 26, 28, 75, 67) },
  /* D3R  */ { front: rect(148, 223, 25, 75), side: trapezoid(139, 147, 28, 26, 66, 74) },
  /* D2C  */ { front: rect(60, 163, 20, 90), side: null },
  /* D2L  */ { front: rect(0, 60, 20, 90), side: trapezoid(61, 74, 20, 25, 89, 76) },
  /* D2R  */ { front: rect(163, 223, 20, 90), side: trapezoid(149, 162, 25, 20, 76, 89) },
  /* D1C  */ { front: rect(32, 191, 9, 119), side: null },
  /* D1L  */ { front: rect(0, 31, 9, 119), side: trapezoid(32, 59, 9, 20, 118, 91) },
  /* D1R  */ { front: rect(192, 223, 9, 119), side: trapezoid(164, 191, 19, 10, 91, 118) },
  /* D0C  */ { front: null, side: null },
  /* D0L  */ { front: null, side: trapezoid(0, 31, -2, 9, 150, 119) },
  /* D0R  */ { front: null, side: trapezoid(192, 223, 9, -2, 119, 150) },
  /* D3R2 */ { front: null, side: trapezoid(208, 223, 27, 25, 69, 73) },
  /* D3L2 */ { front: null, side: trapezoid(0, 15, 25, 27, 73, 69) },
]

/**
 * Floor and ceiling rows covered by each depth, nearest first. Bands are
 * full-width horizontal strips, parallel to the floor/ceiling divide.
 * Boundaries are the bottom/top rows of the D1C/D2C/D3C front faces. Outer
 * limits come from F098_DUNGEONVIEW_DrawFloorAndCeiling, which copies a
 * 29-line ceiling bitmap to rows 0-28 and a 70-line floor bitmap to rows
 * 66-135, and clears the 37 rows between (29-65) to black: the void beyond
 * depth 3.
 */
export const CEILING_BANDS: readonly (readonly [number, number])[] = [
  [0, 8],
  [9, 19],
  [20, 24],
  [25, 28],
]
export const FLOOR_BANDS: readonly (readonly [number, number])[] = [
  [120, 135],
  [91, 119],
  [76, 90],
  [66, 75],
]

export interface ViewSlot {
  readonly square: ViewSquare
  readonly depth: number
  readonly lateral: number
}

/**
 * Painter's order from F128_rzzz_DUNGEONVIEW_Draw: farthest first and, at
 * each depth, left, right, then centre. D0C is the party's own square.
 */
export const DRAW_ORDER: readonly ViewSlot[] = [
  { square: ViewSquare.D3L2, depth: 3, lateral: -2 },
  { square: ViewSquare.D3R2, depth: 3, lateral: 2 },
  { square: ViewSquare.D3L, depth: 3, lateral: -1 },
  { square: ViewSquare.D3R, depth: 3, lateral: 1 },
  { square: ViewSquare.D3C, depth: 3, lateral: 0 },
  { square: ViewSquare.D2L, depth: 2, lateral: -1 },
  { square: ViewSquare.D2R, depth: 2, lateral: 1 },
  { square: ViewSquare.D2C, depth: 2, lateral: 0 },
  { square: ViewSquare.D1L, depth: 1, lateral: -1 },
  { square: ViewSquare.D1R, depth: 1, lateral: 1 },
  { square: ViewSquare.D1C, depth: 1, lateral: 0 },
  { square: ViewSquare.D0L, depth: 0, lateral: -1 },
  { square: ViewSquare.D0R, depth: 0, lateral: 1 },
  { square: ViewSquare.D0C, depth: 0, lateral: 0 },
]

/* ------------------------------------------------------------------ Doors */

/**
 * Door frame pieces per view square, for a door seen face-on
 * (C17_ELEMENT_DOOR_FRONT). Measured from the opaque pixels of the stone
 * wall set's frame bitmaps (graphics #77-83) as blitted through the G164-G178
 * frames of graphic #558: each pillar is a full-height rectangle plus a
 * bevel on the side facing the doorway. As in DM, centre doors get both
 * pillars (and a lintel at D1/D2), side doors only what is not hidden by the
 * walls beside them.
 */
export const DOOR_FRAME_PIECES: Partial<Record<ViewSquare, readonly Face[]>> = {
  [ViewSquare.D3L]: [rect(13, 22, 28, 70), trapezoid(23, 26, 28, 29, 69, 66)],
  [ViewSquare.D3R]: [trapezoid(197, 200, 29, 28, 66, 69), rect(201, 210, 28, 70)],
  [ViewSquare.D3C]: [
    rect(77, 86, 27, 70),
    trapezoid(87, 89, 27, 28, 69, 65),
    trapezoid(134, 136, 28, 27, 65, 69),
    rect(137, 146, 27, 70),
  ],
  [ViewSquare.D2L]: [rect(0, 59, 22, 24)],
  [ViewSquare.D2R]: [rect(164, 223, 22, 24)],
  [ViewSquare.D2C]: [
    rect(61, 76, 22, 86),
    trapezoid(77, 81, 23, 24, 85, 80),
    trapezoid(142, 146, 24, 23, 80, 85),
    rect(147, 162, 22, 86),
    rect(77, 146, 22, 24),
  ],
  [ViewSquare.D1L]: [rect(0, 31, 14, 17)],
  [ViewSquare.D1R]: [rect(192, 223, 14, 17)],
  [ViewSquare.D1C]: [
    rect(43, 60, 14, 107),
    trapezoid(61, 67, 15, 18, 106, 97),
    trapezoid(156, 162, 18, 15, 97, 106),
    rect(163, 180, 14, 107),
    rect(61, 162, 14, 17),
  ],
}

/**
 * G172 DoorFrame_D0C: standing in a doorway and looking across it
 * (C16_ELEMENT_DOOR_SIDE at D0C), the frame's edge is straight ahead.
 */
export const DOOR_FRAME_D0C: readonly Face[] = [rect(96, 107, 7, 122), rect(108, 119, 0, 122), rect(120, 127, 7, 122)]

/** Where a door slab sits in a view square. */
export interface DoorSlab {
  /** Left edge of the whole door (may be off-screen) and its size when closed. */
  readonly x: number
  readonly width: number
  readonly top: number
  readonly height: number
  /** ClosedOrDestroyed frame box: everything drawn for the door is clipped to it. */
  readonly clip: Box
}

const slab = (x: number, width: number, top: number, height: number, clipX1: number, clipX2: number, clipY2: number): DoorSlab => ({
  x,
  width,
  top,
  height,
  clip: { x1: clipX1, x2: clipX2, y1: top, y2: clipY2 },
})

/**
 * Door slabs from the G179-G187 DOOR_FRAMES of graphic #558. Door bitmaps
 * are 96x88 at D1, 64x61 at D2 and 48x41 at D3. The partially closed frames
 * follow from `closed`: a vertical door shows its bottom
 * height - floor((1 - closed) * height) rows hanging from the top; a split
 * door shows closed * width / 2 pixels of each half at its edges. At 1/4,
 * 1/2 and 3/4 this reproduces DM's frames exactly.
 */
export const DOOR_SLABS: Partial<Record<ViewSquare, DoorSlab>> = {
  [ViewSquare.D3L]: slab(24, 48, 28, 41, 24, 71, 67),
  [ViewSquare.D3C]: slab(88, 48, 28, 41, 88, 135, 67),
  [ViewSquare.D3R]: slab(150, 48, 28, 41, 150, 197, 67),
  [ViewSquare.D2L]: slab(0, 64, 24, 61, 0, 63, 82),
  [ViewSquare.D2C]: slab(80, 64, 24, 61, 80, 143, 82),
  [ViewSquare.D2R]: slab(160, 64, 24, 61, 160, 223, 82),
  [ViewSquare.D1L]: slab(-64, 96, 17, 88, 0, 31, 102),
  [ViewSquare.D1C]: slab(64, 96, 17, 88, 64, 159, 102),
  [ViewSquare.D1R]: slab(192, 96, 17, 88, 192, 223, 102),
}

/**
 * G208 door button boxes (graphic #558). DM draws the button for centre
 * doors and for D3R only; just the D1C one can be clicked.
 */
export const DOOR_BUTTON_BOXES: Partial<Record<ViewSquare, Box>> = {
  [ViewSquare.D3R]: { x1: 199, x2: 204, y1: 41, y2: 44 },
  [ViewSquare.D3C]: { x1: 136, x2: 141, y1: 41, y2: 44 },
  [ViewSquare.D2C]: { x1: 144, x2: 155, y1: 42, y2: 47 },
  [ViewSquare.D1C]: { x1: 160, x2: 175, y1: 44, y2: 52 },
}
