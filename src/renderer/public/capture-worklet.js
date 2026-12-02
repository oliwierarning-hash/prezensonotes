// Collects audio into 100 ms frames (1600 samples at 16 kHz). Silence is posted too,
// which keeps the timeline of both channels aligned.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Float32Array(1600)
    this.used = 0
  }

  process(inputs) {
    const input = inputs[0]
    const length = input[0]?.length ?? 128
    for (let i = 0; i < length; i++) {
      let sample = 0
      for (const channel of input) sample += channel[i]
      this.frame[this.used++] = input.length ? sample / input.length : 0
      if (this.used === this.frame.length) {
        this.port.postMessage(this.frame.slice())
        this.used = 0
      }
    }
    return true
  }
}

registerProcessor('capture', CaptureProcessor)
