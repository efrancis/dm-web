type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * F132_VIDEO_Blit as F100-F110 use it: copy the area of `image` that starts
 * at (sourceX, sourceY) into the inclusive destination box. DM's source
 * bitmaps are always large enough; the copy is clipped to the image anyway
 * (drawImage would otherwise stretch a partly outside source rectangle).
 */
export function blitBox(ctx: Ctx2D, image: OffscreenCanvas, x1: number, x2: number, y1: number, y2: number, sourceX = 0, sourceY = 0): void {
  const width = Math.min(x2 - x1 + 1, image.width - sourceX)
  const height = Math.min(y2 - y1 + 1, image.height - sourceY)
  if (width > 0 && height > 0) ctx.drawImage(image, sourceX, sourceY, width, height, x1, y1, width, height)
}

/** A graphic #558 FRAME: [x1, x2, y1, y2, byteWidth, height, sourceX, sourceY]. */
export function blitFrame(ctx: Ctx2D, image: OffscreenCanvas, frame: readonly number[]): void {
  const [x1, x2, y1, y2, byteWidth, , sourceX, sourceY] = frame
  if (byteWidth) blitBox(ctx, image, x1, x2, y1, y2, sourceX, sourceY)
}
