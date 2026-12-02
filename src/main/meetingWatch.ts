import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { MeetingDetector, meetingApps, parseMicUsage, type MeetingEvent } from '../core/micUsage'

const KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone'
const REG = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')

/** Polls (read-only) every 5 s. Returns a function that stops watching. */
export function watchMeetings(
  isEnabled: () => boolean, isRecording: () => boolean, onEvent: (event: MeetingEvent) => void,
): () => void {
  const detector = new MeetingDetector()
  let busy = false
  const timer = setInterval(() => {
    if (busy || !isEnabled()) return
    busy = true
    execFile(REG, ['query', KEY, '/s'], { windowsHide: true, timeout: 4000 }, (error, stdout) => {
      busy = false
      if (error) return
      for (const event of detector.update(meetingApps(parseMicUsage(stdout)), isRecording(), Date.now())) {
        onEvent(event)
      }
    })
  }, 5000)
  return () => clearInterval(timer)
}
