/** F1127_TransitionFromPaletteToPalette: 15 steps, one per vertical blank. */
export const FADE_STEPS = 15

/** One F1127 step toward `to`, 4 bits per component as the Amiga's palette has. */
export function fadeStep(from: Uint32Array, to: Uint32Array, step: number): Uint32Array {
  return from.map((rgb, i) => {
    let out = 0
    for (const shift of [16, 8, 0]) {
      const a = ((rgb >> shift) & 0xff) / 17
      const b = ((to[i] >> shift) & 0xff) / 17
      out |= Math.round(a + ((b - a) * step) / FADE_STEPS) * 17 << shift
    }
    return out
  })
}
