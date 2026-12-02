import { createRoot } from 'react-dom/client'
import { App } from './App'
import '@fontsource-variable/work-sans'
import '@fontsource/dm-serif-display/latin-400.css'
import '@fontsource/dm-serif-display/latin-ext-400.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(<App />)
