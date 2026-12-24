import {
  app, BrowserWindow, clipboard, desktopCapturer, dialog, ipcMain, Menu, powerMonitor, screen, session, Tray,
} from 'electron'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { RecordingState, Source, TemplateId } from '../shared/types'
import { Db } from './db'
import { Settings } from './settings'
import { setUserData } from './userData'
import { TranscriptionQueue } from './queue'
import { askModel, generateNote, TRANSCRIBERS } from './providers'
import { voiceEdit } from './voiceEdit'
import { NOTES_PROVIDERS, STT_PROVIDERS } from '../shared/providers'
import { planSend, sendToGitHub } from './prezensoSync'
import { trayIcon } from './icon'
import { testNotes, testStt } from './connectionTest'
import { watchMeetings } from './meetingWatch'
import { appLabel, dict, type UiLang } from '../shared/i18n'

const root = join(__dirname, '..', '..', '..')
const preload = join(__dirname, 'preload.js')
const page = (name: string) => join(root, 'dist', 'renderer', name)

setUserData()

let main: BrowserWindow | null = null
let indicator: BrowserWindow | null = null
let tray: Tray | null = null
let prompt: BrowserWindow | null = null
let promptTimer: NodeJS.Timeout | null = null
let state: RecordingState = { recording: false, levelMe: 0, levelThem: 0, warning: null }
let quitting = false
/** Interface language, kept in step with the settings. */
let lang: UiLang = 'pl'
const t = () => dict(lang)

const webPreferences = { preload, contextIsolation: true, sandbox: true, nodeIntegration: false }

function showMain(): void {
  if (!main) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}

function createMainWindow(): void {
  main = new BrowserWindow({
    width: 1120, height: 760, minWidth: 820, minHeight: 560, title: 'PrezensoNotes',
    backgroundColor: '#f2f5f1', autoHideMenuBar: true, icon: trayIcon(false),
    // Recording runs in this window, so it must not slow down in the background.
    webPreferences: { ...webPreferences, backgroundThrottling: false },
  })
  void main.loadFile(page('index.html'))
  main.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      main?.hide()
    }
  })
  for (const name of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore'] as const) {
    main.on(name as any, () => updateIndicator())
  }
}

function createIndicator(): void {
  const { workArea } = screen.getPrimaryDisplay()
  indicator = new BrowserWindow({
    width: 64, height: 120, x: workArea.x + workArea.width - 76, y: workArea.y + Math.round(workArea.height / 2) - 60,
    frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true,
    show: false, focusable: false, hasShadow: false, webPreferences,
  })
  indicator.setAlwaysOnTop(true, 'screen-saver')
  void indicator.loadFile(page('indicator.html'))
}

function closePrompt(): void {
  if (promptTimer) clearTimeout(promptTimer)
  promptTimer = null
  if (prompt && !prompt.isDestroyed()) prompt.destroy()
  prompt = null
}

/** "Looks like a meeting" card in the bottom right corner. It never takes the focus. */
function showPrompt(appName: string): void {
  closePrompt()
  const { workArea } = screen.getPrimaryDisplay()
  const window = new BrowserWindow({
    width: 340, height: 140, x: workArea.x + workArea.width - 356, y: workArea.y + workArea.height - 156,
    frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, webPreferences,
  })
  prompt = window
  window.setAlwaysOnTop(true, 'screen-saver')
  void window.loadFile(page('prompt.html')).then(() => {
    if (window.isDestroyed()) return
    const text = t()
    window.webContents.send('prompt-app', {
      lang, title: text.promptTitle, app: text.promptApp(appLabel(appName, lang)), consent: text.promptConsent,
      yes: text.record, no: text.notNow,
    })
    window.showInactive()
  })
  promptTimer = setTimeout(closePrompt, 30_000)
}

function updateIndicator(): void {
  if (!indicator || indicator.isDestroyed() || !main || main.isDestroyed()) return
  const wanted = state.recording && (!main.isFocused() || !main.isVisible() || main.isMinimized())
  if (wanted && !indicator.isVisible()) indicator.showInactive()
  if (!wanted && indicator.isVisible()) indicator.hide()
}

function updateTray(): void {
  tray?.setImage(trayIcon(state.recording))
  const text = t()
  tray?.setToolTip(state.recording ? text.trayRecording : 'PrezensoNotes')
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: text.trayOpen, click: showMain },
    { label: text.trayStop, enabled: state.recording, click: () => main?.webContents.send('force-stop') },
    { type: 'separator' },
    { label: text.trayQuit, click: () => app.quit() },
  ]))
}

function start(): void {
  const data = app.getPath('userData')
  const audioDir = join(data, 'pending-audio')
  mkdirSync(audioDir, { recursive: true })
  const db = new Db(join(data, 'mojagranola.db'))
  const settings = new Settings(join(data, 'settings.json'))
  lang = settings.public().uiLang

  const send = (channel: string, value: unknown) => {
    if (main && !main.isDestroyed()) main.webContents.send(channel, value)
  }
  const queue = new TranscriptionQueue({
    db,
    transcribe: (request, provider) => TRANSCRIBERS[provider](request),
    config: (meetingId) => {
      const s = settings.public()
      const language = db.getMeeting(meetingId)?.spokenLang ?? s.spokenLang
      return {
        provider: s.sttProvider, apiKey: settings.key(STT_PROVIDERS[s.sttProvider].key), model: s.sttModel,
        language, vocabulary: s.vocabulary,
      }
    },
    onSegments: (id) => send('segments-changed', id),
    onStatus: (status) => send('queue-status', status),
    uiLang: () => lang,
  })

  // Only our own pages may use the microphone and capture audio.
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(contents === main?.webContents && (permission === 'media' || permission === 'display-capture'))
  })
  // 'loopback' captures what Windows plays on the output device, headphones included.
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!main || request.frame !== main.webContents.mainFrame) return callback({})
    desktopCapturer.getSources({ types: ['screen'] })
      .then((sources) => callback(sources[0] ? { video: sources[0], audio: 'loopback' } : {}))
      .catch(() => callback({}))
  })

  const handle = (channel: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (event.sender !== main?.webContents) throw new Error('Forbidden call.')
      return fn(...args)
    })

  handle('meetings:list', () => db.listMeetings())
  handle('meetings:create', (mode) =>
    db.createMeeting(
      mode === 'mikrofon' ? 'mikrofon' : 'spotkanie', settings.public().spokenLang,
      mode === 'mikrofon' ? t().voiceNoteTitle : t().newMeetingTitle,
    ))
  handle('meetings:update', (id: string, patch) => db.updateMeeting(id, patch))
  handle('meetings:delete', async (id: string) => {
    const meeting = db.getMeeting(id)
    if (!meeting) return false
    const answer = await dialog.showMessageBox(main!, {
      type: 'warning', buttons: [t().cancel, t().delete], defaultId: 0, cancelId: 0,
      message: t().confirmDeleteMeeting(meeting.title), detail: meeting.sent ? `${t().deleteMeetingDetail} ${t().deleteSentDetail}` : t().deleteMeetingDetail,
    })
    if (answer.response !== 1) return false
    for (const chunk of db.chunksOf(id)) rmSync(chunk.path, { force: true })
    db.deleteMeeting(id)
    queue.kick()
    return true
  })
  handle('clients:list', () => db.listClients())
  handle('clients:update', (id: string, patch) => {
    db.updateClient(id, patch)
    return db.listMeetings()
  })
  handle('meetings:set-client', (id: string, name: string) => {
    db.setMeetingClient(id, String(name).slice(0, 120))
    return db.listMeetings()
  })
  handle('meetings:set-no', (id: string, no: number) => {
    if (!db.setConversationNo(id, no)) throw new Error(t().badConversationNo)
    return db.listMeetings()
  })
  handle('meetings:send', async (id: string) => {
    const meeting = db.getMeeting(id)
    if (!meeting) throw new Error(t().noSuchMeeting)
    if (!meeting.note || !meeting.client) throw new Error(t().sendNeedsClient)
    const repo = settings.public().prezensoRepo
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(t().sendNoRepo)
    const plan = planSend(db, meeting)
    // No names in the commit message: history is hard to clean when someone asks to be forgotten.
    await sendToGitHub(repo, plan, `Rozmowa ${id.slice(0, 8)}`, t())
    const at = new Date().toISOString()
    for (const { id: sentId, path, payload } of plan.sent) db.markSent(sentId, { path, at, payload })
    return db.listMeetings()
  })
  handle('segments:list', (id: string) => db.listSegments(id))
  handle('segments:delete', (id: number) => db.deleteSegment(id))
  handle('segments:keep', (id: number) => db.keepSegment(id))
  handle('chunks:save', (c: { meetingId: string; source: Source; startMs: number; endMs: number; wav: ArrayBuffer }) => {
    if (!db.getMeeting(c.meetingId)) throw new Error(t().noSuchMeeting)
    const path = join(audioDir, `${randomUUID()}.wav`)
    writeFileSync(path, Buffer.from(c.wav))
    db.addChunk({
      meetingId: c.meetingId, source: c.source === 'ja' ? 'ja' : 'oni', startMs: c.startMs, endMs: c.endMs, path,
    })
    queue.kick()
  })
  handle('queue:status', () => queue.status())
  handle('queue:retry', () => queue.retry())
  const notesFiles = () => ({
    systemPrompt: readFileSync(join(root, 'prompts', 'notatki-system.md'), 'utf8'),
    schema: JSON.parse(readFileSync(join(root, 'prompts', 'notatki-schema.json'), 'utf8')),
  })
  handle('connections:test', async () => {
    const s = settings.public()
    const files = notesFiles()
    const [stt, notes] = await Promise.all([
      testStt(s.sttProvider, settings.key(STT_PROVIDERS[s.sttProvider].key), s.sttModel, lang),
      testNotes(
        s.notesProvider, settings.key(NOTES_PROVIDERS[s.notesProvider].key), s.notesModel, s.qwenUrl,
        files.systemPrompt, files.schema, s.notesEffort, lang,
      ),
    ])
    return { stt, notes }
  })
  handle('notes:export', async (name: string, markdown: string) => {
    const safeName = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 80) || t().defaultFileName
    const answer = await dialog.showSaveDialog(main!, {
      defaultPath: join(app.getPath('documents'), `${safeName}.md`),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    })
    if (answer.canceled || !answer.filePath) return false
    writeFileSync(answer.filePath, String(markdown), 'utf8')
    return true
  })
  handle('notes:generate', async (id: string, template: TemplateId) => {
    const meeting = db.getMeeting(id)
    if (!meeting) throw new Error(t().noSuchMeeting)
    const s = settings.public()
    const service = NOTES_PROVIDERS[s.notesProvider]
    const apiKey = settings.key(service.key)
    if (!apiKey) throw new Error(t().noNotesKey(service.name))
    const segments = db.listSegments(id)
    if (!segments.length && !meeting.myNotes.trim()) {
      throw new Error(t().nothingToSummarize)
    }
    const note = await generateNote(s.notesProvider, {
      apiKey, model: s.notesModel, noteLang: s.noteLang, vocabulary: s.vocabulary, meeting, segments, template,
      effort: s.notesEffort, uiLang: lang,
      ...notesFiles(),
    }, s.qwenUrl)
    db.updateMeeting(id, { note })
    return note
  })
  handle('notes:voice-edit', (id: string, wavs: ArrayBuffer[]) => {
    const s = settings.public()
    const stt = STT_PROVIDERS[s.sttProvider]
    const notes = NOTES_PROVIDERS[s.notesProvider]
    const sttKey = settings.key(stt.key)
    const notesKey = settings.key(notes.key)
    if (!sttKey) throw new Error(t().noNotesKey(stt.name))
    if (!notesKey) throw new Error(t().noNotesKey(notes.name))
    return voiceEdit(wavs.map((wav) => new Uint8Array(wav)), {
      getMeeting: () => db.getMeeting(id),
      // The meeting may have been in another language, but people correct notes in their own.
      transcribe: (wav) => TRANSCRIBERS[s.sttProvider]({
        wav, apiKey: sttKey, model: s.sttModel, language: lang, vocabulary: s.vocabulary,
      }),
      ask: (input) => askModel(s.notesProvider, {
        apiKey: notesKey, model: s.notesModel, effort: s.notesEffort, uiLang: lang, input,
        systemPrompt: readFileSync(join(root, 'prompts', 'poprawki-system.md'), 'utf8'),
        schema: JSON.parse(readFileSync(join(root, 'prompts', 'poprawki-schema.json'), 'utf8')),
      }, s.qwenUrl),
      save: (note) => db.updateMeeting(id, { note }),
      vocabulary: s.vocabulary, sttName: stt.name, lang, t: t(),
    })
  })
  handle('settings:get', () => settings.public())
  handle('settings:save', (patch) => {
    const result = settings.save(patch)
    if (result.uiLang !== lang) {
      lang = result.uiLang
      updateTray()
    }
    queue.retry()
    return result
  })
  handle('clipboard:write', (text: string) => clipboard.writeText(String(text)))

  ipcMain.on('recording:state', (event, next: RecordingState) => {
    if (event.sender !== main?.webContents) return
    const changed = next.recording !== state.recording
    state = next
    if (next.recording) closePrompt()
    if (changed) updateTray()
    updateIndicator()
    indicator?.webContents.send('indicator-state', state)
  })
  ipcMain.on('recording:stopped', () => {
    if (quitting) app.quit()
  })
  ipcMain.on('window:focus-main', showMain)
  ipcMain.on('prompt:answer', (event, accept: boolean) => {
    if (event.sender !== prompt?.webContents) return
    closePrompt()
    if (accept === true) {
      showMain()
      main?.webContents.send('start-meeting')
    }
  })

  createMainWindow()
  createIndicator()
  tray = new Tray(trayIcon(false))
  tray.on('click', showMain)
  updateTray()

  const stopWatching = watchMeetings(
    () => settings.public().detectMeetings,
    () => state.recording,
    (event) => {
      if (event.type === 'started') showPrompt(event.app)
      else send('call-ended', event.app)
    },
  )

  powerMonitor.on('suspend', () => main?.webContents.send('force-stop'))
  app.on('will-quit', () => {
    stopWatching()
    closePrompt()
    queue.stop()
    db.close()
  })
  queue.kick()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showMain)
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  })
  app.on('before-quit', (event) => {
    // Give the recorder a moment to save its last fragment.
    if (!quitting && state.recording) {
      event.preventDefault()
      quitting = true
      main?.webContents.send('force-stop')
      setTimeout(() => app.quit(), 3000)
      return
    }
    quitting = true
  })
  void app.whenReady().then(start)
}
