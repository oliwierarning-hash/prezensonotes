// Compares services on the same material: npm run porownaj [-- recording [exact-text.txt]]
// Without a recording it uses the invented conversation from proba/rozmowa.json.
import { app, BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Meeting, Note, Segment } from '../shared/types'
import { NOTES_PROVIDERS, STT_PROVIDERS, type NotesProvider, type SttProvider } from '../shared/providers'
import { Chunker, encodeWav, type Chunk } from '../core/chunker'
import { checkSampleNote, unknownNumbers, wordErrorRate } from '../core/compare'
import { toMarkdown } from '../core/markdown'
import { classify, type RawSegment } from './groq'
import { generateNote, TRANSCRIBERS } from './providers'
import { Settings } from './settings'
import { setUserData } from './userData'

const root = join(__dirname, '..', '..', '..')
const STT: [SttProvider, string][] = [
  ['groq', 'whisper-large-v3'],
  ['deepinfra', 'openai/whisper-large-v3'],
  ['deepinfra', 'openai/whisper-large-v3-turbo'],
]
const NOTES: [NotesProvider, string][] = [
  ['gemini', NOTES_PROVIDERS.gemini.models[0]],
  ['deepinfra', 'deepseek-ai/DeepSeek-V4.1-Flash'],
  ['deepinfra', 'Qwen/Qwen3.8-Flash'],
  ['qwen', 'qwen3.7-flash'],
]

interface Sample { data: string; wypowiedzi: ['ja' | 'oni', string][] }
interface Transcript { label: string; segments: Segment[]; text: string; low: number; dropped: number; seconds: number }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s+/g, ' ')

/** Lets Chromium decode any audio format it knows, to 16 kHz mono. */
async function decode(file: string): Promise<Float32Array> {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  try {
    await window.loadURL('about:blank')
    const encoded = readFileSync(file).toString('base64')
    const result: string = await window.webContents.executeJavaScript(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(encoded)}), (c) => c.charCodeAt(0))
      const audio = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes.buffer)
      const mono = new Float32Array(audio.length)
      for (let c = 0; c < audio.numberOfChannels; c++) {
        audio.getChannelData(c).forEach((v, i) => { mono[i] += v / audio.numberOfChannels })
      }
      const out = new Uint8Array(mono.buffer)
      let text = ''
      for (let i = 0; i < out.length; i += 32768) text += String.fromCharCode(...out.subarray(i, i + 32768))
      return btoa(text)
    })().catch((e) => { throw new Error('Nie udało się odczytać nagrania: ' + e) })`)
    const bytes = Uint8Array.from(Buffer.from(result, 'base64'))
    return new Float32Array(bytes.buffer)
  } finally {
    window.destroy()
  }
}

/** Reads the sample aloud with the Polish Windows voice. */
function speak(lines: string[]): { file: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'pn-'))
  const file = join(dir, 'proba.wav')
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="pl-PL">${lines.join('<break time="900ms"/>')}</speak>`
  writeFileSync(join(dir, 'proba.xml'), ssml, 'utf8')
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'pl-PL' } | Select-Object -First 1
if (-not $v) { throw 'Brak polskiego glosu w Windows' }
$s.SelectVoice($v.VoiceInfo.Name)
$s.SetOutputToWaveFile($env:PN_WAV)
$s.SpeakSsml([IO.File]::ReadAllText($env:PN_SSML))
$s.Dispose()`
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, PN_WAV: file, PN_SSML: join(dir, 'proba.xml') }, windowsHide: true, stdio: 'pipe',
  })
  return { file, done: () => rmSync(dir, { recursive: true, force: true }) }
}

function cut(samples: Float32Array): Chunk[] {
  const chunks: Chunk[] = []
  const chunker = new Chunker((c) => chunks.push(c))
  for (let i = 0; i < samples.length; i += 1600) chunker.push(samples.subarray(i, i + 1600))
  chunker.flush()
  return chunks
}

async function transcribe(
  settings: Settings, provider: SttProvider, model: string, chunks: Chunk[], apiKey: string,
): Promise<Transcript> {
  const segments: Segment[] = []
  let dropped = 0
  let busy = 0
  for (const chunk of chunks) {
    const request = {
      wav: new Uint8Array(encodeWav(chunk.samples)), apiKey, model, language: 'pl' as const,
      vocabulary: settings.public().vocabulary,
    }
    let raw: RawSegment[] = []
    for (let attempt = 1; ; attempt++) {
      const begun = Date.now()
      try {
        raw = await TRANSCRIBERS[provider](request)
        busy += Date.now() - begun
        break
      } catch (error) {
        const { status, retryAfterMs } = error as { status?: number; retryAfterMs?: number | null }
        if (attempt === 3 || !(status === 429 || (status ?? 0) >= 500)) throw error
        await new Promise((r) => setTimeout(r, Math.min(retryAfterMs ?? 10_000, 60_000)))
      }
    }
    for (const s of raw) {
      const kind = classify(s)
      if (kind === 'drop') {
        dropped++
        continue
      }
      segments.push({
        id: segments.length + 1, source: 'oni', text: s.text.trim(), lowConfidence: kind === 'low',
        startMs: chunk.startMs + Math.round(s.start * 1000), endMs: chunk.startMs + Math.round(s.end * 1000),
      })
    }
    if (provider === 'groq') await new Promise((r) => setTimeout(r, 3100)) // 20 requests per minute
  }
  return {
    label: `${STT_PROVIDERS[provider].name}: ${model}`, segments, dropped, seconds: busy / 1000,
    text: segments.map((s) => s.text).join(' '), low: segments.filter((s) => s.lowConfidence).length,
  }
}

async function run(): Promise<void> {
  const entry = process.argv.findIndex((a) => /compare\.js$/.test(a))
  const args = process.argv.slice(entry + 1).filter((a) => !a.startsWith('--'))
  const [recording, exactText] = args
  const flags = process.argv.filter((a) => a.startsWith('--'))
  const repeats = Number(flags.find((f) => f.startsWith('--proby='))?.slice(8)) || 3
  // The sample's notes do not need a transcript, so transcription can be left out.
  const notesOnly = !recording && flags.includes('--tylko-notatki')
  const wanted = flags.find((f) => f.startsWith('--model='))?.slice(8).toLowerCase()
  const settings = new Settings(join(app.getPath('userData'), 'settings.json'))
  const { qwenUrl } = settings.public()
  const stt = STT.filter(([p]) => !notesOnly && settings.key(STT_PROVIDERS[p].key))
  const notes = NOTES.filter(([p, m]) => (!wanted || m.toLowerCase().includes(wanted)) && settings.key(NOTES_PROVIDERS[p].key) && (p !== 'qwen' || qwenUrl))
  if (!stt.length && !notes.length) {
    throw new Error('Brak zapisanych kluczy. Uruchom aplikację (npm start), dodaj klucze w Ustawieniach i spróbuj ponownie.')
  }

  const sample: Sample = JSON.parse(readFileSync(join(root, 'proba', 'rozmowa.json'), 'utf8'))
  const report: string[] = [
    '# Porównanie usług', '',
    recording ? `Materiał: ${resolve(recording)}` : 'Materiał: wymyślona rozmowa z proba/rozmowa.json, czytana przez głos Windows.', '',
  ]
  const skipped = [...STT.filter((x) => !stt.includes(x)), ...NOTES.filter((x) => !notes.includes(x))].map(([, m]) => m)
  if (skipped.length) report.push(`Pominięte (brak klucza, adresu lub wyłączone): ${skipped.join(', ')}`, '')

  const transcripts: Transcript[] = []
  if (stt.length) {
    const voice = recording ? null : speak(sample.wypowiedzi.map(([, text]) => text))
    let chunks: Chunk[]
    try {
      chunks = cut(await decode(recording ? resolve(recording) : voice!.file))
    } finally {
      voice?.done()
    }
    const reference = recording
      ? (exactText ? readFileSync(resolve(exactText), 'utf8') : null)
      : sample.wypowiedzi.map(([, text]) => text).join(' ')
    report.push(
      '## Transkrypcja', '',
      reference ? 'Błędne słowa: inaczej zapisane liczby (420 zamiast „czterysta dwadzieścia”) też liczą się jako błąd.'
        : 'Bez dokładnego tekstu wzorcowego nie da się policzyć błędów. Porównaj teksty poniżej.', '',
      '| Model | Błędne słowa | Niepewne | Odrzucone | Czas |', '|---|---|---|---|---|',
    )
    for (const [provider, model] of stt) {
      console.log(`Transkrypcja: ${model}…`)
      try {
        const result = await transcribe(settings, provider, model, chunks, settings.key(STT_PROVIDERS[provider].key)!)
        transcripts.push(result)
        const wer = reference ? `${(wordErrorRate(reference, result.text) * 100).toFixed(1)}%` : '–'
        report.push(`| ${result.label} | ${wer} | ${result.low} | ${result.dropped} | ${result.seconds.toFixed(1)} s |`)
      } catch (error) {
        report.push(`| ${model} | błąd: ${cell(message(error))} | | | |`)
      }
    }
    report.push('')
    for (const t of transcripts) report.push(`### ${t.label}`, '', t.text || '(brak tekstu)', '')
  }

  // Every notes model gets the same text, so only the model differs.
  const unsure = flags.includes('--niepewne') ? [3, 8] : [] // lets you check that real doubts are still flagged
  const segments: Segment[] = recording
    ? transcripts[0]?.segments ?? []
    : sample.wypowiedzi.map(([source, text], i) => ({
      id: i + 1, source, text, startMs: i * 8000, endMs: i * 8000 + 7000, lowConfidence: unsure.includes(i + 1),
    }))
  if (notes.length && segments.length) {
    const meeting: Meeting = {
      id: 'porownanie', title: 'Rozmowa', createdAt: recording ? new Date().toISOString() : sample.data,
      mode: 'spotkanie', durationMs: segments.at(-1)!.endMs, spokenLang: 'pl', myNotes: '', note: null, client: null, conversationNo: null, sent: null,
    }
    const files = {
      systemPrompt: readFileSync(join(root, 'prompts', 'notatki-system.md'), 'utf8'),
      schema: JSON.parse(readFileSync(join(root, 'prompts', 'notatki-schema.json'), 'utf8')),
    }
    report.push(
      '## Notatki', '',
      recording ? `Tekst wejściowy: ${transcripts[0].label}. Pułapek nie sprawdzono, przeczytaj notatki poniżej.`
        : 'Pułapki wyłapują typowe zmyślenia, nie wszystkie. Przeczytaj też notatki poniżej.', '',
      '| Model | Próba | Pułapki | Do weryfikacji | Tokeny wej./wyj. | Czas |', '|---|---|---|---|---|---|',
    )
    const full: string[] = []
    for (const [provider, model] of notes) {
      for (let i = 1; i <= (recording ? 1 : repeats); i++) {
        console.log(`Notatka: ${model}, próba ${i}…`)
        const begun = Date.now()
        let usage = '–'
        try {
          const note: Note = await generateNote(provider, {
            apiKey: settings.key(NOTES_PROVIDERS[provider].key)!, model, meeting, segments, noteLang: 'pl',
            vocabulary: settings.public().vocabulary, template: 'klient', effort: settings.public().notesEffort, ...files,
            onUsage: (input, output) => { usage = `${input} / ${output}` },
          }, qwenUrl)
          const seconds = ((Date.now() - begun) / 1000).toFixed(0)
          const points = [...note.tematy.flatMap((t) => t.podpunkty), ...note.decyzje, ...note.kwestie_otwarte, ...note.action_plan]
          const flagged = points.filter((p) => p.pewnosc === 'do_weryfikacji').length
          let traps = '–'
          if (!recording) {
            const checks = checkSampleNote(note)
            const failed = checks.filter((c) => !c.ok).map((c) => c.name)
            const numbers = unknownNumbers(note)
            traps = `${checks.length - failed.length}/${checks.length}${failed.length ? `, nie: ${failed.join('; ')}` : ''}${numbers.length ? ` (${numbers.join(', ')})` : ''}`
          }
          report.push(`| ${model} | ${i} | ${traps} | ${flagged} z ${points.length} | ${usage} | ${seconds} s |`)
          const reasons = points.filter((p) => p.pewnosc === 'do_weryfikacji')
            .map((p) => `- ${(p.ostrzezenia ?? ['Model sam oznaczył punkt jako niepewny.']).join(' ')} Cytat: „${p.cytat}” (${p.zrodla.join(', ') || 'brak źródeł'})`)
          if (reasons.length) full.push(`### ${model}, próba ${i}: powody „do weryfikacji”`, '', ...reasons, '')
          full.push(`### ${model}, próba ${i}`, '', toMarkdown(meeting, note).replace(/^#/gm, '####'), '')
        } catch (error) {
          report.push(`| ${model} | ${i} | błąd: ${cell(message(error))} | | ${usage} | |`)
        }
      }
    }
    report.push('', ...full)
  }

  const dir = join(root, 'porownanie')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.md`)
  writeFileSync(file, report.join('\n'), 'utf8')
  console.log(`\nGotowe: ${file}`)
}

setUserData()
app.on('window-all-closed', () => {}) // the decoding window closes before the work is done
void app.whenReady().then(run).then(() => app.exit(0), (error) => {
  console.error(message(error))
  app.exit(1)
})
