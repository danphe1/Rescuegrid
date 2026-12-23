import { useState } from 'react'
import { Download } from 'lucide-react'
import { useInstall } from '../shared/install'
import { useLang } from '../shared/lang'

const LATER = 'rr_install_later_v1'

/** Offers the installed app. On Home it can be put away. It stays in the profile. */
export function InstallCard({ canHide = false }: { canHide?: boolean }) {
  const { t } = useLang(), { way, install } = useInstall(), [hidden, hide] = useState(() => canHide && localStorage.getItem(LATER) === '1')
  if (way === 'installed' || hidden) return null
  return (
    <section className="live-card install-card">
      <h2><Download size={18} /> {t('Install this app on your phone', 'यो एप फोनमा राख्नुहोस्')}</h2>
      <p>{t('It opens from its own icon and also without a connection.', 'यो आफ्नै आइकनबाट र नेटवर्क नहुँदा पनि खुल्छ।')}</p>
      {way === 'button' && <button type="button" className="primary wide" onClick={() => void install()}>{t('Install app', 'एप राख्नुहोस्')}</button>}
      {way === 'ios' && <ol>
        <li>{t('Tap the Share button of the browser.', 'ब्राउजरको Share बटन थिच्नुहोस्।')}</li>
        <li>{t('Tap "Add to Home Screen".', '"Add to Home Screen" थिच्नुहोस्।')}</li>
        <li>{t('Open the new icon and sign in there. Alerts work only in the installed app.', 'नयाँ आइकन खोली त्यहीँ लगइन गर्नुहोस्। सूचना राखिएको एपमा मात्र आउँछ।')}</li>
      </ol>}
      {way === 'menu' && <p>{t('Open this page in Chrome. In its menu, tap "Install app" or "Add to Home screen".', 'यो पेज Chrome मा खोल्नुहोस्। मेनुमा "Install app" वा "Add to Home screen" थिच्नुहोस्।')}</p>}
      {canHide && <button type="button" className="linkbtn" onClick={() => { localStorage.setItem(LATER, '1'); hide(true) }}>{t('Not now', 'अहिले होइन')}</button>}
    </section>
  )
}
