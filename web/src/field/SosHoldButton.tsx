import { useEffect, useRef, useState } from 'react'
import { useLang } from '../shared/lang'

export const SOS_HOLD_MS = 3000

export function SosHoldButton({ onConfirm, disabled = false }: { onConfirm: () => void; disabled?: boolean }) {
  const { t } = useLang()
  const [progress, setProgress] = useState<number | null>(null)
  const frame = useRef(0)
  const stop = () => { cancelAnimationFrame(frame.current); frame.current = 0; setProgress(null) }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  function begin() {
    if (disabled || frame.current) return
    const began = performance.now()
    navigator.vibrate?.(60)
    const tick = (now: number) => {
      const p = Math.min(1, (now - began) / SOS_HOLD_MS)
      if (p >= 1) { stop(); navigator.vibrate?.([200, 100, 200]); onConfirm() }
      else { setProgress(p); frame.current = requestAnimationFrame(tick) }
    }
    setProgress(0)
    frame.current = requestAnimationFrame(tick)
  }
  const holding = progress !== null
  const key = (e: React.KeyboardEvent, go: () => void) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) go() } }

  return (
    <button
      type="button" className="sos-hold" disabled={disabled}
      // Without these two, a small finger movement or the long-press menu cancels the hold.
      onContextMenu={(e) => e.preventDefault()}
      style={{ '--hold': `${(progress ?? 0) * 100}%`, touchAction: 'none' } as React.CSSProperties}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); begin() }}
      onPointerUp={stop} onPointerCancel={stop} onBlur={stop}
      onKeyDown={(e) => key(e, begin)} onKeyUp={(e) => key(e, stop)}
    >
      <span>{holding ? t('KEEP HOLDING…', 'थिचिरहनुहोस्…') : 'SOS'}</span>
      <small>{holding ? `${Math.ceil(3 - progress * 3)}` : t('Press and hold for 3 seconds', '३ सेकेन्ड थिचिराख्नुहोस्')}</small>
    </button>
  )
}
