import { useEffect, useRef, useState } from 'react'
import type { PublicSettings, SettingsPatch } from '../shared/types'
import { startCapture, type Capture } from './audio'
import { Bars } from './Bars'
import { useI18n } from './i18n'
import { UI_LANGS } from '../shared/i18n'
import { KEY_NAMES, NOTES_PROVIDERS, STT_PROVIDERS, type KeyName, type NotesProvider, type SttProvider } from '../shared/providers'

const NO_KEYS: Record<KeyName, string> = { groqKey: '', geminiKey: '', deepinfraKey: '', qwenKey: '' }
const KEY_SOURCE: Record<KeyName, string> = {
  groqKey: 'console.groq.com', geminiKey: 'aistudio.google.com', deepinfraKey: 'deepinfra.com',
  qwenKey: 'modelstudio.console.alibabacloud.com',
}

function AudioTest({ micDeviceId, disabled }: { micDeviceId: string; disabled: boolean }) {
  const [running, setRunning] = useState(false)
  const [levels, setLevels] = useState({ ja: 0, oni: 0 })
  const [heard, setHeard] = useState({ ja: false, oni: false })
  const [error, setError] = useState<string | null>(null)
  const { t } = useI18n()
  const capture = useRef<Capture | null>(null)
  const wanted = useRef(false)

  const stop = () => {
    wanted.current = false
    capture.current?.stop()
    capture.current = null
    setRunning(false)
    setLevels({ ja: 0, oni: 0 })
  }
  useEffect(() => stop, [micDeviceId])

  const start = async () => {
    setError(null)
    setHeard({ ja: false, oni: false })
    wanted.current = true
    setRunning(true)
    try {
      const next = await startCapture('spotkanie', micDeviceId, 0, {
        onLevel: (source, level) => {
          setLevels((l) => ({ ...l, [source]: level }))
          if (level >= 0.008) setHeard((h) => (h[source] ? h : { ...h, [source]: true }))
        },
        onInterrupted: () => {
          stop()
          setError(t.testDeviceChanged)
        },
      })
      if (wanted.current) capture.current = next
      else next.stop()
    } catch (e) {
      stop()
      setError((e as Error).message)
    }
  }

  const playTone = () => {
    const context = new AudioContext()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    gain.gain.value = 0.15
    oscillator.frequency.value = 440
    oscillator.connect(gain).connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 1.5)
    oscillator.onended = () => void context.close()
  }

  return (
    <fieldset>
      <legend>{t.headphoneTest}</legend>
      <p>{t.headphoneTestIntro}</p>
      <div className="row">
        {running ? <button type="button" onClick={stop}>{t.endTest}</button>
          : <button type="button" onClick={() => void start()} disabled={disabled}>{t.startTest}</button>}
        <button type="button" onClick={playTone} disabled={!running}>{t.playTone}</button>
      </div>
      <p className="meter">{t.me} <Bars level={levels.ja} /> {heard.ja ? t.heard : t.nothingYet}</p>
      <p className="meter">{t.them} <Bars level={levels.oni} /> {heard.oni ? t.heard : t.nothingYet}</p>
      <p className="hint">{t.toneHint}</p>
      {error && <p className="warnings">{error}</p>}
    </fieldset>
  )
}

function ConnectionTest() {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<Awaited<ReturnType<typeof window.api.testConnections>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { t } = useI18n()

  const run = async () => {
    setRunning(true)
    setResult(null)
    setError(null)
    try {
      setResult(await window.api.testConnections())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setRunning(false)
    }
  }

  return (
    <>
      <div className="row">
        <button type="button" onClick={() => void run()} disabled={running}>
          {running ? t.checking : t.checkConnections}
        </button>
        <span className="hint">{t.checkHint}</span>
      </div>
      {result && (['stt', 'notes'] as const).map((name) => (
        <p key={name} className={result[name].ok ? 'success' : 'warnings'} role="status">
          <b>{result[name].name}:</b> {result[name].ok ? '✓ ' : '✗ '}{result[name].message}
        </p>
      ))}
      {error && <p className="warnings">{error}</p>}
    </>
  )
}

export function SettingsView({ recording }: { recording: boolean }) {
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [keys, setKeys] = useState(NO_KEYS)
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const { lang, t, setLang } = useI18n()

  useEffect(() => {
    void window.api.getSettings().then(setSettings)
    const load = () =>
      navigator.mediaDevices.enumerateDevices().then((d) => setMics(d.filter((x) => x.kind === 'audioinput')))
    void load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])

  if (!settings) return null
  const set = (patch: Partial<PublicSettings>) => setSettings({ ...settings, ...patch })

  const save = async (patch?: SettingsPatch) => {
    // The interface language is saved on its own as soon as it changes.
    const { savedKeys, uiLang, ...values } = settings
    const full: SettingsPatch = patch ?? {
      ...values,
      ...Object.fromEntries(KEY_NAMES.filter((name) => keys[name]).map((name) => [name, keys[name]])),
    }
    try {
      const saved = await window.api.saveSettings(full)
      setSettings(patch ? { ...settings, savedKeys: saved.savedKeys } : saved)
      if (!patch) setKeys(NO_KEYS)
      setMessage(t.saved)
    } catch (e) {
      setMessage((e as Error).message)
    }
  }

  const keyField = (name: KeyName) => (
    <label key={name}>
      {t.keyFor[name]}
      <div className="row">
        <input
          type="password"
          autoComplete="off"
          value={keys[name]}
          placeholder={settings.savedKeys[name] ? t.keySaved : t.keyFrom(KEY_SOURCE[name])}
          onChange={(e) => setKeys({ ...keys, [name]: e.target.value })}
        />
        {settings.savedKeys[name] && <button type="button" onClick={() => void save({ [name]: '' })}>{t.removeKey}</button>}
      </div>
    </label>
  )

  return (
    <main className="note">
      <form
        className="note-scroll settings"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h1>{t.settings}</h1>

        <fieldset>
          <legend>{t.interfaceLanguage}</legend>
          <label>
            {lang === 'pl' ? 'Język interfejsu · Interface language' : 'Interface language · Język interfejsu'}
            <select value={lang} onChange={(e) => setLang(e.target.value as (typeof UI_LANGS)[number])}>
              <option value="pl">Polski</option>
              <option value="en">English</option>
            </select>
          </label>
        </fieldset>

        <fieldset>
          <legend>{t.apiKeys}</legend>
          <label>
            {t.sttProvider}
            <select
              value={settings.sttProvider}
              onChange={(e) => {
                const sttProvider = e.target.value as SttProvider
                set({ sttProvider, sttModel: STT_PROVIDERS[sttProvider].models[0] })
              }}
            >
              {Object.entries(STT_PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}
            </select>
          </label>
          <label>
            {t.notesProvider}
            <select
              value={settings.notesProvider}
              onChange={(e) => {
                const notesProvider = e.target.value as NotesProvider
                set({ notesProvider, notesModel: NOTES_PROVIDERS[notesProvider].models[0] })
              }}
            >
              {Object.entries(NOTES_PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}
            </select>
          </label>
          {KEY_NAMES.map(keyField)}
          <label>
            {t.qwenUrl}
            <input
              value={settings.qwenUrl} placeholder="https://….aliyuncs.com/compatible-mode/v1"
              onChange={(e) => set({ qwenUrl: e.target.value })}
            />
          </label>
          <p className="hint">{t.keysHint}</p>
          <ConnectionTest />
        </fieldset>

        <fieldset>
          <legend>{t.prezenso}</legend>
          <label>
            {t.prezensoRepo}
            <input value={settings.prezensoRepo} placeholder="owner/name" onChange={(e) => set({ prezensoRepo: e.target.value })} />
          </label>
          <p className="hint">{t.prezensoHint}</p>
        </fieldset>

        <fieldset>
          <legend>{t.languages}</legend>
          <label>
            {t.defaultSpokenLang}
            <select value={settings.spokenLang} onChange={(e) => set({ spokenLang: e.target.value as PublicSettings['spokenLang'] })}>
              <option value="auto">{t.detectAuto}</option>
              <option value="pl">{t.langPl}</option>
              <option value="de">{t.langDe}</option>
              <option value="en">{t.langEn}</option>
            </select>
          </label>
          <p className="hint">{t.spokenLangHint}</p>
          <label>
            {t.noteLanguage}
            <select value={settings.noteLang} onChange={(e) => set({ noteLang: e.target.value as PublicSettings['noteLang'] })}>
              <option value="pl">{t.langPl}</option>
              <option value="de">{t.langDe}</option>
              <option value="en">{t.langEn}</option>
            </select>
          </label>
          <label>
            {t.vocabulary}
            <textarea rows={3} value={settings.vocabulary} onChange={(e) => set({ vocabulary: e.target.value })} />
          </label>
        </fieldset>

        <fieldset>
          <legend>{t.soundAndModels}</legend>
          <label className="check">
            <input type="checkbox" checked={settings.detectMeetings} onChange={(e) => set({ detectMeetings: e.target.checked })} />
            {t.detectMeetings}
          </label>
          <label>
            {t.microphone}
            <select value={settings.micDeviceId} onChange={(e) => set({ micDeviceId: e.target.value })}>
              <option value="">{t.windowsDefault}</option>
              {mics.filter((m) => m.deviceId && m.deviceId !== 'default').map((m, i) => (
                <option key={m.deviceId} value={m.deviceId}>{m.label || t.micN(i + 1)}</option>
              ))}
            </select>
          </label>
          <label>
            {t.sttModel}
            <input list="stt-models" value={settings.sttModel} onChange={(e) => set({ sttModel: e.target.value })} />
            <datalist id="stt-models">
              {STT_PROVIDERS[settings.sttProvider].models.map((m) => <option key={m} value={m} />)}
            </datalist>
          </label>
          <label>
            {t.notesModel}
            <input list="notes-models" value={settings.notesModel} onChange={(e) => set({ notesModel: e.target.value })} />
            <datalist id="notes-models">
              {NOTES_PROVIDERS[settings.notesProvider].models.map((m) => <option key={m} value={m} />)}
            </datalist>
          </label>
          <label>
            {t.notesEffort}
            <select value={settings.notesEffort} onChange={(e) => set({ notesEffort: e.target.value as PublicSettings['notesEffort'] })}>
              <option value="low">{t.effortLow}</option>
              <option value="medium">{t.effortMedium}</option>
              <option value="high">{t.effortHigh}</option>
            </select>
          </label>
        </fieldset>

        <div className="row">
          <button className="primary" type="submit">{t.saveSettings}</button>
          {message && <span>{message}</span>}
        </div>

        <AudioTest micDeviceId={settings.micDeviceId} disabled={recording} />
      </form>
    </main>
  )
}
