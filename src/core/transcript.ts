// Plain text transcript with speaker roles, ready to paste elsewhere.
import type { Meeting, Segment } from '../shared/types'
import { dict, type Dict, type UiLang } from '../shared/i18n'

function clock(ms: number): string {
  const total = Math.floor(ms / 1000)
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function role(segment: Segment, t: Dict): string {
  if (segment.source === 'oni') return t.roleThem
  return segment.echo === 'uncertain' ? t.roleUnknown : t.me
}

/** Clear echo is left out. Neighbouring fragments of one role become a single turn. */
export function transcriptText(
  meeting: Pick<Meeting, 'title' | 'createdAt'>, segments: Segment[], lang: UiLang = 'pl',
): string {
  const t = dict(lang)
  const turns: { role: string; startMs: number; text: string }[] = []
  for (const s of segments) {
    if (s.echo === 'echo') continue
    const last = turns[turns.length - 1]
    if (last && last.role === role(s, t)) last.text += ` ${s.text}`
    else turns.push({ role: role(s, t), startMs: s.startMs, text: s.text })
  }
  if (!turns.length) return ''
  const date = new Date(meeting.createdAt).toLocaleString(t.locale, { dateStyle: 'long', timeStyle: 'short' })
  return [
    t.transcriptHeading(meeting.title, date),
    t.transcriptRoles,
    t.transcriptDisclaimer,
    '',
    ...turns.map((t) => `[${clock(t.startMs)}] ${t.role}: ${t.text}`),
  ].join('\n')
}
