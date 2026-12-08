import '@fontsource/ibm-plex-sans-thai/400.css'
import '@fontsource/ibm-plex-sans-thai/500.css'
import '@fontsource/ibm-plex-sans-thai/600.css'
import '@fontsource/ibm-plex-sans-thai/700.css'
import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { clearDraftIfRestored } from './features/stock-count/stockCountDraft'

// Before the first render, so the Stock Count page can't read a draft from the replaced data.
// Keep it synchronous at top level: main clears the restored flag on did-finish-load, so a lazy import or an await first would reopen the gap.
clearDraftIfRestored()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
