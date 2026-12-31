import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import './design-refresh.css'
import './PulsePolish.css'
import './serviceImports.css'
import './SettingsPolish.css'
import './ShareTrack.css'
import './Atelier.css'
import './ControlsPolish.css'
import './MobilePolish.css'
import './MobilePulse.css'
import './desktop'
import { initAndroidBridge } from './androidNative'

if (/Android/i.test(navigator.userAgent)) document.documentElement.dataset.platform = 'android'
if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && /Windows/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent)) document.documentElement.dataset.tauriWindows = 'true'
initAndroidBridge()

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>)
