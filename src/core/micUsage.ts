// Meeting detection based on which application Windows reports as using the microphone.

/** Parses `reg query ...\ConsentStore\microphone /s`. A stop time of 0 means "in use now". */
export function parseMicUsage(output: string): string[] {
  const active: string[] = []
  let app = ''
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith('HKEY_')) {
      // Desktop apps are stored as a path with '#' instead of '\'.
      app = line.trim().split('\\').pop()!.split('#').pop()!
    } else if (/^\s+LastUsedTimeStop\s+REG_QWORD\s+0x0\s*$/.test(line)) {
      active.push(app)
    }
  }
  return active
}

const MEETING_APPS: [RegExp, string][] = [
  [/^zoom\.exe$/i, 'Zoom'],
  [/^(ms-teams|teams)\.exe$|^MSTeams_|^MicrosoftTeams_/i, 'Teams'],
  [/^chrome\.exe$/i, 'Chrome (np. Google Meet)'],
  [/^msedge\.exe$/i, 'Edge (np. Google Meet)'],
  [/^firefox\.exe$/i, 'Firefox (np. Google Meet)'],
  [/^(brave|opera)\.exe$/i, 'przeglądarka (np. Google Meet)'],
  [/webex|^CiscoCollabHost\.exe$/i, 'Webex'],
]

export function meetingApps(active: string[]): string[] {
  const names = active.flatMap((a) => MEETING_APPS.filter(([pattern]) => pattern.test(a)).map(([, name]) => name))
  return [...new Set(names)]
}

export type MeetingEvent = { type: 'started' | 'ended'; app: string }

export class MeetingDetector {
  private previous = new Set<string>()
  /** Call apps seen during the current recording, with the time each stopped using the mic. */
  private watched = new Map<string, number | null>()
  private endReported = false

  constructor(private endAfterMs = 60_000) {}

  update(apps: string[], recording: boolean, now: number): MeetingEvent[] {
    const events: MeetingEvent[] = []
    if (!recording) {
      this.watched.clear()
      this.endReported = false
      for (const app of apps) if (!this.previous.has(app)) events.push({ type: 'started', app })
    } else {
      for (const app of apps) this.watched.set(app, null)
      for (const [app, since] of this.watched) {
        if (!apps.includes(app) && since === null) this.watched.set(app, now)
      }
      const times = [...this.watched.values()]
      const allGone = times.length > 0 && times.every((t) => t !== null && now - t >= this.endAfterMs)
      if (allGone && !this.endReported) {
        this.endReported = true
        events.push({ type: 'ended', app: [...this.watched.keys()].join(', ') })
      }
      if (apps.length) this.endReported = false
    }
    this.previous = new Set(apps)
    return events
  }
}
