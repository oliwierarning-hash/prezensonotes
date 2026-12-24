// A dictated correction: speech to text, text to a list of operations, operations applied to the note.
import type { Meeting, VoiceEditResult } from '../shared/types'
import type { Dict, UiLang } from '../shared/i18n'
import { applyEdits, assertEditShape, noteForModel } from '../core/editNote'
import { ApiError, classify, type RawSegment } from './groq'

const safe = (s: string) => s.replace(/</g, '‹')

export function buildEditInput(meeting: Meeting, heard: string, vocabulary: string, lang: UiLang, now = new Date()): string {
  const day = (date: Date) => `${date.toLocaleDateString('sv-SE')} (${date.toLocaleDateString('pl-PL', { weekday: 'long' })})`
  return [
    `<daty>\ndzisiaj: ${day(now)}\nspotkanie: ${day(new Date(meeting.createdAt))}\n</daty>`,
    `<jezyk_uzytkownika>${lang === 'pl' ? 'polski' : 'angielski'}</jezyk_uzytkownika>`,
    `<slownik>\n${safe(vocabulary)}\n${safe(meeting.client?.name ?? '')}\n</slownik>`,
    `<notatka>\n${safe(JSON.stringify(noteForModel(meeting.note!), null, 1))}\n</notatka>`,
    `<poprawka>\n${safe(heard)}\n</poprawka>`,
  ].join('\n')
}

export interface VoiceEditDeps {
  getMeeting: () => Meeting | null
  transcribe: (wav: Uint8Array) => Promise<RawSegment[]>
  ask: (input: string) => Promise<unknown>
  save: (note: NonNullable<Meeting['note']>) => void
  vocabulary: string
  sttName: string
  lang: UiLang
  t: Dict
}

export async function voiceEdit(wavs: Uint8Array[], d: VoiceEditDeps): Promise<VoiceEditResult> {
  const meeting = d.getMeeting()
  if (!meeting?.note) throw new Error(d.t.noSuchMeeting)
  const parts: string[] = []
  for (const wav of wavs) {
    try {
      parts.push(...(await d.transcribe(wav)).filter((s) => classify(s) !== 'drop').map((s) => s.text.trim()))
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) throw new Error(d.t.queueBadKey(d.sttName))
      if (error instanceof ApiError && error.status === 429) throw new Error(d.t.notesQuota(d.sttName))
      throw error
    }
  }
  const heard = parts.join(' ').trim()
  if (!heard) throw new Error(d.t.nothingHeard)

  const answer = assertEditShape(await d.ask(buildEditInput(meeting, heard, d.vocabulary, d.lang)))
  const { note, applied, skipped } = applyEdits(meeting.note, answer.operacje)
  const result = { heard, applied, skipped, unclear: answer.niejasne?.trim() || null }
  if (!applied) return { ...result, note: null }
  // The answer describes the note as it was. Never write it over something newer.
  if (JSON.stringify(d.getMeeting()?.note) !== JSON.stringify(meeting.note)) throw new Error(d.t.noteChangedMeanwhile)
  d.save(note)
  return { ...result, note }
}
