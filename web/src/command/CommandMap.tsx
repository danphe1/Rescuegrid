import { useEffect } from 'react'
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import type { CommandDevice, Incident, PartnerUnit } from '../shared/types'
import { OP, since } from './util'

const color = (d: { sos: boolean; tracking_health: string }) => d.sos ? '#d92d20' : d.tracking_health === 'LIVE' ? '#079447' : d.tracking_health === 'DELAYED' ? '#b66a00' : d.tracking_health === 'LOST' ? '#7a271a' : '#667085'

/** Moves the map only when the set of shown points changes, so it does not jump while someone looks at it. */
function Fit({ points, id }: { points: [number, number][]; id: string }) {
  const map = useMap()
  useEffect(() => {
    if (points.length === 1) map.setView(points[0], 15)
    else if (points.length) map.fitBounds(points, { padding: [40, 40], maxZoom: 15 })
  }, [id, map]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

export default function CommandMap({ devices, partners = [], incidents = [], track, onOpen }: { devices: CommandDevice[]; partners?: PartnerUnit[]; incidents?: Incident[]; track?: { latitude: number; longitude: number; recorded_at: string }[]; onOpen?: (id: string) => void }) {
  const placed = devices.filter((d) => d.last_lat != null && d.last_long != null)
  const line = (track || []).map((p) => [p.latitude, p.longitude] as [number, number])
  const points = [...line, ...placed.map((d) => [d.last_lat!, d.last_long!] as [number, number])]
  return (
    <div className="cc-map">
      <MapContainer center={[28.2, 84.1]} zoom={7} scrollWheelZoom>
        <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Fit points={points} id={`${placed.map((d) => d.id).sort().join()}:${line.length > 0}`} />
        {line.length > 1 && <Polyline positions={line} pathOptions={{ color: '#175cd3', weight: 4 }} />}
        {incidents.filter((i) => i.latitude != null && i.status !== 'closed').map((i) => <CircleMarker key={i.id} center={[i.latitude!, i.longitude!]} radius={14} pathOptions={{ color: '#7a26a7', dashArray: '4' }}><Popup><b>{i.name}</b><br />Incident</Popup></CircleMarker>)}
        {partners.filter((p) => p.last_lat != null).map((p) => <CircleMarker key={'p' + p.id} center={[p.last_lat!, p.last_long!]} radius={7} pathOptions={{ color: color(p), dashArray: '3' }}><Popup><b>{p.rescuer_name}</b><br />Partner organization<br />Position {since(p.last_gps_at)}</Popup></CircleMarker>)}
        {placed.map((d) => (
          <CircleMarker key={d.id} center={[d.last_lat!, d.last_long!]} radius={d.sos ? 13 : 8} pathOptions={{ color: color(d), fillOpacity: d.tracking_health === 'LIVE' || d.sos ? 0.6 : 0.15 }}>
            <Popup><b>{d.rescuer_name}</b><br />{d.team_name}<br />{OP[d.operational_status]}<br />Position {since(d.last_gps_at)}, ±{Math.round(d.last_accuracy || 0)} m{onOpen && <><br /><button type="button" className="cc-link" onClick={() => onOpen(d.id)}>Open profile</button></>}</Popup>
          </CircleMarker>
        ))}
      </MapContainer>
      <p className="cc-muted"><i style={{ background: '#d92d20' }} />SOS <i style={{ background: '#079447' }} />Live, under 3 min <i style={{ background: '#b66a00' }} />3 to 10 min <i style={{ background: '#7a271a' }} />Lost on a mission <i style={{ background: '#667085' }} />Last known, no mission</p>
    </div>
  )
}
