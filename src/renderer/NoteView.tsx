import { useEffect, useRef, useState } from 'react'
import { toMarkdown } from '../core/markdown'
import { transcriptText } from '../core/transcript'
import type { Meeting, Note, QueueStatus, Segment, SpokenLang, TemplateId, VoiceEditResult } from '../shared/types'
import { changedSinceSent } from '../core/conversation'
import { Bars } from './Bars'
import { ClientBar } from './ClientBar'
import { EnhancedNote } from './EnhancedNote'
import { formatTime, TranscriptPanel } from './TranscriptPanel'
import type { Recorder } from './useRecorder'
import { useDictation } from './useDictation'
import { useI18n } from './i18n'

/** Earlier versions of each note, newest last. Kept until the app closes, also when another note is opened. */
const history = new Map<string, Note[]>()
/** Versions that were undone. Any new change clears them. */
const undoneNotes = new Map<string, Note[]>()
const remember = (id: string, note: Note) => {
  history.set(id, [...(history.get(id) ?? []), note].slice(-100))
  undoneNotes.delete(id)
}

interface Props {
  meeting: Meeting
  recorder: Recorder
  queue: QueueStatus
  onChange: (patch: Partial<Meeting>) => void
  onDelete: () => void
  /** Client data and numbers can change in several meetings at once. */
  onReload: (meetings: Meeting[]) => void
}

export function NoteView({ meeting, recorder, queue, onChange, onDelete, onReload }: Props) {
  const [segments, setSegments] = useState<Segment[]>([])
  const [panel, setPanel] = useState(false)
  const [highlight, setHighlight] = useState<string[]>([])
  const [tab, setTab] = useState<'mine' | 'ai'>(meeting.note ? 'ai' : 'mine')
  const [generating, setGenerating] = useState(false)
  const [sending, setSending] = useState(false)
  const [template, setTemplate] = useState<TemplateId>(meeting.mode === 'mikrofon' ? 'glosowa' : 'ogolne')
  const [message, setMessage] = useState<string | null>(null)
  const { lang, t } = useI18n()
  const alive = useRef(true)
  /** Typing without a longer pause is one step back, not one per key. */
  const lastTyped = useRef(0)
  const [applying, setApplying] = useState(false)
  const [voiceResult, setVoiceResult] = useState<VoiceEditResult | null>(null)
  /** The recording of a correction that failed, so it doesn't have to be dictated again. */
  const [failedVoice, setFailedVoice] = useState<ArrayBuffer[] | null>(null)
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    if (!generating) return
    setSeconds(0)
    const begun = Date.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - begun) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [generating])

  const recording = recorder.meetingId === meeting.id
  const otherRecording = recorder.meetingId !== null && !recording
  const pending = queue.pending[meeting.id] ?? 0
  // While recording, durationMs still holds the length from before this session.
  const speakers = recording &&
    segments.filter((s) => s.echo === 'echo' && s.startMs >= meeting.durationMs).length >= 2

  useEffect(() => {
    alive.current = true
    const load = () => window.api.listSegments(meeting.id).then((s) => alive.current && setSegments(s))
    void load()
    const off = window.api.onSegmentsChanged((id) => id === meeting.id && void load())
    return () => {
      alive.current = false
      off()
    }
  }, [meeting.id])

  const generate = async () => {
    setMessage(null)
    if (pending > 0 && !window.confirm(t.confirmPending(pending))) return
    if ((meeting.note?.edytowano || meeting.note?.action_plan.some((t) => t.done)) && !window.confirm(t.confirmReplace)) return
    setVoiceResult(null)
    setFailedVoice(null)
    setGenerating(true)
    const begun = Date.now()
    try {
      const note = await window.api.generateNote(meeting.id, template)
      if (meeting.note) remember(meeting.id, meeting.note)
      onChange({ note })
      if (alive.current) {
        setTab('ai')
        setMessage(t.noteReady(Math.round((Date.now() - begun) / 1000)))
      }
    } catch (e) {
      if (alive.current) setMessage(errorText(e))
    } finally {
      if (alive.current) setGenerating(false)
    }
  }

  const errorText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  const apply = async (change: Promise<Meeting[]>) => {
    setMessage(null)
    try {
      onReload(await change)
    } catch (e) {
      if (alive.current) setMessage(errorText(e))
    }
  }
  const send = async () => {
    setSending(true)
    await apply(window.api.sendToPrezenso(meeting.id))
    if (alive.current) setSending(false)
  }

  const copyTranscript = async () => {
    try {
      const text = transcriptText(meeting, await window.api.listSegments(meeting.id), lang)
      if (!text) return setMessage(t.nothingToCopy)
      await window.api.copyText(text)
      setMessage(
        pending > 0 || recording
          ? t.copiedPartial(pending)
          : t.copiedFull,
      )
    } catch (e) {
      setMessage(t.copyFailed((e as Error).message))
    }
  }

  const saveNote = (note: Note) => {
    onChange({ note })
    void window.api.updateMeeting(meeting.id, { note })
  }

  const editByHand = (note: Note) => {
    if (Date.now() - lastTyped.current > 1500) remember(meeting.id, meeting.note!)
    lastTyped.current = Date.now()
    setVoiceResult(null)
    setFailedVoice(null)
    saveNote(note)
  }

  const step = (from: Map<string, Note[]>, to: Map<string, Note[]>) => {
    const steps = from.get(meeting.id) ?? []
    if (!steps.length || busy) return
    from.set(meeting.id, steps.slice(0, -1))
    to.set(meeting.id, [...(to.get(meeting.id) ?? []), meeting.note!])
    lastTyped.current = 0
    setVoiceResult(null)
    setFailedVoice(null)
    saveNote(steps[steps.length - 1])
  }
  const undo = () => step(history, undoneNotes)
  const redo = () => step(undoneNotes, history)

  const applyVoice = async (wavs: ArrayBuffer[]) => {
    setMessage(null)
    setFailedVoice(null)
    if (!wavs.length) return setMessage(t.nothingHeard)
    const before = meeting.note!
    setApplying(true)
    try {
      const result = await window.api.voiceEditNote(meeting.id, wavs)
      if (result.note) {
        remember(meeting.id, before)
        onChange({ note: result.note })
      }
      if (alive.current) setVoiceResult(result)
    } catch (e) {
      if (alive.current) {
        setMessage(errorText(e))
        setFailedVoice(wavs)
      }
    } finally {
      if (alive.current) setApplying(false)
    }
  }
  const dictation = useDictation((wavs) => void applyVoice(wavs), setMessage)
  const busy = generating || applying || dictation.active

  const edit = (patch: { title?: string; myNotes?: string }) => {
    onChange(patch)
    void window.api.updateMeeting(meeting.id, patch)
  }

  return (
    <main className="note">
      <div className="note-scroll">
        <div className="eyebrow">
          {meeting.mode === 'spotkanie' ? t.kindMeeting : t.kindVoice} ·{' '}
          {new Date(meeting.createdAt).toLocaleString(t.locale, { dateStyle: 'long', timeStyle: 'short' })}
        </div>
        <input className="title" value={meeting.title} onChange={(e) => edit({ title: e.target.value })} aria-label={t.titleLabel} />
        <div className="note-meta">
          <span>{meeting.mode === 'spotkanie' ? t.modeMeeting : t.modeMic}</span>
          {meeting.durationMs > 0 && <span>{t.recorded(formatTime(meeting.durationMs))}</span>}
          <button className="link" onClick={onDelete} disabled={recording}>{t.delete}</button>
        </div>

        <ClientBar meeting={meeting} apply={apply} />

        {meeting.note && (
          <div className="tabs">
            <div className="segmented" role="group" aria-label={t.noteView}>
              <button className={tab === 'mine' ? 'active' : ''} aria-pressed={tab === 'mine'} disabled={dictation.active} onClick={() => setTab('mine')}>{t.myNotes}</button>
              <button className={tab === 'ai' ? 'active' : ''} aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}>{t.enhanced}</button>
            </div>
            <button className="link push" onClick={() => window.api.copyText(toMarkdown(meeting, meeting.note!, lang)).then(() => setMessage(t.copiedMarkdown))}>
              {t.copy}
            </button>
            <button
              className="link"
              onClick={() =>
                window.api.exportMarkdown(meeting.title, toMarkdown(meeting, meeting.note!, lang))
                  .then((saved) => saved && setMessage(t.savedFile))
                  .catch((e) => setMessage(t.saveFileFailed((e as Error).message)))
              }
            >
              {t.saveToFile}
            </button>
            {meeting.sent && (
              <span className="hint">
                {changedSinceSent(meeting) ? t.changedAfterSending
                  : t.sentAt(new Date(meeting.sent.at).toLocaleString(t.locale, { dateStyle: 'short', timeStyle: 'short' }))}
              </span>
            )}
            {(!meeting.sent || changedSinceSent(meeting)) && (
              <button onClick={() => void send()} disabled={sending || busy || !meeting.client} title={meeting.client ? undefined : t.sendNeedsClient}>
                {sending ? t.sending : meeting.sent ? t.sendAgain : t.send}
              </button>
            )}
          </div>
        )}

        {tab === 'ai' && meeting.note && (
          <div className="edit-top">
            <div className="edit-bar">
              {dictation.active ? (
                <>
                  <span className="meter"><Bars level={dictation.level} /> {formatTime(dictation.seconds * 1000)}</span>
                  <span className="hint">{t.dictationHint}</span>
                  <button className="primary push" onClick={dictation.finish}>{t.dictationDone}</button>
                  <button onClick={dictation.cancel}>{t.cancel}</button>
                </>
              ) : (
                <>
                  <button
                    disabled={busy || recorder.meetingId !== null}
                    onClick={() => {
                      setMessage(null)
                      setVoiceResult(null)
                      setFailedVoice(null)
                      void dictation.start()
                    }}
                  >
                    {t.editByVoice}
                  </button>
                  {applying && <span className="hint" role="status">{t.dictationWorking}</span>}
                  {!!history.get(meeting.id)?.length && <button className="link push" disabled={busy} onClick={undo}>{t.undo}</button>}
                </>
              )}
            </div>
          {voiceResult && (
            <div className="voice-result" role="status">
              <p>{t.heardWords} „{voiceResult.heard}”</p>
              <p>
                <b>{voiceResult.applied ? t.editsApplied(voiceResult.applied) : t.editsNone}</b>
                {voiceResult.skipped > 0 && ` ${t.editsSkipped(voiceResult.skipped)}`}
              </p>
              {voiceResult.unclear && <p className="warnings">{t.editsUnclear} {voiceResult.unclear}</p>}
            </div>
          )}
          </div>
        )}

        {tab === 'ai' && meeting.note ? (
          <EnhancedNote
            note={meeting.note}
            locked={busy}
            onChange={editByHand}
            onUndo={undo}
            onRedo={redo}
            onShowSources={(keys) => {
              setHighlight([...keys])
              setPanel(true)
            }}
          />
        ) : (
          <textarea
            className="editor"
            placeholder={t.editorPlaceholder}
            value={meeting.myNotes}
            onChange={(e) => edit({ myNotes: e.target.value })}
          />
        )}
      </div>

      {panel && (
        <TranscriptPanel
          segments={segments}
          pending={pending}
          highlight={highlight}
          onClose={() => setPanel(false)}
          onKeep={(id) =>
            void window.api.keepSegment(id)
              .then(() => window.api.listSegments(meeting.id))
              .then((fresh) => alive.current && setSegments(fresh))
          }
          onDelete={(id) => {
            if (!window.confirm(t.confirmDeleteSegment)) return
            // Reload: deleting a fragment can change which others count as echo.
            void window.api.deleteSegment(id)
              .then(() => window.api.listSegments(meeting.id))
              .then((fresh) => alive.current && setSegments(fresh))
          }}
        />
      )}

      {(recording && recorder.state.warning) && <div className="banner warn">{recorder.state.warning}</div>}
      {speakers && (
        <div className="banner warn" role="status">{t.speakersWarning}</div>
      )}
      {recorder.error && <div className="banner warn">{recorder.error}</div>}
      {queue.problem && (
        <div className="banner warn">
          {queue.problem} <button onClick={() => window.api.retryQueue()}>{t.retry}</button>
        </div>
      )}
      {message && (
        <div className="banner">
          {message} {failedVoice && <button onClick={() => void applyVoice(failedVoice)}>{t.retry}</button>}
        </div>
      )}
      {generating && (
        <div className="banner" role="status">
          {t.generating(seconds)}
        </div>
      )}

      <footer className="dock">
        <button
          className={`wave ${panel ? 'active' : ''}`}
          onClick={() => {
            setHighlight([])
            setPanel(!panel)
          }}
          title={t.transcript} aria-label={t.transcript}
        >
          <Bars level={recording ? Math.max(recorder.state.levelMe, recorder.state.levelThem) : 0.02} />
        </button>
        {recording ? (
          <>
            <span className="meter">{t.me} <Bars level={recorder.state.levelMe} /></span>
            {meeting.mode === 'spotkanie' && <span className="meter">{t.them} <Bars level={recorder.state.levelThem} /></span>}
            <button className="stop" onClick={() => void recorder.stop()}>{t.stop}</button>
          </>
        ) : (
          <button onClick={() => void recorder.start(meeting)} disabled={otherRecording || dictation.active}>
            {meeting.durationMs > 0 ? t.resume : t.record}
          </button>
        )}
        <button onClick={() => void copyTranscript()} disabled={!segments.length}>{t.copyTranscript}</button>
        <span className="spacer" />
        <select
          value={meeting.spokenLang}
          aria-label={t.spokenLanguage}
          title={t.spokenLanguageHint}
          onChange={(e) => {
            const spokenLang = e.target.value as SpokenLang
            onChange({ spokenLang })
            void window.api.updateMeeting(meeting.id, { spokenLang })
          }}
        >
          <option value="pl">{t.speechPl}</option>
          <option value="en">{t.speechEn}</option>
          <option value="de">{t.speechDe}</option>
          <option value="auto">{t.speechAuto}</option>
        </select>
        <select value={template} onChange={(e) => setTemplate(e.target.value as TemplateId)} aria-label={t.template}>
          <option value="ogolne">{t.templateGeneral}</option>
          <option value="jeden_na_jeden">{t.templateOneOnOne}</option>
          <option value="klient">{t.templateClient}</option>
          <option value="glosowa">{t.templateVoice}</option>
        </select>
        <button className="primary" onClick={() => void generate()} disabled={busy || recording}>
          {generating ? t.creatingNote : meeting.note ? t.regenerate : t.enhance}
        </button>
      </footer>
    </main>
  )
}
