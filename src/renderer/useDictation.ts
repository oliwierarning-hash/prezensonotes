import { useEffect, useRef, useState } from 'react'
import { encodeWav, startCapture, type Capture } from './audio'
import { currentT } from './i18n'

/** A correction is a few sentences; this only stops a recording someone forgot about. */
const MAX_MS = 3 * 60_000

export interface Dictation {
  active: boolean
  level: number
  seconds: number
  start: () => Promise<void>
  /** Ends the recording and passes the fragments on. */
  finish: () => void
  cancel: () => void
}

/** Records a short message from the microphone only. Nothing is written to disk. */
export function useDictation(onDone: (wavs: ArrayBuffer[]) => void, onError: (message: string) => void): Dictation {
  const [active, setActive] = useState(false)
  const [level, setLevel] = useState(0)
  const [seconds, setSeconds] = useState(0)
  /** Changes with every start and end, so a late callback knows it is out of date. */
  const run = useRef(0)
  const current = useRef<null | { capture: Capture | null; wavs: ArrayBuffer[]; timer: number }>(null)
  const callbacks = useRef({ onDone, onError })
  callbacks.current = { onDone, onError }

  const end = (): ArrayBuffer[] => {
    const session = current.current
    if (!session) return []
    run.current++
    window.clearInterval(session.timer)
    session.capture?.stop() // hands over the last fragment
    current.current = null
    setActive(false)
    setLevel(0)
    return session.wavs
  }

  const finish = () => {
    if (current.current?.capture) callbacks.current.onDone(end())
  }

  const start = async () => {
    if (current.current) return
    const id = ++run.current
    const session = { capture: null as Capture | null, wavs: [] as ArrayBuffer[], timer: 0 }
    current.current = session
    setSeconds(0)
    setActive(true)
    try {
      const { micDeviceId } = await window.api.getSettings()
      if (run.current !== id) return
      const capture = await startCapture('mikrofon', micDeviceId, 0, {
        onLevel: (_source, value) => run.current === id && setLevel(value),
        onChunk: (_source, chunk) => session.wavs.push(encodeWav(chunk.samples)),
        // Half a correction could change the wrong thing, so it is dropped.
        onInterrupted: () => {
          if (run.current !== id) return
          end()
          callbacks.current.onError(currentT().dictationInterrupted)
        },
      })
      if (run.current !== id) return void capture.stop()
      session.capture = capture
      const begun = Date.now()
      session.timer = window.setInterval(() => {
        setSeconds(Math.floor((Date.now() - begun) / 1000))
        if (Date.now() - begun >= MAX_MS) finish()
      }, 250)
    } catch (e) {
      if (run.current !== id) return
      end()
      callbacks.current.onError(currentT().startFailed((e as Error).message))
    }
  }

  useEffect(() => {
    // Sent before the computer sleeps.
    const off = window.api.onForceStop(() => {
      if (!current.current) return
      end()
      callbacks.current.onError(currentT().dictationInterrupted)
    })
    return () => {
      off()
      end()
    }
  }, [])

  return { active, level, seconds, start, finish, cancel: () => void end() }
}
