// Transcribes saved audio fragments one by one. Fragments stay on disk until their text is
// stored, so a missing key, lost connection or app restart does not lose the meeting.
import { readFileSync, rmSync } from 'node:fs'
import type { QueueStatus, SpokenLang } from '../shared/types'
import type { Db } from './db'
import { ApiError, classify, type SttRequest, type Transcribe } from './groq'
import { STT_PROVIDERS, type SttProvider } from '../shared/providers'
import { dict, type UiLang } from '../shared/i18n'

export interface SttConfig {
  provider: SttProvider
  apiKey: string | null
  model: string
  language: SpokenLang
  vocabulary: string
}

export interface QueueDeps {
  db: Db
  /** The provider comes from the same config as the key, so a key never reaches another service. */
  transcribe: (request: SttRequest, provider: SttProvider) => ReturnType<Transcribe>
  /** The language belongs to the meeting the fragment comes from. */
  config: (meetingId: string) => SttConfig
  onSegments: (meetingId: string) => void
  onStatus: (status: QueueStatus) => void
  /** Language of the problem messages shown in the app. */
  uiLang?: () => UiLang
  /** Groq's limit is 20 requests per minute. */
  minIntervalMs?: number
}

const MAX_ATTEMPTS = 3

export class TranscriptionQueue {
  private running = false
  private stopped = false
  private timer: NodeJS.Timeout | null = null
  private lastRequest = 0
  private problem: string | null = null

  constructor(private deps: QueueDeps) {}

  status(): QueueStatus {
    return { pending: this.deps.db.pendingCounts(), problem: this.problem }
  }

  private publish(): void {
    this.deps.onStatus(this.status())
  }

  /** Starts working unless already busy or waiting for a retry. */
  kick(): void {
    this.publish()
    if (!this.running && !this.timer && !this.stopped) void this.run()
  }

  /** Retry now, including fragments that were given up on. */
  retry(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.problem = null
    this.deps.db.resetAttempts()
    this.kick()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  private waitAndResume(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = null
      this.kick()
    }, ms)
  }

  private async run(): Promise<void> {
    this.running = true
    try {
      while (!this.stopped) {
        const t = dict(this.deps.uiLang?.())
        const chunk = this.deps.db.nextChunk(MAX_ATTEMPTS)
        if (!chunk) break
        const { provider, ...config } = this.deps.config(chunk.meetingId)
        const service = STT_PROVIDERS[provider].name
        if (!config.apiKey) {
          this.problem = t.queueNoKey(service)
          break
        }

        const wait = this.lastRequest + (this.deps.minIntervalMs ?? 3100) - Date.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
        if (this.stopped) break

        let wav: Uint8Array
        try {
          wav = readFileSync(chunk.path)
        } catch {
          this.problem = t.queueMissingFile
          this.deps.db.completeChunk(chunk, [])
          continue
        }

        try {
          this.lastRequest = Date.now()
          const raw = await this.deps.transcribe({ ...config, apiKey: config.apiKey, wav }, provider)
          if (this.stopped) break
          const length = chunk.endMs - chunk.startMs
          const clamp = (ms: number) => chunk.startMs + Math.min(length, Math.max(0, Math.round(ms)))
          const segments = raw.flatMap((s) => {
            const kind = classify(s)
            return kind === 'drop' ? [] : [{
              source: chunk.source, startMs: clamp(s.start * 1000), endMs: clamp(s.end * 1000),
              text: s.text.trim(), lowConfidence: kind === 'low',
            }]
          })
          // Fails if the meeting was deleted while the request was running; nothing to keep then.
          try {
            this.deps.db.completeChunk(chunk, segments)
          } catch (error) {
            if (this.deps.db.getMeeting(chunk.meetingId)) throw error
          }
          rmSync(chunk.path, { force: true })
          this.problem = null
          this.deps.onSegments(chunk.meetingId)
          this.publish()
        } catch (error) {
          if (this.stopped) break
          const status = error instanceof ApiError ? error.status : 0
          const message = error instanceof Error ? error.message : String(error)
          if (status === 401 || status === 403) {
            this.problem = t.queueBadKey(service)
            break
          }
          if (status === 429) {
            const delay = (error as ApiError).retryAfterMs ?? 60_000
            this.problem = t.queueRateLimit(service, Math.ceil(delay / 1000))
            this.waitAndResume(delay)
            break
          }
          if (status === 0 || status >= 500) {
            this.problem = t.queueOffline(service, message)
            this.waitAndResume(30_000)
            break
          }
          this.problem = message
          this.deps.db.failChunk(chunk.id)
        }
      }
    } catch (error) {
      this.problem = error instanceof Error ? error.message : String(error)
    } finally {
      this.running = false
      if (!this.stopped) this.publish()
    }
  }
}
