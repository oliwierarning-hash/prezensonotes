import { useCallback, useEffect, useRef, useState } from 'react'
import type { Meeting, RecordingState } from '../shared/types'
import { appLabel } from '../shared/i18n'
import { encodeWav, startCapture, type Capture } from './audio'
import { currentLang, currentT } from './i18n'

const SPEECH_LEVEL = 0.008
const AUTO_STOP_MS = 15 * 60_000

export interface Recorder {
  meetingId: string | null
  state: RecordingState
  error: string | null
  start: (meeting: Meeting) => Promise<void>
  stop: () => Promise<void>
}

const IDLE: RecordingState = { recording: false, levelMe: 0, levelThem: 0, warning: null }

export function useRecorder(onStopped: () => void): Recorder {
  const [meetingId, setMeetingId] = useState<string | null>(null)
  const [state, setState] = useState<RecordingState>(IDLE)
  const [error, setError] = useState<string | null>(null)
  const session = useRef<null | { mode: Meeting['mode']; stop: () => Promise<void> }>(null)
  const busy = useRef(false)
  const stoppedRef = useRef(onStopped)
  stoppedRef.current = onStopped

  const stop = useCallback(async () => {
    await session.current?.stop()
  }, [])

  const start = useCallback(async (meeting: Meeting) => {
    if (session.current || busy.current) return
    busy.current = true
    setError(null)
    try {
      const settings = await window.api.getSettings()
      const saves = new Set<Promise<void>>()
      const levels = { ja: 0, oni: 0 }
      const begun = Date.now()
      const lastSound = { ja: begun, oni: begun }
      let capture: Capture | null = null
      let timer = 0
      let length = meeting.durationMs
      let finished = false
      let restarting = false
      let deviceWarning: string | null = null

      const open = () =>
        startCapture(meeting.mode, settings.micDeviceId, length, {
          onLevel(source, level) {
            levels[source] = level
            if (level >= SPEECH_LEVEL) lastSound[source] = Date.now()
          },
          onChunk(source, chunk) {
            const save = window.api
              .saveChunk({
                meetingId: meeting.id, source, startMs: chunk.startMs, endMs: chunk.endMs,
                wav: encodeWav(chunk.samples),
              })
              .catch((e) => setError(currentT().chunkSaveFailed(e.message)))
              .finally(() => saves.delete(save))
            saves.add(save)
          },
          onInterrupted: () => void restart(),
        })

      const finish = async () => {
        if (finished) return
        finished = true
        window.clearInterval(timer)
        if (capture) length = capture.stop()
        await Promise.all(saves)
        await window.api.updateMeeting(meeting.id, { durationMs: length })
        session.current = null
        setMeetingId(null)
        setState(IDLE)
        window.api.setRecordingState(IDLE)
        window.api.stopped()
        stoppedRef.current()
      }

      // Plugging headphones in or out changes the devices, so open both streams again.
      const restart = async () => {
        if (finished || restarting) return
        restarting = true
        if (capture) length = capture.stop()
        capture = null
        deviceWarning = currentT().deviceChanged
        await new Promise((r) => setTimeout(r, 1200))
        try {
          const next = finished ? null : await open()
          if (finished) next?.stop()
          else capture = next
          deviceWarning = null
        } catch (e) {
          setError(currentT().deviceChangeStopped((e as Error).message))
          await finish()
        }
        restarting = false
      }

      capture = await open()
      session.current = { mode: meeting.mode, stop: finish }
      setMeetingId(meeting.id)

      timer = window.setInterval(() => {
        const now = Date.now()
        if (now - Math.max(lastSound.ja, meeting.mode === 'spotkanie' ? lastSound.oni : 0) > AUTO_STOP_MS) {
          setError(currentT().silenceStopped)
          void finish()
          return
        }
        const next = { recording: true, levelMe: levels.ja, levelThem: levels.oni, warning: deviceWarning, uiLang: currentLang() }
        setState(next)
        window.api.setRecordingState(next)
      }, 200)
    } catch (e) {
      setError(currentT().startFailed((e as Error).message))
    } finally {
      busy.current = false
    }
  }, [])

  useEffect(
    () => window.api.onForceStop(() => {
      if (session.current) void session.current.stop()
      else window.api.stopped()
    }),
    [],
  )

  useEffect(
    () => window.api.onCallEnded((app) => {
      if (session.current?.mode !== 'spotkanie') return
      setError(currentT().callEnded(appLabel(app, currentLang())))
      void session.current.stop()
    }),
    [],
  )

  return { meetingId, state, error, start, stop }
}
