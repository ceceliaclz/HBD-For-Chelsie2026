import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/zcool-kuaile/400.css'
import './styles/global.css'
import './styles/theme-b.css'
import App from './App.tsx'
import { startAutoUpdate } from './lib/autoUpdate'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

startAutoUpdate()
