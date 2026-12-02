// Captures the microphone ("ja") and the system output ("oni") as two separate streams.
import { Chunker, encodeWav, rms, type Chunk } from '../core/chunker'
import type { Mode, Source } from '../shared/types'
import { currentT } from './i18n'

export interface CaptureHandlers {
  onLevel: (source: Source, level: number) => void
  /** When absent the audio is only measured (device test) and never saved. */
  onChunk?: (source: Source, chunk: Chunk) => void
  /** A device disappeared or the devices changed; capture should be restarted. */
  onInterrupted: () => void
}

export interface Capture {
  /** Stops capture, flushes the last fragments and returns the recorded length. */
  stop: () => number
}

async function openMic(deviceId: string): Promise<MediaStream> {
  const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base,
    })
  } catch (error) {
    // The chosen device may be unplugged: fall back to the default one.
    if (!deviceId) throw error
    return navigator.mediaDevices.getUserMedia({ audio: base })
  }
}

async function openSystemAudio(): Promise<MediaStream> {
  // The call audio is already digital: voice processing would only distort it.
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  })
  // Windows requires a video source; the picture itself is not used.
  for (const track of stream.getVideoTracks()) track.enabled = false
  if (!stream.getAudioTracks().length) {
    for (const track of stream.getTracks()) track.stop()
    throw new Error(currentT().noSystemAudio)
  }
  return stream
}

export async function startCapture(
  mode: Mode, micDeviceId: string, offsetMs: number, handlers: CaptureHandlers,
): Promise<Capture> {
  const streams: { source: Source; stream: MediaStream }[] = []
  let context: AudioContext | null = null
  const release = () => {
    for (const { stream } of streams) for (const track of stream.getTracks()) track.stop()
    void context?.close()
  }

  try {
    streams.push({ source: 'ja', stream: await openMic(micDeviceId) })
    if (mode === 'spotkanie') streams.push({ source: 'oni', stream: await openSystemAudio() })

    context = new AudioContext({ sampleRate: 16000 })
    await context.audioWorklet.addModule('./capture-worklet.js')
    await context.resume()

    const mute = context.createGain()
    mute.gain.value = 0
    mute.connect(context.destination)

    let samples = 0
    const chunkers: Chunker[] = []
    for (const { source, stream } of streams) {
      const chunker = new Chunker((chunk) => handlers.onChunk?.(source, chunk), {}, offsetMs)
      chunkers.push(chunker)
      const node = new AudioWorkletNode(context, 'capture')
      node.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (source === 'ja') samples += event.data.length
        handlers.onLevel(source, rms(event.data))
        if (handlers.onChunk) chunker.push(event.data)
      }
      context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(node)
      node.connect(mute)
    }

    let stopped = false
    const interrupted = () => {
      if (!stopped) handlers.onInterrupted()
    }
    for (const { stream } of streams) {
      for (const track of stream.getAudioTracks()) track.addEventListener('ended', interrupted)
    }
    // Some headsets report a "device change" when the microphone opens. Restart only if the
    // list of devices (including which one is the default) really differs.
    const listDevices = async () =>
      (await navigator.mediaDevices.enumerateDevices()).map((d) => `${d.kind}|${d.deviceId}|${d.label}`).sort().join('\n')
    const devicesAtStart = await listDevices()
    const devicesChanged = () => void listDevices().then((now) => now !== devicesAtStart && interrupted())
    navigator.mediaDevices.addEventListener('devicechange', devicesChanged)

    return {
      stop() {
        if (!stopped) {
          stopped = true
          navigator.mediaDevices.removeEventListener('devicechange', devicesChanged)
          for (const chunker of chunkers) chunker.flush()
          release()
        }
        return offsetMs + (samples / 16000) * 1000
      },
    }
  } catch (error) {
    release()
    throw error
  }
}

export { encodeWav }
