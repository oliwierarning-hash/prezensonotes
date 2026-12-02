// Cuts a continuous 16 kHz mono stream into pieces that contain speech, preferably at pauses.
// Silence is never sent: Whisper tends to invent text for it.

export interface Chunk {
  samples: Float32Array
  startMs: number
  endMs: number
}

export interface ChunkerOptions {
  sampleRate?: number
  /** RMS above this counts as speech. Provisional, to be tuned on real hardware. */
  threshold?: number
  /** A pause this long ends a chunk that is already at least minMs long. */
  pauseMs?: number
  /** A pause this long ends a chunk of any length. */
  longPauseMs?: number
  minMs?: number
  maxMs?: number
  /** Chunks with less speech than this are dropped. */
  minSpeechMs?: number
  preRollMs?: number
}

export function rms(frame: Float32Array): number {
  let sum = 0
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
  return frame.length ? Math.sqrt(sum / frame.length) : 0
}

export class Chunker {
  private o: Required<ChunkerOptions>
  private frames: Float32Array[] = []
  private preRoll: Float32Array[] = []
  private preRollLength = 0
  private length = 0
  private speechSamples = 0
  private silenceSamples = 0
  private position = 0
  private startSample = 0

  constructor(private emit: (chunk: Chunk) => void, options: ChunkerOptions = {}, private offsetMs = 0) {
    this.o = {
      sampleRate: 16000, threshold: 0.008, pauseMs: 800, longPauseMs: 2500,
      minMs: 8000, maxMs: 25000, minSpeechMs: 400, preRollMs: 300, ...options,
    }
  }

  private ms(samples: number): number {
    return (samples / this.o.sampleRate) * 1000
  }

  push(frame: Float32Array): void {
    const copy = frame.slice()
    const speech = rms(copy) >= this.o.threshold
    const frameStart = this.position
    this.position += copy.length

    if (this.length === 0 && !speech) {
      this.preRoll.push(copy)
      this.preRollLength += copy.length
      while (this.preRoll.length && this.ms(this.preRollLength - this.preRoll[0].length) >= this.o.preRollMs) {
        this.preRollLength -= this.preRoll.shift()!.length
      }
      return
    }

    if (this.length === 0) {
      this.startSample = frameStart - this.preRollLength
      this.frames = this.preRoll
      this.length = this.preRollLength
      this.preRoll = []
      this.preRollLength = 0
    }

    this.frames.push(copy)
    this.length += copy.length
    if (speech) {
      this.speechSamples += copy.length
      this.silenceSamples = 0
    } else {
      this.silenceSamples += copy.length
    }

    const silence = this.ms(this.silenceSamples)
    const total = this.ms(this.length)
    if (total >= this.o.maxMs || silence >= this.o.longPauseMs || (total >= this.o.minMs && silence >= this.o.pauseMs)) {
      this.flush()
    }
  }

  flush(): void {
    if (this.length && this.ms(this.speechSamples) >= this.o.minSpeechMs) {
      const samples = new Float32Array(this.length)
      let at = 0
      for (const f of this.frames) {
        samples.set(f, at)
        at += f.length
      }
      this.emit({
        samples,
        startMs: Math.round(this.offsetMs + this.ms(this.startSample)),
        endMs: Math.round(this.offsetMs + this.ms(this.startSample + this.length)),
      })
    }
    this.frames = []
    this.length = 0
    this.speechSamples = 0
    this.silenceSamples = 0
  }
}

export function encodeWav(samples: Float32Array, sampleRate = 16000): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i))
  }
  text(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return buffer
}
