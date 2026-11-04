/**
 * requestAnimationFrame loop. `frame` receives the elapsed time since the
 * previous frame in milliseconds. Returns a function that stops the loop.
 */
export function startLoop(frame: (dtMs: number) => void): () => void {
  let last = performance.now()
  let handle = 0

  const tick = (now: number) => {
    const dt = now - last
    last = now
    frame(dt)
    handle = requestAnimationFrame(tick)
  }

  handle = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(handle)
}
