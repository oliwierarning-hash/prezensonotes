// Sandboxed preload: may only require 'electron', so keep it free of other imports.
import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '../shared/types'

const subscribe = (channel: string) => (cb: (value: any) => void) => {
  const listener = (_event: unknown, value: unknown) => cb(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: Api = {
  listMeetings: () => ipcRenderer.invoke('meetings:list'),
  createMeeting: (mode) => ipcRenderer.invoke('meetings:create', mode),
  updateMeeting: (id, patch) => ipcRenderer.invoke('meetings:update', id, patch),
  deleteMeeting: (id) => ipcRenderer.invoke('meetings:delete', id),
  listClients: () => ipcRenderer.invoke('clients:list'),
  setMeetingClient: (id, name) => ipcRenderer.invoke('meetings:set-client', id, name),
  setConversationNo: (id, no) => ipcRenderer.invoke('meetings:set-no', id, no),
  updateClient: (id, patch) => ipcRenderer.invoke('clients:update', id, patch),
  sendToPrezenso: (id) => ipcRenderer.invoke('meetings:send', id),
  listSegments: (id) => ipcRenderer.invoke('segments:list', id),
  deleteSegment: (id) => ipcRenderer.invoke('segments:delete', id),
  keepSegment: (id) => ipcRenderer.invoke('segments:keep', id),
  saveChunk: (chunk) => ipcRenderer.invoke('chunks:save', chunk),
  getQueueStatus: () => ipcRenderer.invoke('queue:status'),
  retryQueue: () => ipcRenderer.invoke('queue:retry'),
  generateNote: (id, template) => ipcRenderer.invoke('notes:generate', id, template),
  voiceEditNote: (id, wavs) => ipcRenderer.invoke('notes:voice-edit', id, wavs),
  exportMarkdown: (name, markdown) => ipcRenderer.invoke('notes:export', name, markdown),
  testConnections: () => ipcRenderer.invoke('connections:test'),
  onStartMeeting: subscribe('start-meeting'),
  onCallEnded: subscribe('call-ended'),
  onPrompt: subscribe('prompt-app'),
  answerPrompt: (accept) => ipcRenderer.send('prompt:answer', accept),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  setRecordingState: (state) => ipcRenderer.send('recording:state', state),
  stopped: () => ipcRenderer.send('recording:stopped'),
  onSegmentsChanged: subscribe('segments-changed'),
  onQueueStatus: subscribe('queue-status'),
  onForceStop: subscribe('force-stop'),
  onIndicatorState: subscribe('indicator-state'),
  focusMain: () => ipcRenderer.send('window:focus-main'),
}

contextBridge.exposeInMainWorld('api', api)
