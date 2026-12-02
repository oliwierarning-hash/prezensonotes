import type { SpokenLang } from '../shared/types'

export class ApiError extends Error {
  constructor(message: string, public status: number, public retryAfterMs: number | null = null) {
    super(message)
  }
}

export interface RawSegment {
  start: number
  end: number
  text: string
  avg_logprob?: number
  no_speech_prob?: number
  compression_ratio?: number
}

export interface SttRequest {
  wav: Uint8Array
  apiKey: string
  model: string
  language: SpokenLang
  vocabulary: string
}

export type Transcribe = (request: SttRequest) => Promise<RawSegment[]>

const SUPPORTED = { pl: ['pl', 'polish'], de: ['de', 'german'], en: ['en', 'english'] } as const
type Supported = keyof typeof SUPPORTED

export function supportedLanguage(detected: unknown): Supported | null {
  const value = String(detected).toLowerCase()
  return (Object.keys(SUPPORTED) as Supported[]).find((k) => (SUPPORTED[k] as readonly string[]).includes(value)) ?? null
}

/**
 * In automatic mode Whisper sometimes picks a language nobody speaks, mostly on short
 * fragments. Such a fragment is transcribed again in the last Polish/German/English one.
 */
export function createTranscriber(request: typeof requestGroq): Transcribe {
  let last: Supported = 'pl'
  return async (input) => {
    const first = await request(input)
    if (input.language !== 'auto' || first.language === undefined) return first.segments
    const detected = supportedLanguage(first.language)
    if (detected) {
      last = detected
      return first.segments
    }
    return (await request({ ...input, language: last })).segments
  }
}

async function requestGroq(
  { wav, apiKey, model, language, vocabulary }: SttRequest,
): Promise<{ segments: RawSegment[]; language?: unknown }> {
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'chunk.wav')
  form.append('model', model)
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  if (language !== 'auto') form.append('language', language)
  // The prompt is limited to 224 tokens; 500 characters stays safely below that.
  const prompt = vocabulary.replace(/\s+/g, ' ').trim().slice(0, 500)
  if (prompt) form.append('prompt', prompt)

  const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    const retry = Number(response.headers.get('retry-after'))
    const detail = (await response.text()).slice(0, 300)
    throw new ApiError(`Groq ${response.status}: ${detail}`, response.status, retry > 0 ? retry * 1000 : null)
  }
  const body: any = await response.json()
  if (!Array.isArray(body.segments)) throw new ApiError('Groq: brak segmentów w odpowiedzi', 502)
  return { segments: body.segments, language: body.language }
}

export const transcribeWithGroq: Transcribe = createTranscriber(requestGroq)

/** Thresholds are provisional and need tuning on real recordings. */
export function classify(s: RawSegment): 'drop' | 'low' | 'ok' {
  const noSpeech = s.no_speech_prob ?? 0
  const logprob = s.avg_logprob ?? 0
  const compression = s.compression_ratio ?? 1
  if (!s.text.trim() || (noSpeech > 0.8 && logprob < -1)) return 'drop'
  if (logprob < -0.7 || noSpeech > 0.5 || compression > 2.4) return 'low'
  return 'ok'
}
