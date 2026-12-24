import { useEffect, useMemo, useRef, useState } from 'react'
import type { Meeting, Mode, QueueStatus } from '../shared/types'
import { dict, UI_LANGS, type Dict, type UiLang } from '../shared/i18n'
import { I18nContext, setCurrentLang } from './i18n'
import { NoteView } from './NoteView'
import { SettingsView } from './SettingsView'
import { useRecorder } from './useRecorder'

function dayLabel(iso: string, t: Dict): string {
  const date = new Date(iso)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days === 0) return t.today
  if (days === 1) return t.yesterday
  return date.toLocaleDateString(t.locale, { weekday: 'long', day: 'numeric', month: 'long' })
}

export function App() {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [view, setView] = useState<string | 'settings' | null>(null)
  const [query, setQuery] = useState('')
  const [queue, setQueue] = useState<QueueStatus>({ pending: {}, problem: null })
  const [lang, setLangState] = useState<UiLang>('pl')
  const t = dict(lang)
  const setLang = (next: UiLang) => {
    setCurrentLang(next)
    setLangState(next)
    void window.api.saveSettings({ uiLang: next })
  }

  const reloadDurations = () =>
    window.api.listMeetings().then((fresh) =>
      // Only the recorded length changes behind our back; keep text that may still be saving.
      setMeetings((old) => old.map((m) => ({ ...m, durationMs: fresh.find((f) => f.id === m.id)?.durationMs ?? m.durationMs }))),
    )
  const recorder = useRecorder(() => void reloadDurations())

  useEffect(() => {
    void window.api.listMeetings().then(setMeetings)
    void window.api.getQueueStatus().then(setQueue)
    void window.api.getSettings().then((s) => {
      setCurrentLang(s.uiLang)
      setLangState(s.uiLang)
    })
    return window.api.onQueueStatus(setQueue)
  }, [])

  const create = async (mode: Mode) => {
    const meeting = await window.api.createMeeting(mode)
    setMeetings((m) => [meeting, ...m])
    setView(meeting.id)
    await recorder.start(meeting)
  }

  const createRef = useRef(create)
  createRef.current = create
  const recordingRef = useRef(recorder.meetingId)
  recordingRef.current = recorder.meetingId
  useEffect(
    () => window.api.onStartMeeting(() => {
      if (!recordingRef.current) void createRef.current('spotkanie')
    }),
    [],
  )

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const result = new Map<string, Meeting[]>()
    for (const m of meetings) {
      if (needle && !`${m.title} ${m.client?.name ?? ''} ${m.myNotes} ${JSON.stringify(m.note ?? '')}`.toLowerCase().includes(needle)) continue
      const label = dayLabel(m.createdAt, t)
      result.set(label, [...(result.get(label) ?? []), m])
    }
    return [...result]
  }, [meetings, query, lang])

  const selected = meetings.find((m) => m.id === view)

  return (
    <I18nContext.Provider value={{ lang, t, setLang }}>
    <div className="app">
      <nav className="sidebar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">P.</span>PrezensoNotes</div>
        <button className="primary" disabled={!!recorder.meetingId} onClick={() => void create('spotkanie')}>{t.newNote}</button>
        <button disabled={!!recorder.meetingId} onClick={() => void create('mikrofon')}>{t.micOnly}</button>
        <input className="search" placeholder={t.search} aria-label={t.search} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="meeting-list">
          {groups.map(([label, items]) => (
            <div key={label}>
              <h3>{label}</h3>
              {items.map((m) => (
                <button key={m.id} className={`meeting ${m.id === view ? 'active' : ''}`} onClick={() => setView(m.id)}>
                  <span>{m.title || t.untitled}</span>
                  <small>
                    {m.client && `${m.client.name} · ${m.conversationNo} · `}
                    {recorder.meetingId === m.id ? <b className="rec">{t.recordingNow}</b>
                      : new Date(m.createdAt).toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' })}
                  </small>
                </button>
              ))}
            </div>
          ))}
        </div>
        <button className={`settings-link ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')}>{t.settings}</button>
        <div className="lang-switch" role="group" aria-label={t.interfaceLanguage}>
          {UI_LANGS.map((code) => (
            <button key={code} className={code === lang ? 'active' : ''} aria-pressed={code === lang} onClick={() => setLang(code)}>
              {code.toUpperCase()}
            </button>
          ))}
        </div>
      </nav>

      {view === 'settings' ? (
        <SettingsView recording={!!recorder.meetingId} />
      ) : selected ? (
        <NoteView
          key={selected.id}
          meeting={selected}
          recorder={recorder}
          queue={queue}
          onReload={setMeetings}
          onChange={(patch) => setMeetings((all) => all.map((m) => (m.id === selected.id ? { ...m, ...patch } : m)))}
          onDelete={() =>
            void window.api.deleteMeeting(selected.id).then((deleted) => {
              if (!deleted) return
              setMeetings((all) => all.filter((m) => m.id !== selected.id))
              setView(null)
            })
          }
        />
      ) : (
        <main className="note welcome">
          <div className="welcome-copy">
            <div className="eyebrow">{t.welcomeEyebrow}</div>
            <h1>{t.welcomeTitle}</h1>
            <p>{t.welcomeStartBefore}<b>{t.newNote}</b>{t.welcomeStartAfter}</p>
            <div className="welcome-actions">
              <button className="primary" disabled={!!recorder.meetingId} onClick={() => void create('spotkanie')}>{t.welcomeNew}</button>
              <button onClick={() => setView('settings')}>{t.openSettings}</button>
            </div>
            {recorder.error && <p className="warnings">{recorder.error}</p>}
          </div>
          <section className="steps" aria-labelledby="steps-title">
            <h2 id="steps-title">{t.beforeYouStart}</h2>
            <ol>
              <li><span className="num">01</span><div><b>{t.step1Title}</b><small>{t.step1Text}</small></div></li>
              <li><span className="num">02</span><div><b>{t.step2Title}</b><small>{t.step2Text}</small></div></li>
              <li><span className="num">03</span><div><b>{t.step3Title}</b><small>{t.step3Text}</small></div></li>
            </ol>
            <button className="link" onClick={() => setView('settings')}>{t.goToSettings}</button>
          </section>
        </main>
      )}
    </div>
    </I18nContext.Provider>
  )
}
