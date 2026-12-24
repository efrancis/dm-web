/**
 * The page's one AudioContext, made on first use. The welcome page's Start
 * button resumes it from its click, which may come before the game has
 * loaded: browsers only let audio start from a user gesture.
 */
let context: AudioContext | null = null

export function audioContext(): AudioContext {
  context ??= new AudioContext()
  return context
}
