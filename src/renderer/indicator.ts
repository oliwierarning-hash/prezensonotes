import './indicator.css'
import { dict } from '../shared/i18n'

const open = document.getElementById('open') as HTMLButtonElement
const warn = document.getElementById('warn')!
const handle = document.querySelector<HTMLElement>('.handle')!
const bars = [...document.querySelectorAll<HTMLElement>('#bars i')]

open.addEventListener('click', () => window.api.focusMain())

window.api.onIndicatorState((state) => {
  const strength = Math.min(1, Math.sqrt(Math.max(state.levelMe, state.levelThem)) * 2.5)
  bars.forEach((bar, i) => (bar.style.height = `${4 + 20 * strength * [0.6, 1, 0.75, 0.9][i]}px`))
  const t = dict(state.uiLang)
  document.documentElement.lang = state.uiLang ?? 'pl'
  handle.title = t.drag
  warn.hidden = !state.warning
  open.title = state.warning ?? t.backToNote
  document.getElementById('pill')!.classList.toggle('warning', !!state.warning)
})
