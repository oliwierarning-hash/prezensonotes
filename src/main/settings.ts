import { safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { PublicSettings, SettingsPatch } from '../shared/types'
import { dict, UI_LANGS } from '../shared/i18n'
import { KEY_NAMES, NOTES_PROVIDERS, STT_PROVIDERS, type KeyName } from '../shared/providers'

/** Keys are encrypted, base64. */
type Stored = Omit<PublicSettings, 'savedKeys'> & Record<KeyName, string>

const DEFAULTS: Stored = {
  uiLang: 'pl', spokenLang: 'pl', noteLang: 'pl', vocabulary: '',
  sttProvider: 'groq', sttModel: 'whisper-large-v3', notesProvider: 'gemini', notesModel: 'gemini-3.8-flash', qwenUrl: '', prezensoRepo: '',
  micDeviceId: '', detectMeetings: true, notesEffort: 'low',
  groqKey: '', geminiKey: '', deepinfraKey: '', qwenKey: '',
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
    this.repair()
  }

  private repair(): void {
    if (!UI_LANGS.includes(this.data.uiLang)) this.data.uiLang = 'pl'
    if (!Object.hasOwn(STT_PROVIDERS, this.data.sttProvider)) this.data.sttProvider = 'groq'
    if (!Object.hasOwn(NOTES_PROVIDERS, this.data.notesProvider)) this.data.notesProvider = 'gemini'
  }

  public(): PublicSettings {
    const { groqKey, geminiKey, deepinfraKey, qwenKey, ...rest } = this.data
    return {
      ...rest,
      savedKeys: { groqKey: !!groqKey, geminiKey: !!geminiKey, deepinfraKey: !!deepinfraKey, qwenKey: !!qwenKey },
    }
  }

  /** Keys never leave the main process. */
  key(name: KeyName): string | null {
    if (!this.data[name]) return null
    try {
      return safeStorage.decryptString(Buffer.from(this.data[name], 'base64'))
    } catch {
      return null
    }
  }

  save(patch: SettingsPatch): PublicSettings {
    const { groqKey, geminiKey, deepinfraKey, qwenKey, ...rest } = patch
    const keys = { groqKey, geminiKey, deepinfraKey, qwenKey }
    Object.assign(this.data, rest)
    this.data.prezensoRepo = this.data.prezensoRepo.trim()
    this.repair()
    for (const name of KEY_NAMES) {
      const value = keys[name]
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
