// Sends only invented data, to check that the keys and the request formats work.
import type { ConnectionResult, Meeting, Segment } from '../shared/types'
import { encodeWav } from '../core/chunker'
import { generateNoteWithGemini } from './gemini'
import { transcribeWithGroq } from './groq'
import { dict, type UiLang } from '../shared/i18n'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function testGroq(apiKey: string | null, model: string, lang: UiLang = 'pl'): Promise<ConnectionResult> {
  const t = dict(lang)
  if (!apiKey) return { ok: false, message: t.noSavedKey }
  try {
    const tone = new Float32Array(16000).map((_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / 16000))
    await transcribeWithGroq({
      wav: new Uint8Array(encodeWav(tone)), apiKey, model, language: 'pl', vocabulary: '',
    })
    return { ok: true, message: t.groqTestOk(model) }
  } catch (e) {
    return { ok: false, message: message(e) }
  }
}

export async function testGemini(
  apiKey: string | null, model: string, systemPrompt: string, schema: unknown, effort: 'low' | 'medium' | 'high',
  lang: UiLang = 'pl',
): Promise<ConnectionResult> {
  const t = dict(lang)
  if (!apiKey) return { ok: false, message: t.noSavedKey }
  const meeting: Meeting = {
    id: 'test', title: 'Rozmowa testowa', createdAt: new Date().toISOString(), mode: 'spotkanie',
    durationMs: 20000, spokenLang: 'pl', myNotes: '', note: null,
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
    const note = await generateNoteWithGemini({
      apiKey, model, systemPrompt, schema, meeting, segments, noteLang: 'pl', vocabulary: '', template: 'ogolne',
      effort, uiLang: lang,
    })
    const seconds = Math.round((Date.now() - begun) / 1000)
    const items = [...note.tematy.flatMap((t) => t.podpunkty), ...note.decyzje, ...note.kwestie_otwarte, ...note.action_plan]
    const flagged = items.filter((i) => i.pewnosc === 'do_weryfikacji').length
    const tasks = note.action_plan
      .map((task) => `${task.zadanie} (${task.wlasciciel ?? t.testNoOwner}, ${task.termin_data ?? task.termin_cytat ?? t.testNoDeadline})`)
      .join('; ')
    return {
      ok: true,
      message: t.geminiTestOk(model, seconds, note.tematy.length, flagged, tasks),
    }
  } catch (e) {
    return { ok: false, message: message(e) }
  }
}
