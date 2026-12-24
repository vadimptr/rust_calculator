import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { LANG, t } from './i18n/index.ts'

document.documentElement.lang = LANG
document.title = t('Rust — Калькулятор постройки')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
