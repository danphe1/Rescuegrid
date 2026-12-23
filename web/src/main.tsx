import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'

// Each app loads only its own code, so a rescuer on a slow connection never downloads Command.
const command = location.pathname.toLowerCase().startsWith('/command')
const App = command ? lazy(() => import('./command/CommandApp')) : lazy(() => import('./field/FieldApp'))
document.title = command ? 'Rescue Command' : 'Nepal Scouts Rescue'
if (!command && 'serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/rescue-sw.js')

createRoot(document.getElementById('root')!).render(<StrictMode><Suspense fallback={null}><App /></Suspense></StrictMode>)
