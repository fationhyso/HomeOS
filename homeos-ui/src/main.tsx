import { createRoot } from 'react-dom/client'
import { App } from './App'
import { setLanguage } from './i18n'
import './styles.css'

void setLanguage().catch(() => {}).then(() => createRoot(document.getElementById('root')!).render(<App />))
