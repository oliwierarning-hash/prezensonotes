// Services the app can use. Adding one here also needs a request function in src/main/providers.ts.
export type SttProvider = 'groq' | 'deepinfra'
export type NotesProvider = 'gemini' | 'deepinfra' | 'qwen'
export type KeyName = 'groqKey' | 'geminiKey' | 'deepinfraKey' | 'qwenKey'

export interface ProviderInfo {
  name: string
  key: KeyName
  /** The first model is the default one. */
  models: string[]
}

export const STT_PROVIDERS: Record<SttProvider, ProviderInfo> = {
  groq: { name: 'Groq', key: 'groqKey', models: ['whisper-large-v3', 'whisper-large-v3-turbo'] },
  deepinfra: {
    name: 'DeepInfra', key: 'deepinfraKey', models: ['openai/whisper-large-v3', 'openai/whisper-large-v3-turbo'],
  },
}

export const NOTES_PROVIDERS: Record<NotesProvider, ProviderInfo> = {
  gemini: { name: 'Gemini', key: 'geminiKey', models: ['gemini-3.8-flash'] },
  deepinfra: {
    name: 'DeepInfra', key: 'deepinfraKey', models: ['deepseek-ai/DeepSeek-V4.1-Flash', 'Qwen/Qwen3.8-Flash'],
  },
  qwen: { name: 'Qwen (Alibaba)', key: 'qwenKey', models: ['qwen3.7-flash', 'qwen3.8-flash'] },
}

export const KEY_NAMES: KeyName[] = ['groqKey', 'geminiKey', 'deepinfraKey', 'qwenKey']

/** Alibaba gives every workspace its own address. The key is only ever sent to an Alibaba host. */
export function qwenBaseUrl(value: string): string | null {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.aliyuncs.com') || url.username || url.port) return null
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}
