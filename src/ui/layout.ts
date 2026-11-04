import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../core/constants.ts'

export type ZoneId = 'champions' | 'viewport' | 'actions' | 'movement'

/** A rectangular screen region. x/y inclusive, width/height in pixels. */
export interface Zone {
  readonly id: ZoneId
  readonly label: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** Outline colour used by the debug overlay. */
  readonly debugColor: string
}

/**
 * Screen partition. Each zone starts at its spec'd coordinate and ends where
 * the next one begins, so the zones tile the 320x200 screen with no gaps or
 * overlap:
 *
 *   Champions   x   0..319  y   0..32   (320x33)
 *   Viewport    x   0..223  y  33..168  (224x136)
 *   Actions     x 224..319  y  33..168  ( 96x136)
 *   Movement    x   0..319  y 169..199  (320x31)
 *
 * The viewport is where DM draws it: the ST copies it to screen line 33
 * (BASE.C, video offset 5280 = 33 * 160 bytes), and the Amiga 3.x layout
 * puts zone C007_ZONE_VIEWPORT at 0, 33.
 */
export const ZONES: Readonly<Record<ZoneId, Zone>> = {
  champions: {
    id: 'champions',
    label: 'CHAMPIONS',
    x: 0,
    y: 0,
    width: 320,
    height: 33,
    debugColor: '#ff3030',
  },
  viewport: {
    id: 'viewport',
    label: '3D VIEWPORT',
    x: 0,
    y: 33,
    width: 224,
    height: 136,
    debugColor: '#30ff30',
  },
  actions: {
    id: 'actions',
    label: 'SPELL/ACT',
    x: 224,
    y: 33,
    width: 96,
    height: 136,
    debugColor: '#3080ff',
  },
  movement: {
    id: 'movement',
    label: 'MOVE/INV',
    x: 0,
    y: 169,
    width: 320,
    height: 31,
    debugColor: '#ffff30',
  },
}

export const ZONE_LIST: readonly Zone[] = Object.values(ZONES)

export function zoneAt(x: number, y: number): Zone | undefined {
  return ZONE_LIST.find(
    (z) => x >= z.x && x < z.x + z.width && y >= z.y && y < z.y + z.height,
  )
}

/** Throws if the zones don't cover every screen pixel exactly once. */
export function validateLayout(): void {
  const coverage = new Uint8Array(SCREEN_WIDTH * SCREEN_HEIGHT)
  for (const z of ZONE_LIST) {
    if (z.x < 0 || z.y < 0 || z.x + z.width > SCREEN_WIDTH || z.y + z.height > SCREEN_HEIGHT) {
      throw new Error(`Zone "${z.id}" extends outside the ${SCREEN_WIDTH}x${SCREEN_HEIGHT} screen`)
    }
    for (let y = z.y; y < z.y + z.height; y++) {
      for (let x = z.x; x < z.x + z.width; x++) coverage[y * SCREEN_WIDTH + x]++
    }
  }
  const bad = coverage.findIndex((c) => c !== 1)
  if (bad !== -1) {
    const x = bad % SCREEN_WIDTH
    const y = Math.floor(bad / SCREEN_WIDTH)
    throw new Error(`Layout pixel (${x},${y}) covered ${coverage[bad]} times, expected 1`)
  }
}
