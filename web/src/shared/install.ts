import { useEffect, useState } from 'react'

interface InstallEvent extends Event { prompt(): Promise<unknown>; userChoice: Promise<{ outcome: string }> }
let offer: InstallEvent | null = null
const listeners = new Set<() => void>(), tell = () => listeners.forEach((f) => f())
// The browser offers this once, soon after the page opens, so listen before React starts.
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as InstallEvent; tell() })
addEventListener('appinstalled', () => { offer = null; tell() })

export const opened = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export type Way = 'installed' | 'button' | 'ios' | 'menu'
const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const way = (): Way => (opened() ? 'installed' : offer ? 'button' : ios ? 'ios' : 'menu')

/** How this browser can install the app. */
export function useInstall() {
  const [now, set] = useState<Way>(way)
  useEffect(() => { const f = () => set(way()); listeners.add(f); f(); return () => { listeners.delete(f) } }, [])
  return { way: now, install: async () => { const e = offer; if (!e) return; await e.prompt(); await e.userChoice; offer = null; tell() } }
}
