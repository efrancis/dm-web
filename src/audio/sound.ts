import type { TickEngine } from '../core/tickEngine.ts'
import { EventType } from '../core/timeline.ts'
import { CREATURE_INFO, CREATURE_SOUNDS, DISTANCE_TO_SOUND_VOLUME, SOUNDS } from '../data/tables.ts'
import { isPartyResting } from '../party/rest.ts'
import { Direction, type Party } from '../dungeon/party.ts'

/**
 * The game's sounds (SOUND.C): F0064 requests a sound at a square, F0505
 * gives each ear an Amiga channel volume (0-64) from where that square lies
 * relative to the party, and F0709 plays it on one of two stereo voices
 * (Amiga channels 3 + 2 and 0 + 1). Most sounds wait until the end of the
 * game tick (F0065), where only the two loudest requested in the tick play.
 *
 * Like the game's globals, this is one module-level state: initSound() hands
 * it the party and the engine, setSoundOutput() the speakers. Until then
 * requests are ignored.
 */

/** DEFS.H C00_SOUND_* .. C34_SOUND_*: indices into G0060_as_Graphic562_Sounds (SOUNDS). */
export const Sound = {
  None: -1,
  MetallicThud: 0,
  Switch: 1,
  DoorRattle: 2,
  DoorRattleEntrance: 3,
  WoodenThud: 4,
  StrongExplosion: 5,
  WeakExplosion: 6,
  Scream: 7,
  Swallow: 8,
  Champion0Damaged: 9,
  CombatAttack: 13,
  Buzz: 14,
  PartyDamaged: 15,
  Spell: 16,
  WarCry: 17,
  BlowHorn: 18,
  FirstAttack: 19,
  FirstMovement: 28,
} as const

/** DEFS.H C00_MODE_* (the sound modes of F0064). Higher values play mode - 1 ticks later. */
export const SoundMode = {
  /** C00: stop the louder-matching voice and play now (blocked party, swallowing, teleporter buzz, screams). */
  PlayImmediately: 0,
  /** C01: play at the end of the tick if no louder (or, as loud, higher priority) sounds are pending. */
  PlayIfPrioritized: 1,
  /** C02: play one tick later, so the sound requested just before goes first. */
  PlayOneTickLater: 2,
} as const
export type SoundMode = (typeof SoundMode)[keyof typeof SoundMode]

/** SOUND_VOLUME: Amiga channel volumes 0-64. */
export interface SoundVolume {
  readonly left: number
  readonly right: number
}

/** What actually makes noise: two stereo voices that each play one sound at a time. */
export interface SoundOutput {
  /** Whether voice 0 or 1 has finished its sound (CheckIO on its left channel). */
  isVoiceIdle(voice: number): boolean
  /** Stop whatever voice `voice` plays and start sound `sound` at these volumes. */
  start(voice: number, sound: number, volume: SoundVolume): void
}

/** G2003_aauc_CreatureSounds columns. */
const ATTACK_SOUND = 0
const MOVEMENT_SOUND = 1

/** G2003's attack sound of a creature type (Sound.None if it has none). */
export function creatureAttackSound(creatureType: number): number {
  const ordinal = CREATURE_INFO[creatureType].attackSoundOrdinal
  return ordinal ? CREATURE_SOUNDS[ordinal - 1][ATTACK_SOUND] : Sound.None
}

/** Port of F0514_MOVE_GetSound: a creature type's movement sound (silent while the party rests). */
export function creatureMovementSound(creatureType: number): number {
  if (isPartyResting()) return Sound.None
  const ordinal = CREATURE_INFO[creatureType].attackSoundOrdinal
  return ordinal ? CREATURE_SOUNDS[ordinal - 1][MOVEMENT_SOUND] : Sound.None
}

/** F0505: a sound more than 12 squares away on either axis is not heard. */
const AUDIBLE_DISTANCE = 12

let party: Party | null = null
let engine: TickEngine | null = null
let output: SoundOutput | null = null
/** G3239 / G3240 and their volumes (G1026 / G1027): the sounds F0065 plays at the end of the tick. */
const pending: { sound: number; volume: SoundVolume }[] = []
/** G1024_as_SoundVolume: the volumes each voice was last started with. */
const voiceVolumes: SoundVolume[] = [{ left: 0, right: 0 }, { left: 0, right: 0 }]

/** Connect sounds to the game: the party (where it hears from) and the engine (delayed sounds, C20 events). */
export function initSound(gameParty: Party, gameEngine: TickEngine): void {
  party = gameParty
  engine = gameEngine
  engine.timeline.on(EventType.PlaySound, ({ payload }) => requestPlaySound(payload.sound, payload.mapIndex, payload.x, payload.y, SoundMode.PlayIfPrioritized))
}

export function setSoundOutput(soundOutput: SoundOutput | null): void {
  output = soundOutput
}

/**
 * Port of F0064_SOUND_RequestPlay_CPSD: request sound `sound` at square
 * (x, y) of map `mapIndex` (G0272_i_CurrentMapIndex, the map the code runs
 * on). Except in C00 mode, sounds on other maps than the party's are not
 * played.
 */
export function requestPlaySound(sound: number, mapIndex: number, x: number, y: number, mode: number): void {
  if (!party || !engine || sound === Sound.None) return
  if (mode && mapIndex !== party.mapIndex) return
  if (sound < 0 || sound >= SOUNDS.length) return
  if (mode > SoundMode.PlayIfPrioritized) {
    engine.schedule(mode - 1, EventType.PlaySound, { sound, mapIndex, x, y }, SOUNDS[sound].priority)
    return
  }
  const volume = soundVolume(party, x, y)
  if (!volume) return
  if (mode === SoundMode.PlayImmediately) {
    startSound(sound, volume)
    return
  }
  // Keep the requested sound if it is louder, or as loud with a higher priority, than a pending one.
  if (pending.length < 2) {
    pending.push({ sound, volume })
    return
  }
  const [first, second] = pending
  if (compareVolumes(volume, first.volume) === 1 || compareVolumes(volume, second.volume) === 1) {
    pending[compareVolumes(first.volume, second.volume) === 1 ? 1 : 0] = { sound, volume }
  } else if (compareVolumes(volume, first.volume) === 0 && SOUNDS[sound].priority > SOUNDS[first.sound].priority) {
    pending[0] = { sound, volume }
  } else if (compareVolumes(volume, second.volume) === 0 && SOUNDS[sound].priority > SOUNDS[second.sound].priority) {
    pending[1] = { sound, volume }
  }
}

/** Port of F0065_SOUND_PlayPendingSound_CPSD, once per game tick. */
export function playPendingSounds(): void {
  for (const { sound, volume } of pending) startSound(sound, volume)
  pending.length = 0
}

/**
 * Port of F0505_SOUND_GetVolume: turn the square into (squares to the
 * party's right, squares behind the party) and read each ear's volume in
 * G1028, the left ear with the side mirrored. Null if out of earshot.
 */
export function soundVolume(listener: { readonly x: number; readonly y: number; readonly direction: Direction }, x: number, y: number): SoundVolume | null {
  const dx = x - listener.x
  const dy = y - listener.y
  let right: number
  let behind: number
  switch (listener.direction) {
    case Direction.North:
      right = dx
      behind = dy
      break
    case Direction.East:
      right = dy
      behind = -dx
      break
    case Direction.South:
      right = -dx
      behind = -dy
      break
    default:
      right = -dy
      behind = dx
  }
  if (Math.abs(right) > AUDIBLE_DISTANCE || Math.abs(behind) > AUDIBLE_DISTANCE) return null
  const row = DISTANCE_TO_SOUND_VOLUME[behind + AUDIBLE_DISTANCE]
  return { left: row[-right + AUDIBLE_DISTANCE], right: row[right + AUDIBLE_DISTANCE] }
}

/** Port of F0502_SOUND_CompareVolumes: compares the loudness class (left + right below 15, up to 25, above) of two volumes. */
function compareVolumes(a: SoundVolume, b: SoundVolume): number {
  const loudness = (v: SoundVolume) => {
    const total = v.left + v.right
    return total > 25 ? 2 : total < 15 ? 0 : 1
  }
  return Math.sign(loudness(a) - loudness(b))
}

/** F0709_StartSound at a given volume, outside the game (G3077_s_EntranceSoundVolume at the entrance). */
export const startSoundAtVolume = (sound: number, volume: SoundVolume) => startSound(sound, volume)

/** Port of F0709_StartSound's voice choice: a free voice, else the one started with the quieter sound (voice 0 when equal). */
function startSound(sound: number, volume: SoundVolume): void {
  if (!output) return
  let voice: number
  if (output.isVoiceIdle(0)) voice = 0
  else if (output.isVoiceIdle(1)) voice = 1
  else voice = compareVolumes(voiceVolumes[0], voiceVolumes[1]) === 1 ? 1 : 0
  voiceVolumes[voice] = volume
  output.start(voice, sound, volume)
}
