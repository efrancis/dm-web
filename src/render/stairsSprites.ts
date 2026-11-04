import { graphic } from '../data/graphics.ts'
import { flipHorizontal } from '../data/graphicsDat.ts'
import { STAIRS_FRAMES } from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import { blitFrame } from './blit.ts'
import { ViewSquare } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Stairs bitmaps use colour 10 (flesh) as transparency. */
const TRANSPARENT = 10

/**
 * G079_ai_StairsNativeBitmapIndices: F096 numbers wall set 0's 18 stairs
 * graphics (C090..C107) backwards, so DM's stairs bitmap k is graphic 107 - k.
 */
const stairsGraphic = (bitmap: number) => 107 - bitmap

/** DEFS.H C00..C17_STAIRS_BITMAP_*. */
const StairsBitmap = {
  SideD0L: 0,
  DownSideD1L: 1,
  UpSideD1L: 2,
  SideD2L: 3,
  DownFrontD0CLeft: 4,
  DownFrontD1C: 5,
  DownFrontD1L: 6,
  DownFrontD2C: 7,
  DownFrontD2L: 8,
  DownFrontD3C: 9,
  DownFrontD3L: 10,
  UpFrontD0CLeft: 11,
  UpFrontD1C: 12,
  UpFrontD1L: 13,
  UpFrontD2C: 14,
  UpFrontD2L: 15,
  UpFrontD3C: 16,
  UpFrontD3L: 17,
} as const

/** STAIRS_FRAMES indices: G110 + i. */
const UP_FRONT = 0
const DOWN_FRONT = 11
const SIDE_D2L = 22
const UP_SIDE_D1L = 24
const DOWN_SIDE_D1L = 26
const SIDE_D0L = 28

/** One blit: stairs bitmap, STAIRS_FRAMES index, mirrored (F105) or not (F104). */
type Piece = readonly [bitmap: number, frame: number, flip: boolean]

/** C19_ELEMENT_STAIRS_FRONT, by view square: [up, down]. Right-hand squares mirror the left-hand bitmaps; D0C uses both halves. */
const FRONT: Partial<Record<ViewSquare, readonly [readonly Piece[], readonly Piece[]]>> = {
  [ViewSquare.D3L]: [[[StairsBitmap.UpFrontD3L, UP_FRONT + 0, false]], [[StairsBitmap.DownFrontD3L, DOWN_FRONT + 0, false]]],
  [ViewSquare.D3C]: [[[StairsBitmap.UpFrontD3C, UP_FRONT + 1, false]], [[StairsBitmap.DownFrontD3C, DOWN_FRONT + 1, false]]],
  [ViewSquare.D3R]: [[[StairsBitmap.UpFrontD3L, UP_FRONT + 2, true]], [[StairsBitmap.DownFrontD3L, DOWN_FRONT + 2, true]]],
  [ViewSquare.D2L]: [[[StairsBitmap.UpFrontD2L, UP_FRONT + 3, false]], [[StairsBitmap.DownFrontD2L, DOWN_FRONT + 3, false]]],
  [ViewSquare.D2C]: [[[StairsBitmap.UpFrontD2C, UP_FRONT + 4, false]], [[StairsBitmap.DownFrontD2C, DOWN_FRONT + 4, false]]],
  [ViewSquare.D2R]: [[[StairsBitmap.UpFrontD2L, UP_FRONT + 5, true]], [[StairsBitmap.DownFrontD2L, DOWN_FRONT + 5, true]]],
  [ViewSquare.D1L]: [[[StairsBitmap.UpFrontD1L, UP_FRONT + 6, false]], [[StairsBitmap.DownFrontD1L, DOWN_FRONT + 6, false]]],
  [ViewSquare.D1C]: [[[StairsBitmap.UpFrontD1C, UP_FRONT + 7, false]], [[StairsBitmap.DownFrontD1C, DOWN_FRONT + 7, false]]],
  [ViewSquare.D1R]: [[[StairsBitmap.UpFrontD1L, UP_FRONT + 8, true]], [[StairsBitmap.DownFrontD1L, DOWN_FRONT + 8, true]]],
  [ViewSquare.D0C]: [
    [
      [StairsBitmap.UpFrontD0CLeft, UP_FRONT + 9, false],
      [StairsBitmap.UpFrontD0CLeft, UP_FRONT + 10, true],
    ],
    [
      [StairsBitmap.DownFrontD0CLeft, DOWN_FRONT + 9, false],
      [StairsBitmap.DownFrontD0CLeft, DOWN_FRONT + 10, true],
    ],
  ],
}

/** C18_ELEMENT_STAIRS_SIDE, by view square: [up, down]. DM draws nothing for side stairs at D3 or straight ahead. */
const SIDE: Partial<Record<ViewSquare, readonly [Piece, Piece]>> = {
  [ViewSquare.D2L]: [
    [StairsBitmap.SideD2L, SIDE_D2L, false],
    [StairsBitmap.SideD2L, SIDE_D2L, false],
  ],
  [ViewSquare.D2R]: [
    [StairsBitmap.SideD2L, SIDE_D2L + 1, true],
    [StairsBitmap.SideD2L, SIDE_D2L + 1, true],
  ],
  [ViewSquare.D1L]: [
    [StairsBitmap.UpSideD1L, UP_SIDE_D1L, false],
    [StairsBitmap.DownSideD1L, DOWN_SIDE_D1L, false],
  ],
  [ViewSquare.D1R]: [
    [StairsBitmap.UpSideD1L, UP_SIDE_D1L + 1, true],
    [StairsBitmap.DownSideD1L, DOWN_SIDE_D1L + 1, true],
  ],
  [ViewSquare.D0L]: [
    [StairsBitmap.SideD0L, SIDE_D0L, false],
    [StairsBitmap.SideD0L, SIDE_D0L, false],
  ],
  [ViewSquare.D0R]: [
    [StairsBitmap.SideD0L, SIDE_D0L + 1, true],
    [StairsBitmap.SideD0L, SIDE_D0L + 1, true],
  ],
}

const cache = new Map<string, OffscreenCanvas>()

function drawPiece(ctx: Ctx2D, [bitmap, frame, flip]: Piece): void {
  const key = `${bitmap}|${flip}`
  let canvas = cache.get(key)
  if (!canvas) {
    const native = graphic(stairsGraphic(bitmap))
    canvas = bitmapToCanvas(flip ? flipHorizontal(native) : native, { transparent: TRANSPARENT })
    cache.set(key, canvas)
  }
  blitFrame(ctx, canvas, STAIRS_FRAMES[frame])
}

/**
 * F116-F127's stairs cases: stairs seen from the front (their orientation
 * is the party's) or from the side.
 */
export function drawStairs(ctx: Ctx2D, square: ViewSquare, up: boolean, front: boolean): void {
  if (front) {
    for (const piece of FRONT[square]?.[up ? 0 : 1] ?? []) drawPiece(ctx, piece)
  } else {
    const pieces = SIDE[square]
    if (pieces) drawPiece(ctx, pieces[up ? 0 : 1])
  }
}
