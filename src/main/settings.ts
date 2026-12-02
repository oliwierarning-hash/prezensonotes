import { safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { PublicSettings, SettingsPatch } from '../shared/types'
import { dict, UI_LANGS } from '../shared/i18n'

interface Stored extends Omit<PublicSettings, 'hasGroqKey' | 'hasGeminiKey'> {
  groqKey: string // encrypted, base64
  geminiKey: string
}

const DEFAULTS: Stored = {
  uiLang: 'pl', spokenLang: 'pl', noteLang: 'pl', vocabulary: '', sttModel: 'whisper-large-v3',
  notesModel: 'gemini-3.8-flash', micDeviceId: '', detectMeetings: true, notesEffort: 'low',
  groqKey: '', geminiKey: '',
}

export class Settings {
  private data: Stored

  constructor(private file: string) {
    let saved: Partial<Stored> = {}
    if (existsSync(file)) {
      try {
        saved = JSON.parse(readFileSync(file, 'utf8'))
      } catch {
        renameSync(file, `${file}.uszkodzony`)
      }
    }
    this.data = { ...DEFAULTS, ...saved }
    if (!UI_LANGS.includes(this.data.uiLang)) this.data.uiLang = 'pl'
  }

  public(): PublicSettings {
    const { groqKey, geminiKey, ...rest } = this.data
    return { ...rest, hasGroqKey: !!groqKey, hasGeminiKey: !!geminiKey }
  }

  /** Keys never leave the main process. */
  key(name: 'groqKey' | 'geminiKey'): string | null {
    if (!this.data[name]) return null
    try {
      return safeStorage.decryptString(Buffer.from(this.data[name], 'base64'))
    } catch {
      return null
    }
  }

  save(patch: SettingsPatch): PublicSettings {
    const { groqKey, geminiKey, ...rest } = patch
    Object.assign(this.data, rest)
    if (!UI_LANGS.includes(this.data.uiLang)) this.data.uiLang = 'pl'
    for (const [name, value] of [['groqKey', groqKey], ['geminiKey', geminiKey]] as const) {
      if (value === undefined) continue
      if (value && !safeStorage.isEncryptionAvailable()) {
        throw new Error(dict(this.data.uiLang).encryptionUnavailable)
      }
      this.data[name] = value ? safeStorage.encryptString(value.trim()).toString('base64') : ''
    }
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2))
    renameSync(`${this.file}.tmp`, this.file)
    return this.public()
  }
}
