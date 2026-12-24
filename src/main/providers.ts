// Picks the request function for the chosen service.
import type { Note } from '../shared/types'
import { qwenBaseUrl, type NotesProvider, type SttProvider } from '../shared/providers'
import { dict } from '../shared/i18n'
import { transcribeWithDeepInfra } from './deepinfra'
import { askGemini, writeNote, type ModelRequest, type NotesRequest } from './gemini'
import { transcribeWithGroq, type Transcribe } from './groq'
import { askChat } from './openaiNotes'

export const TRANSCRIBERS: Record<SttProvider, Transcribe> = {
  groq: transcribeWithGroq,
  deepinfra: transcribeWithDeepInfra,
}

export function generateNote(
  provider: NotesProvider, request: NotesRequest, qwenUrl: string, fetcher: typeof fetch = fetch,
): Promise<Note> {
  return writeNote(request, (r) => askModel(provider, r, qwenUrl, fetcher))
}

export async function askModel(
  provider: NotesProvider, request: ModelRequest, qwenUrl: string, fetcher: typeof fetch = fetch,
): Promise<unknown> {
  if (provider === 'gemini') return askGemini(request, fetcher)
  if (provider === 'deepinfra') {
    return askChat({
      name: 'DeepInfra', baseUrl: 'https://api.deepinfra.com/v1/openai',
      thinking: (effort) => ({ reasoning_effort: effort }),
    }, request, fetcher)
  }
  const baseUrl = qwenBaseUrl(qwenUrl)
  if (!baseUrl) throw new Error(dict(request.uiLang).badQwenUrl)
  return askChat({
    name: 'Qwen', baseUrl, thinking: (effort) => ({ enable_thinking: effort !== 'low' }),
  }, request, fetcher)
}
