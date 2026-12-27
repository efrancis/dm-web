import type { SoundOutput, SoundVolume } from './sound.ts'

/**
 * The Amiga's sound hardware in Web Audio: each of F0709's two voices is a
 * pair of channels, one per ear, playing the same 8-bit samples at their
 * own volume (0-64, linear). Each side of the Amiga mixes two channels, so
 * a channel at full volume reaches half the output range.
 */

/** PAL Amiga colour clock: a channel plays one sample every `period` ticks of it. */
const PAL_CLOCK_HZ = 3546895
/** Amiga channel volumes go up to 64. */
const MAXIMUM_VOLUME = 64
/** Two channels share each side. */
const CHANNEL_SHARE = 0.5
/** How long resume() waits for the audio clock to move, checking this often. */
const DEVICE_START_TIMEOUT_MS = 1000
const DEVICE_START_POLL_MS = 10

interface Voice {
  readonly left: GainNode
  readonly right: GainNode
  source: AudioBufferSourceNode | null
}

export class WebAudioOutput implements SoundOutput {
  private readonly context: AudioContext
  private readonly buffers: (AudioBuffer | null)[]
  private readonly voices: Voice[]

  /**
   * Decode the sounds (WAV files by sound index, tools/export-a36m.ts). Until
   * one is decoded, starting it plays nothing.
   */
  constructor(sounds: readonly (ArrayBuffer | null)[], context = new AudioContext()) {
    this.context = context
    this.buffers = sounds.map(() => null)
    sounds.forEach((wav, index) => {
      if (wav) void context.decodeAudioData(wav).then((buffer) => (this.buffers[index] = buffer), () => console.warn(`Sound ${index} can't be decoded`))
    })
    const merger = context.createChannelMerger(2)
    merger.connect(context.destination)
    this.voices = [0, 1].map(() => {
      const left = context.createGain()
      const right = context.createGain()
      left.connect(merger, 0, 0)
      right.connect(merger, 0, 1)
      return { left, right, source: null }
    })
  }

  /**
   * Browsers only let audio start after a user gesture: call this from one.
   * Resolves once sounds can play: the context runs and its clock moves,
   * which it only does once the output device takes samples. On the first
   * page load the device can take a moment to start after resume() has
   * resolved, which cut or delayed the first sound (the FTL swoosh).
   */
  async resume(): Promise<void> {
    if (this.context.state === 'suspended') await this.context.resume().catch(() => {})
    if (this.context.state !== 'running') return
    const start = this.context.currentTime
    const giveUp = performance.now() + DEVICE_START_TIMEOUT_MS
    while (this.context.currentTime === start && performance.now() < giveUp) {
      await new Promise((resolve) => setTimeout(resolve, DEVICE_START_POLL_MS))
    }
  }

  isVoiceIdle(voice: number): boolean {
    return !this.voices[voice].source
  }

  start(voice: number, sound: number, volume: SoundVolume): void {
    const buffer = this.buffers[sound]
    if (buffer) this.play(voice, buffer, volume)
  }

  /**
   * Play signed 8-bit `samples` at an Amiga channel `period` (no F0709
   * conversion) on voice `voice`, if the browser lets audio play yet: a
   * sound that can't start now is dropped, not delayed.
   */
  startSamples(voice: number, samples: Uint8Array, period: number, volume: SoundVolume): void {
    if (this.context.state !== 'running' || !samples.length) return
    const buffer = this.context.createBuffer(1, samples.length, PAL_CLOCK_HZ / period)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < samples.length; i++) data[i] = ((samples[i] << 24) >> 24) / 128
    this.play(voice, buffer, volume)
  }

  private play(voice: number, buffer: AudioBuffer, volume: SoundVolume): void {
    const v = this.voices[voice]
    if (v.source) {
      v.source.onended = null
      v.source.stop()
    }
    v.left.gain.value = (volume.left / MAXIMUM_VOLUME) * CHANNEL_SHARE
    v.right.gain.value = (volume.right / MAXIMUM_VOLUME) * CHANNEL_SHARE
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(v.left)
    source.connect(v.right)
    source.onended = () => {
      if (v.source === source) v.source = null
    }
    v.source = source
    source.start()
  }
}
