import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './shared/install'

// Each app loads only its own code, so a rescuer on a slow connection never downloads Command.
const command = location.pathname.toLowerCase().startsWith('/command')
const App = command ? lazy(() => import('./command/CommandApp')) : lazy(() => import('./field/FieldApp'))
// Both apps can be installed side by side, each with its own name and icon.
if (command) {
  document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href = '/command.webmanifest'
  document.querySelectorAll<HTMLLinkElement>('link[rel=icon],link[rel=apple-touch-icon]').forEach((l) => { l.href = '/command-192.png' })
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = '#062a5e'
}
document.title = command ? 'Rescue Command' : 'Nepal Scouts Rescue'
if (!command && 'serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/rescue-sw.js')

createRoot(document.getElementById('root')!).render(<StrictMode><Suspense fallback={null}><App /></Suspense></StrictMode>)
