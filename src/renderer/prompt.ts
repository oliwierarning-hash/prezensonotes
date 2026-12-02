import '@fontsource-variable/work-sans'
import '@fontsource/dm-serif-display/latin-400.css'
import '@fontsource/dm-serif-display/latin-ext-400.css'
import './prompt.css'

const byId = (id: string) => document.getElementById(id)!
byId('yes').addEventListener('click', () => window.api.answerPrompt(true))
byId('no').addEventListener('click', () => window.api.answerPrompt(false))
window.api.onPrompt((text) => {
  document.documentElement.lang = text.lang
  byId('title').textContent = text.title
  byId('app').textContent = text.app
  byId('consent').textContent = text.consent
  byId('yes').textContent = text.yes
  byId('no').textContent = text.no
})
