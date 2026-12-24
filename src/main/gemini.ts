import type { Meeting, Note, NoteLang, Segment, TemplateId } from '../shared/types'
import { assertNoteShape, segmentKey, verifyNote } from '../core/verify'
import { dict, type UiLang } from '../shared/i18n'
import { ApiError } from './groq'

const LANGUAGE_NAMES: Record<NoteLang, string> = { pl: 'polski', de: 'niemiecki', en: 'angielski' }

export function formatTime(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

// Keeps transcript text from closing or opening the data blocks.
const safe = (s: string) => s.replace(/</g, '‹')

const TEMPLATES: Record<TemplateId, string> = {
  ogolne: 'Ogólne spotkanie.',
  jeden_na_jeden: 'Rozmowa 1:1. Zwróć szczególną uwagę na postępy, trudności, informacje zwrotne i uzgodnienia.',
  klient: 'Spotkanie z klientem. Zwróć szczególną uwagę na potrzeby, zastrzeżenia, budżet, warunki i następne kroki.',
  glosowa: 'Notatka głosowa jednej osoby (użytkownika). Zwróć szczególną uwagę na pomysły i rzeczy do zrobienia. Nie przedstawiaj ich jako ustaleń z innymi osobami.',
}

export function buildInput(
  meeting: Meeting, segments: Segment[], noteLang: NoteLang, vocabulary: string, template: TemplateId = 'ogolne',
): string {
  const date = new Date(meeting.createdAt)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const day = date.toLocaleDateString('pl-PL', { weekday: 'long' })
  const isoDay = date.toLocaleDateString('sv-SE') // local RRRR-MM-DD
  const transcript = segments.map((s) => JSON.stringify({
    id: segmentKey(s.id), czas: formatTime(s.startMs), zrodlo: s.source, tekst: safe(s.text),
    ...(s.lowConfidence ? { niska_pewnosc: true } : {}),
    ...(s.echo === 'uncertain' ? { echo_mozliwe: true } : {}),
  }))
  return [
    '<spotkanie>',
    `data: ${isoDay} (${day}), strefa: ${zone}`,
    `jezyk notatki: ${LANGUAGE_NAMES[noteLang]}`,
    `tytul: ${safe(meeting.title)}`,
    '</spotkanie>',
    `<szablon>${TEMPLATES[template] ?? TEMPLATES.ogolne}</szablon>`,
    `<slownik>\n${safe(vocabulary)}\n</slownik>`,
    `<moje_notatki>\n${safe(meeting.myNotes)}\n</moje_notatki>`,
    `<transkrypcja>\n${transcript.join('\n')}\n</transkrypcja>`,
  ].join('\n')
}

/** Replaces local $ref entries with their definitions, which more APIs accept. */
export function inlineRefs(schema: any): any {
  const walk = (node: any): any => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    if (typeof node.$ref === 'string') return walk(schema.$defs[node.$ref.split('/').pop()!])
    return Object.fromEntries(Object.entries(node).filter(([k]) => k !== '$defs').map(([k, v]) => [k, walk(v)]))
  }
  return walk(schema)
}

/** One question to a model that must answer with JSON in the given schema. */
export interface ModelRequest {
  apiKey: string
  model: string
  systemPrompt: string
  schema: unknown
  input: string
  /** Language of error messages. */
  uiLang?: UiLang
  /** How long the model may "think". Lower is faster. */
  effort?: 'low' | 'medium' | 'high'
  /** Tokens used, thinking included in the output. */
  onUsage?: (input: number, output: number) => void
}

export interface NotesRequest extends Omit<ModelRequest, 'input'> {
  meeting: Meeting
  segments: Segment[]
  noteLang: NoteLang
  vocabulary: string
  template: TemplateId
}

const TIMEOUT_MS = 180_000

/** Asks for a note and checks the answer against the source material. */
export async function writeNote(r: NotesRequest, ask: (request: ModelRequest) => Promise<unknown>): Promise<Note> {
  // Clear echo is neither sent to the model nor accepted as evidence.
  const segments = r.segments.filter((s) => s.echo !== 'echo')
  const { apiKey, model, systemPrompt, schema, uiLang, effort, onUsage } = r
  const input = buildInput(r.meeting, segments, r.noteLang, r.vocabulary, r.template)
  const answer = await ask({ apiKey, model, systemPrompt, schema, uiLang, effort, onUsage, input })
  return verifyNote(assertNoteShape(answer), segments, r.meeting.myNotes, uiLang)
}

export const generateNoteWithGemini = (r: NotesRequest, fetcher: typeof fetch = fetch, retryDelayMs = 3000): Promise<Note> =>
  writeNote(r, (request) => askGemini(request, fetcher, retryDelayMs))

export async function askGemini(
  r: ModelRequest, fetcher: typeof fetch = fetch, retryDelayMs = 3000,
): Promise<unknown> {
  const t = dict(r.uiLang)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(r.model)}:generateContent`
  const deadline = AbortSignal.timeout(TIMEOUT_MS)
  const send = (withThinking: boolean) => fetcher(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': r.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: r.systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: r.input }] }],
      generationConfig: {
        responseMimeType: 'application/json', responseJsonSchema: inlineRefs(r.schema),
        ...(withThinking && r.effort ? { thinkingConfig: { thinkingLevel: r.effort.toUpperCase() } } : {}),
      },
    }),
    signal: deadline,
  })

  let body: any
  try {
    let withThinking = true
    let retried = false
    for (;;) {
      const response = await send(withThinking)
      if (response.ok) {
        body = await response.json()
        break
      }
      const detail = (await response.text()).slice(0, 400)
      // Not every model accepts a thinking level.
      if (response.status === 400 && withThinking && r.effort && /thinking/i.test(detail)) {
        withThinking = false
        continue
      }
      if (response.status === 429) throw new ApiError(t.notesQuota('Gemini'), 429)
      if ((response.status === 500 || response.status === 503) && !retried) {
        retried = true
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
        continue
      }
      if (response.status === 503) throw new ApiError(t.notesOverloaded('Gemini'), 503)
      throw new ApiError(`Gemini ${response.status}: ${detail}`, response.status)
    }
  } catch (error) {
    if (deadline.aborted) {
      throw new Error(t.notesTimeout('Gemini'))
    }
    throw error
  }
  const used = body.usageMetadata
  if (used) r.onUsage?.(used.promptTokenCount ?? 0, (used.candidatesTokenCount ?? 0) + (used.thoughtsTokenCount ?? 0))
  const candidate = body.candidates?.[0]
  if (!candidate) throw new Error(t.notesEmpty('Gemini'))
  if (candidate.finishReason !== 'STOP') {
    throw new Error(t.notesUnfinished('Gemini', candidate.finishReason))
  }
  const text = (candidate.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(t.notesBadJson('Gemini'))
  }
}
