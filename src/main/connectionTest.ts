// Sends only invented data, to check that the keys and the request formats work.
import type { ConnectionResult, Meeting, Segment } from '../shared/types'
import { encodeWav } from '../core/chunker'
import { generateNote, TRANSCRIBERS } from './providers'
import { NOTES_PROVIDERS, STT_PROVIDERS, type NotesProvider, type SttProvider } from '../shared/providers'
import { dict, type UiLang } from '../shared/i18n'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function testStt(
  provider: SttProvider, apiKey: string | null, model: string, lang: UiLang = 'pl',
): Promise<ConnectionResult> {
  const t = dict(lang)
  const name = STT_PROVIDERS[provider].name
  if (!apiKey) return { name, ok: false, message: t.noSavedKey }
  try {
    const tone = new Float32Array(16000).map((_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / 16000))
    await TRANSCRIBERS[provider]({
      wav: new Uint8Array(encodeWav(tone)), apiKey, model, language: 'pl', vocabulary: '',
    })
    return { name, ok: true, message: t.sttTestOk(model) }
  } catch (e) {
    return { name, ok: false, message: message(e) }
  }
}

export async function testNotes(
  provider: NotesProvider, apiKey: string | null, model: string, qwenUrl: string, systemPrompt: string, schema: unknown, effort: 'low' | 'medium' | 'high',
  lang: UiLang = 'pl',
): Promise<ConnectionResult> {
  const t = dict(lang)
  const name = NOTES_PROVIDERS[provider].name
  if (!apiKey) return { name, ok: false, message: t.noSavedKey }
  const meeting: Meeting = {
    id: 'test', title: 'Rozmowa testowa', createdAt: new Date().toISOString(), mode: 'spotkanie',
    durationMs: 20000, spokenLang: 'pl', myNotes: '', note: null, client: null, conversationNo: null, sent: null,
  }
  const line = (id: number, source: 'ja' | 'oni', text: string): Segment =>
    ({ id, source, text, startMs: id * 5000, endMs: id * 5000 + 4000, lowConfidence: false })
  const segments = [
    line(1, 'oni', 'Potrzebujemy oferty na wdrożenie.'),
    line(2, 'ja', 'Dobrze, wyślę ofertę jutro.'),
    line(3, 'oni', 'Ktoś powinien też sprawdzić umowę.'),
  ]
  try {
    const begun = Date.now()
    const note = await generateNote(provider, {
      apiKey, model, systemPrompt, schema, meeting, segments, noteLang: 'pl', vocabulary: '', template: 'ogolne',
      effort, uiLang: lang,
    }, qwenUrl)
    const seconds = Math.round((Date.now() - begun) / 1000)
    const items = [...note.tematy.flatMap((t) => t.podpunkty), ...note.decyzje, ...note.kwestie_otwarte, ...note.action_plan]
    const flagged = items.filter((i) => i.pewnosc === 'do_weryfikacji').length
    const tasks = note.action_plan
      .map((task) => `${task.zadanie} (${task.wlasciciel ?? t.testNoOwner}, ${task.termin_data ?? task.termin_cytat ?? t.testNoDeadline})`)
      .join('; ')
    return {
      name,
      ok: true,
      message: t.notesTestOk(model, seconds, note.tematy.length, flagged, tasks),
    }
  } catch (e) {
    return { name, ok: false, message: message(e) }
  }
}
