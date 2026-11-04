import type { Box } from '../core/geometry.ts'
import { Graphic, graphic } from '../data/graphics.ts'
import { type IndexedBitmap, flipHorizontal, shrinkBitmap } from '../data/graphicsDat.ts'
import type { Inscription } from '../dungeon/mockMap.ts'
import {
  ALCOVE_ORNAMENT_INDICES,
  CHAMPION_PORTRAIT_ON_WALL_BOX,
  FLOOR_ORNAMENT_BITMAP_INCREMENTS,
  FLOOR_ORNAMENT_COORDINATE_SETS,
  FLOOR_ORNAMENT_COORDINATE_SET_INDICES,
  INSCRIPTION_LINE_Y,
  ORNAMENT_PALETTE_D2,
  ORNAMENT_PALETTE_D3,
  UNREADABLE_INSCRIPTION_Y2,
  WALL_ORNAMENT_COORDINATE_SETS,
  WALL_ORNAMENT_COORDINATE_SET_INDICES,
  WALL_ORNAMENT_DERIVED_INCREMENT,
} from '../ui/graphicsData.ts'
import { bitmapToCanvas } from './bitmap.ts'
import { blitBox } from './blit.ts'
import { DOOR_BUTTON_BOXES, ViewSquare } from './viewFrames.ts'

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Wall and floor ornaments, door buttons and the inscription font use colour 10 (flesh) as transparency. */
const TRANSPARENT = 10
/** Champion portraits on walls use C01_COLOR_DARK_GRAY. */
const PORTRAIT_TRANSPARENT = 1
/** C0_WALL_ORNAMENT_INSCRIPTION: the plaque an inscription is written on (seen from afar). */
const INSCRIPTION_ORNAMENT = 0
/** C247_GRAPHIC_FIRST_FLOOR_ORNAMENT: 6 bitmaps per floor ornament. */
const FIRST_FLOOR_ORNAMENT = 247
/** C120_GRAPHIC_INSCRIPTION_FONT: 8 x 8 characters side by side. */
const INSCRIPTION_FONT = 120
/** A champion portrait is 32 x 29 pixels; graphic 26 holds 8 per row. */
const PORTRAIT_WIDTH = 32
const PORTRAIT_HEIGHT = 29

/** DEFS.H C00_VIEW_WALL_D3L_RIGHT .. C12_VIEW_WALL_D1C_FRONT: the wall faces F107 draws ornaments on. */
export const ViewWall = {
  D3LRight: 0,
  D3RLeft: 1,
  D3LFront: 2,
  D3CFront: 3,
  D3RFront: 4,
  D2LRight: 5,
  D2RLeft: 6,
  D2LFront: 7,
  D2CFront: 8,
  D2RFront: 9,
  D1LRight: 10,
  D1RLeft: 11,
  D1CFront: 12,
} as const

/** Which face of a wall square a view wall is, relative to the party. */
export type ViewFace = 'front' | 'right' | 'left'

/** The wall faces of each view square that F116-F124 draw ornaments on, side face first. */
export const VIEW_WALLS: Partial<Record<ViewSquare, readonly { readonly face: ViewFace; readonly viewWall: number }[]>> = {
  [ViewSquare.D3L]: [
    { face: 'right', viewWall: ViewWall.D3LRight },
    { face: 'front', viewWall: ViewWall.D3LFront },
  ],
  [ViewSquare.D3R]: [
    { face: 'left', viewWall: ViewWall.D3RLeft },
    { face: 'front', viewWall: ViewWall.D3RFront },
  ],
  [ViewSquare.D3C]: [{ face: 'front', viewWall: ViewWall.D3CFront }],
  [ViewSquare.D2L]: [
    { face: 'right', viewWall: ViewWall.D2LRight },
    { face: 'front', viewWall: ViewWall.D2LFront },
  ],
  [ViewSquare.D2R]: [
    { face: 'left', viewWall: ViewWall.D2RLeft },
    { face: 'front', viewWall: ViewWall.D2RFront },
  ],
  [ViewSquare.D2C]: [{ face: 'front', viewWall: ViewWall.D2CFront }],
  [ViewSquare.D1L]: [{ face: 'right', viewWall: ViewWall.D1LRight }],
  [ViewSquare.D1R]: [{ face: 'left', viewWall: ViewWall.D1RLeft }],
  [ViewSquare.D1C]: [{ face: 'front', viewWall: ViewWall.D1CFront }],
}

/** DEFS.H C0_VIEW_FLOOR_D3L .. C8_VIEW_FLOOR_D1R, by view square (no floor ornaments at D0). */
export const VIEW_FLOORS: Partial<Record<ViewSquare, number>> = {
  [ViewSquare.D3L]: 0,
  [ViewSquare.D3C]: 1,
  [ViewSquare.D3R]: 2,
  [ViewSquare.D2L]: 3,
  [ViewSquare.D2C]: 4,
  [ViewSquare.D2R]: 5,
  [ViewSquare.D1L]: 6,
  [ViewSquare.D1C]: 7,
  [ViewSquare.D1R]: 8,
}

const cache = new Map<string, OffscreenCanvas>()

function cached(key: string, make: () => IndexedBitmap, transparent = TRANSPARENT): OffscreenCanvas {
  let canvas = cache.get(key)
  if (!canvas) {
    canvas = bitmapToCanvas(make(), { transparent })
    cache.set(key, canvas)
  }
  return canvas
}

/** A wall ornament's native D1 bitmap: graphic 121 + 2i for the side view, the next one for the front view. */
const wallOrnamentBitmap = (ornament: number, front: boolean) => graphic(Graphic.FirstWallOrnament + ornament * 2 + (front ? 1 : 0))

/** What F107 draws on one wall face. */
export interface WallFace {
  /** Global wall ornament index; ignored if there is an inscription. */
  readonly ornament: number | null
  readonly inscription?: Inscription
  /** A Hall of Champions mirror's portrait index, drawn over a D1C front ornament. */
  readonly portrait?: number | null
}

/** What drawing a wall face found out, for the caller (F107's return value and G291). */
export interface WallFaceResult {
  /** The ornament is an alcove: the objects in it are drawn next (only for front faces). */
  readonly alcove: boolean
  /** G291's C05_VIEW_CELL_DOOR_BUTTON_OR_WALL_ORNAMENT: where clicking touches the D1C front wall. */
  readonly clickBox: Box | null
}

const NOTHING: WallFaceResult = { alcove: false, clickBox: null }

/**
 * Port of F107_DUNGEONVIEW_IsDrawnWallOrnamentAnAlcove. The D1 views blit
 * the native side or front bitmap (mirrored on the left face of D1R); the
 * D2 and D3 views shrink it with G199 / G198's palette changes, to the size
 * of the face's G205 coordinates (D2L and D2R fronts to the D2C width,
 * cropped at the screen edge). An inscription is its plaque seen from afar,
 * cut to the number of lines, or the text itself at D1C, written over the
 * wall with the inscription font. `patchWall` repairs the wall behind it.
 */
export function drawWallFace(ctx: Ctx2D, face: WallFace, viewWall: number, patchWall: () => void): WallFaceResult {
  const { inscription } = face
  const ornament = inscription ? INSCRIPTION_ORNAMENT : face.ornament
  if (ornament === null) return NOTHING
  const set = WALL_ORNAMENT_COORDINATE_SETS[WALL_ORNAMENT_COORDINATE_SET_INDICES[ornament]]
  let [x1, x2, y1, y2] = set[viewWall]
  const alcove = !inscription && ALCOVE_ORNAMENT_INDICES.includes(ornament)
  let image: OffscreenCanvas
  let sourceX = 0
  if (viewWall >= ViewWall.D1LRight) {
    if (viewWall === ViewWall.D1CFront && inscription) {
      patchWall()
      drawInscriptionText(ctx, inscription)
      return NOTHING
    }
    const front = viewWall === ViewWall.D1CFront
    const flip = viewWall === ViewWall.D1RLeft
    image = cached(`wall|${ornament}|${front}|${flip}`, () => {
      const native = wallOrnamentBitmap(ornament, front)
      return flip ? flipHorizontal(native) : native
    })
  } else {
    const flip = viewWall === ViewWall.D2RLeft || viewWall === ViewWall.D3RLeft
    const front = !flip && viewWall !== ViewWall.D2LRight && viewWall !== ViewWall.D3LRight
    // D2L / D2R fronts are shrunk to the D2C front's width (F107's +-6 coordinate set offset).
    const sized = viewWall === ViewWall.D2LFront || viewWall === ViewWall.D2RFront ? set[ViewWall.D2CFront] : set[viewWall]
    const width = sized[1] - sized[0] + 1
    const height = set[viewWall][5]
    const palette = viewWall <= ViewWall.D3RFront ? ORNAMENT_PALETTE_D3 : ORNAMENT_PALETTE_D2
    image = cached(`wall|${ornament}|${viewWall}`, () => {
      const shrunk = shrinkBitmap(wallOrnamentBitmap(ornament, front), width, height, palette)
      return flip ? flipHorizontal(shrunk) : shrunk
    })
    if (viewWall === ViewWall.D2LFront) sourceX = width - (x2 - x1 + 1)
  }
  if (inscription && inscription.lines.length < 4) {
    // Seen from afar, a short text only covers the top of its plaque.
    y2 = UNREADABLE_INSCRIPTION_Y2[WALL_ORNAMENT_DERIVED_INCREMENT[viewWall] * 3 + inscription.lines.length - 1]
  }
  blitBox(ctx, image, x1, x2, y1, y2, sourceX)
  if (viewWall !== ViewWall.D1CFront) return { alcove, clickBox: null }
  if (face.portrait !== undefined && face.portrait !== null) drawPortraitOnWall(ctx, face.portrait)
  return { alcove, clickBox: { x1, x2, y1, y2 } }
}

/** F107 at D1C: each line centred on x 112, its bottom on G203's row, 8 pixels per character. */
function drawInscriptionText(ctx: Ctx2D, inscription: Inscription): void {
  const font = cached('font', () => graphic(INSCRIPTION_FONT))
  inscription.lines.slice(0, INSCRIPTION_LINE_Y.length).forEach((line, i) => {
    let x = 112 - line.length * 4
    const bottom = INSCRIPTION_LINE_Y[i]
    for (const code of line) {
      blitBox(ctx, font, x, x + 7, bottom - 7, bottom, code * 8)
      x += 8
    }
  })
}

/** F107: the champion in a Hall of Champions mirror, in G109's box. */
function drawPortraitOnWall(ctx: Ctx2D, portrait: number): void {
  const portraits = cached('portraits', () => graphic(Graphic.ChampionPortraits), PORTRAIT_TRANSPARENT)
  const [x1, x2, y1, y2] = CHAMPION_PORTRAIT_ON_WALL_BOX
  blitBox(ctx, portraits, x1, x2, y1, y2, (portrait & 7) * PORTRAIT_WIDTH, (portrait >> 3) * PORTRAIT_HEIGHT)
}

/**
 * Port of F108_DUNGEONVIEW_DrawFloorOrnament: each floor ornament has its
 * own bitmaps for the near, middle and far rows (G191), mirrored on the
 * right-hand squares, blitted into its G206 coordinates.
 */
export function drawFloorOrnament(ctx: Ctx2D, ornament: number, viewFloor: number): void {
  const [x1, x2, y1, y2] = FLOOR_ORNAMENT_COORDINATE_SETS[FLOOR_ORNAMENT_COORDINATE_SET_INDICES[ornament]][viewFloor]
  const index = FIRST_FLOOR_ORNAMENT + ornament * 6 + FLOOR_ORNAMENT_BITMAP_INCREMENTS[viewFloor]
  const flip = viewFloor % 3 === 2
  const image = cached(`floor|${index}|${flip}`, () => (flip ? flipHorizontal(graphic(index)) : graphic(index)))
  blitBox(ctx, image, x1, x2, y1, y2)
}

const boxWidth = (b: Box) => b.x2 - b.x1 + 1
const boxHeight = (b: Box) => b.y2 - b.y1 + 1

/** C315 door button for a view square that has one (see DOOR_BUTTON_BOXES). */
export function doorButtonSprite(square: ViewSquare): OffscreenCanvas {
  return cached(`button|${square}`, () => {
    const box = DOOR_BUTTON_BOXES[square]!
    const native = graphic(Graphic.FirstDoorButton)
    if (square === ViewSquare.D1C) return native
    // F110: D2C uses the D2 palette changes, the D3 views the D3 ones.
    return shrinkBitmap(native, boxWidth(box), boxHeight(box), square === ViewSquare.D2C ? ORNAMENT_PALETTE_D2 : ORNAMENT_PALETTE_D3)
  })
}
