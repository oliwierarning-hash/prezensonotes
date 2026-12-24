import type { UiLang } from './i18n'
import type { KeyName, NotesProvider, SttProvider } from './providers'
export type Source = 'ja' | 'oni'
export type Mode = 'spotkanie' | 'mikrofon'
export type SpokenLang = 'auto' | 'pl' | 'de' | 'en'
export type NoteLang = 'pl' | 'de' | 'en'

export interface Meeting {
  id: string
  title: string
  createdAt: string
  mode: Mode
  durationMs: number
  spokenLang: SpokenLang
  myNotes: string
  note: Note | null
}

export interface Segment {
  id: number
  source: Source
  startMs: number
  endMs: number
  text: string
  lowConfidence: boolean
  /** The user said these are their own words, so they are never treated as echo. */
  kept?: boolean
  /** Computed: the microphone probably (or possibly) picked up the other side. */
  echo?: 'echo' | 'uncertain'
}

export interface Point {
  tresc: string
  pewnosc: 'pewne' | 'do_weryfikacji'
  pochodzenie: 'transkrypcja' | 'notatki'
  zrodla: string[]
  cytat: string
  ostrzezenia?: string[]
}

export interface Task extends Omit<Point, 'tresc'> {
  zadanie: string
  wlasciciel: string | null
  termin_cytat: string | null
  termin_data: string | null
  done?: boolean
}

export interface Unclear {
  czas: string
  cytat: string
  problem: string
  zrodla: string[]
}

export interface Note {
  podsumowanie: string
  tematy: { tytul: string; podpunkty: Point[] }[]
  decyzje: Point[]
  kwestie_otwarte: Point[]
  niejasnosci: Unclear[]
  action_plan: Task[]
}

export interface PublicSettings {
  /** Language of the interface. Polish by default. */
  uiLang: UiLang
  spokenLang: SpokenLang
  noteLang: NoteLang
  vocabulary: string
  sttProvider: SttProvider
  sttModel: string
  notesProvider: NotesProvider
  notesModel: string
  /** Address of the Alibaba workspace, needed only for Qwen. */
  qwenUrl: string
  micDeviceId: string
  detectMeetings: boolean
  notesEffort: 'low' | 'medium' | 'high'
  /** Which keys are saved. The keys themselves never leave the main process. */
  savedKeys: Record<KeyName, boolean>
}

export type TemplateId = 'ogolne' | 'jeden_na_jeden' | 'klient' | 'glosowa'

export interface ConnectionResult {
  /** Name of the tested service. */
  name: string
  ok: boolean
  message: string
}

export type SettingsPatch = Partial<Omit<PublicSettings, 'savedKeys'> & Record<KeyName, string>>

/** Already translated text for the "looks like a meeting" window. */
export interface PromptText {
  lang: UiLang
  title: string
  app: string
  consent: string
  yes: string
  no: string
}

export interface QueueStatus {
  /** Fragments waiting for transcription, per meeting id. */
  pending: Record<string, number>
  /** Human readable reason why the queue is waiting, if it is. */
  problem: string | null
}

export interface RecordingState {
  recording: boolean
  levelMe: number
  levelThem: number
  warning: string | null
  /** Lets the small recording window speak the interface language. */
  uiLang?: UiLang
}

export interface Api {
  listMeetings(): Promise<Meeting[]>
  createMeeting(mode: Mode): Promise<Meeting>
  updateMeeting(
    id: string,
    patch: { title?: string; myNotes?: string; note?: Note; durationMs?: number; spokenLang?: SpokenLang },
  ): Promise<void>
  deleteMeeting(id: string): Promise<boolean>
  listSegments(meetingId: string): Promise<Segment[]>
  deleteSegment(id: number): Promise<void>
  keepSegment(id: number): Promise<void>
  saveChunk(chunk: { meetingId: string; source: Source; startMs: number; endMs: number; wav: ArrayBuffer }): Promise<void>
  getQueueStatus(): Promise<QueueStatus>
  retryQueue(): Promise<void>
  generateNote(meetingId: string, template: TemplateId): Promise<Note>
  /** Returns false when the user cancels the save dialog. */
  exportMarkdown(suggestedName: string, markdown: string): Promise<boolean>
  testConnections(): Promise<{ stt: ConnectionResult; notes: ConnectionResult }>
  onStartMeeting(cb: () => void): () => void
  onCallEnded(cb: (app: string) => void): () => void
  onPrompt(cb: (text: PromptText) => void): () => void
  answerPrompt(accept: boolean): void
  getSettings(): Promise<PublicSettings>
  saveSettings(patch: SettingsPatch): Promise<PublicSettings>
  copyText(text: string): Promise<void>
  setRecordingState(state: RecordingState): void
  stopped(): void
  onSegmentsChanged(cb: (meetingId: string) => void): () => void
  onQueueStatus(cb: (status: QueueStatus) => void): () => void
  onForceStop(cb: () => void): () => void
  onIndicatorState(cb: (state: RecordingState) => void): () => void
  focusMain(): void
}
