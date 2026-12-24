// Notes from services that speak the OpenAI chat format: DeepInfra and Alibaba (Qwen).
import type { Note } from '../shared/types'
import { assertNoteShape, verifyNote } from '../core/verify'
import { dict } from '../shared/i18n'
import { buildInput, inlineRefs, type NotesRequest } from './gemini'
import { ApiError } from './groq'

export interface ChatService {
  name: string
  baseUrl: string
  /** Extra request fields that set how long the model may think. */
  thinking: (effort: 'low' | 'medium' | 'high') => Record<string, unknown>
}

const TIMEOUT_MS = 180_000

export async function generateNoteWithChat(
  service: ChatService, r: NotesRequest, fetcher: typeof fetch = fetch, retryDelayMs = 3000,
): Promise<Note> {
  const t = dict(r.uiLang)
  // Clear echo is neither sent to the model nor accepted as evidence.
  const segments = r.segments.filter((s) => s.echo !== 'echo')
  const input = buildInput(r.meeting, segments, r.noteLang, r.vocabulary, r.template)
  const schema = inlineRefs(r.schema)
  const deadline = AbortSignal.timeout(TIMEOUT_MS)
  let withThinking = !!r.effort
  let withSchema = true
  let retried = false

  const send = () => fetcher(`${service.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${r.apiKey}` },
    body: JSON.stringify({
      model: r.model,
      messages: [
        { role: 'system', content: withSchema ? r.systemPrompt : `${r.systemPrompt}\n\nSchemat JSON:\n${JSON.stringify(schema)}` },
        { role: 'user', content: input },
      ],
      response_format: withSchema
        ? { type: 'json_schema', json_schema: { name: 'notatka', strict: true, schema } }
        : { type: 'json_object' },
      ...(withThinking && r.effort ? service.thinking(r.effort) : {}),
    }),
    signal: deadline,
  })

  let body: any
  try {
    for (;;) {
      const response = await send()
      if (response.ok) {
        body = await response.json()
        break
      }
      const detail = (await response.text()).slice(0, 400)
      if (response.status === 400 && withThinking && /thinking|reasoning/i.test(detail)) {
        withThinking = false
        continue
      }
      // Not every model accepts a schema. The answer's shape is checked below either way.
      if (response.status === 400 && withSchema && /schema|response_format/i.test(detail)) {
        withSchema = false
        continue
      }
      if (response.status === 429) throw new ApiError(t.notesQuota(service.name), 429)
      if (response.status >= 500 && !retried) {
        retried = true
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
        continue
      }
      if (response.status === 503) throw new ApiError(t.notesOverloaded(service.name), 503)
      throw new ApiError(`${service.name} ${response.status}: ${detail}`, response.status)
    }
  } catch (error) {
    if (deadline.aborted) throw new Error(t.notesTimeout(service.name))
    throw error
  }
  if (body.usage) r.onUsage?.(body.usage.prompt_tokens ?? 0, body.usage.completion_tokens ?? 0)
  const choice = body.choices?.[0]
  if (!choice) throw new Error(t.notesEmpty(service.name))
  if (choice.finish_reason !== 'stop') throw new Error(t.notesUnfinished(service.name, String(choice.finish_reason)))
  let parsed: unknown
  try {
    parsed = JSON.parse(choice.message?.content ?? '')
  } catch {
    throw new Error(t.notesBadJson(service.name))
  }
  return verifyNote(assertNoteShape(parsed), segments, r.meeting.myNotes, r.uiLang)
}
