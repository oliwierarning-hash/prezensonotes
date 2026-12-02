import { createContext, useContext } from 'react'
import { dict, type Dict, type UiLang } from '../shared/i18n'

// Code outside React (recorder callbacks, audio) reads the language from here.
let current: UiLang = 'pl'
export const currentLang = (): UiLang => current
export const currentT = (): Dict => dict(current)
export function setCurrentLang(lang: UiLang): void {
  current = lang
  document.documentElement.lang = lang
}

interface I18n {
  lang: UiLang
  t: Dict
  setLang: (lang: UiLang) => void
}

export const I18nContext = createContext<I18n>({ lang: 'pl', t: dict('pl'), setLang: () => {} })
export const useI18n = (): I18n => useContext(I18nContext)
