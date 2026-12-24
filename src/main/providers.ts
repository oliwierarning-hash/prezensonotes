// Picks the request function for the chosen service.
import type { Note } from '../shared/types'
import { qwenBaseUrl, type NotesProvider, type SttProvider } from '../shared/providers'
import { dict } from '../shared/i18n'
import { transcribeWithDeepInfra } from './deepinfra'
import { generateNoteWithGemini, type NotesRequest } from './gemini'
import { transcribeWithGroq, type Transcribe } from './groq'
import { generateNoteWithChat } from './openaiNotes'

export const TRANSCRIBERS: Record<SttProvider, Transcribe> = {
  groq: transcribeWithGroq,
  deepinfra: transcribeWithDeepInfra,
}

export async function generateNote(
  provider: NotesProvider, request: NotesRequest, qwenUrl: string, fetcher: typeof fetch = fetch,
): Promise<Note> {
  if (provider === 'gemini') return generateNoteWithGemini(request, fetcher)
  if (provider === 'deepinfra') {
    return generateNoteWithChat({
      name: 'DeepInfra', baseUrl: 'https://api.deepinfra.com/v1/openai',
      thinking: (effort) => ({ reasoning_effort: effort }),
    }, request, fetcher)
  }
  const baseUrl = qwenBaseUrl(qwenUrl)
  if (!baseUrl) throw new Error(dict(request.uiLang).badQwenUrl)
  return generateNoteWithChat({
    name: 'Qwen', baseUrl, thinking: (effort) => ({ enable_thinking: effort !== 'low' }),
  }, request, fetcher)
}
