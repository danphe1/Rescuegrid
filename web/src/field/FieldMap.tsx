import { CircleMarker, MapContainer, Polyline, Popup, TileLayer } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { useLang } from '../shared/lang'
import type { RescuerStatus } from '../shared/types'
import { ago } from './state'
import { Page } from './ui'
import type { Field } from './useField'

export default function FieldMap({ f, s }: { f: Field; s: RescuerStatus }) {
  const { t } = useLang()
  const p = f.lastFix || s.last_position
  const line = f.route.map((x) => [x.latitude, x.longitude] as [number, number])
  const age = p && ago(new Date(p.captured_at).getTime())
  return (
    <Page title={t('Map', 'नक्सा')}>
      <div className="live-map">
        <MapContainer key={p ? 'fix' : 'none'} center={p ? [p.latitude, p.longitude] : [28.2, 84.1]} zoom={p ? 15 : 7} scrollWheelZoom>
          <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
          {line.length > 1 && <Polyline positions={line} />}
          {p && <CircleMarker center={[p.latitude, p.longitude]} radius={9}><Popup>{t('My last position', 'मेरो अन्तिम स्थान')}: {age} · ±{Math.round(p.accuracy)} m</Popup></CircleMarker>}
        </MapContainer>
      </div>
      <p className="muted">{p ? `${t('Last position', 'अन्तिम स्थान')}: ${age} ${t('ago', 'अघि')} · ${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)} · ±${Math.round(p.accuracy)} m` : t('No position yet.', 'स्थान छैन।')} {t('The map picture needs a connection.', 'नक्साको चित्रका लागि नेटवर्क चाहिन्छ।')}</p>
      <button type="button" className="primary" onClick={() => void f.locate()}>{t('Update my position', 'मेरो स्थान अद्यावधिक')}</button>
      {f.gpsError && <div className="error-box">{f.gpsError}</div>}
    </Page>
  )
}
