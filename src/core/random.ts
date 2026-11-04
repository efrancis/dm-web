/**
 * DM's random number macros (M002_RANDOM .. M006_RANDOM) all return an
 * integer from 0 to n - 1.
 */
export const random = (n: number): number => Math.floor(Math.random() * n)

/** F0030_MAIN_GetScaledProduct: (a * b) >> shift, as a 32-bit product. */
export const scaledProduct = (a: number, shift: number, b: number): number => Math.trunc((a * b) / (1 << shift))
