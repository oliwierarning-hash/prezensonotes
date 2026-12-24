import { ApiError, createTranscriber, type RawSegment, type SttRequest, type Transcribe } from './groq'

export async function requestDeepInfra(
  { wav, apiKey, model, language, vocabulary }: SttRequest, fetcher: typeof fetch = fetch,
): Promise<{ segments: RawSegment[]; language?: unknown }> {
  const form = new FormData()
  form.append('audio', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'chunk.wav')
  form.append('task', 'transcribe')
  form.append('temperature', '0')
  if (language !== 'auto') form.append('language', language)
  const prompt = vocabulary.replace(/\s+/g, ' ').trim().slice(0, 500)
  if (prompt) form.append('initial_prompt', prompt)

  const path = model.split('/').map(encodeURIComponent).join('/')
  const response = await fetcher(`https://api.deepinfra.com/v1/inference/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    const retry = Number(response.headers.get('retry-after'))
    const detail = (await response.text()).slice(0, 300)
    throw new ApiError(`DeepInfra ${response.status}: ${detail}`, response.status, retry > 0 ? retry * 1000 : null)
  }
  const body: any = await response.json()
  if (!Array.isArray(body.segments)) throw new ApiError('DeepInfra: brak segmentów w odpowiedzi', 502)
  const segments = (body.segments as RawSegment[]).map((s) => {
    // Without these numbers invented text cannot be filtered out, so mark it as unsure instead of trusting it.
    const measured = Number.isFinite(s.avg_logprob) && Number.isFinite(s.no_speech_prob)
    return measured ? s : { ...s, avg_logprob: -0.9 }
  })
  return { segments, language: body.language }
}

export const transcribeWithDeepInfra: Transcribe = createTranscriber((r) => requestDeepInfra(r))
