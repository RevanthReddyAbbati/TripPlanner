import { useEffect } from 'react';
import { CircleMarker, Polyline, Tooltip, useMapEvents } from 'react-leaflet';
import type { GeoPoint } from '../../types';
import { fmtMeasure, measureKm } from './geometry';

export { fmtMeasure, measureKm };

/** Click-to-measure: adds points while active, Esc exits. */
export function MeasureLayer({ active, points, onAdd, onExit }: { active: boolean; points: GeoPoint[]; onAdd: (p: GeoPoint) => void; onExit: () => void }) {
  useMapEvents({
    click(e) {
      if (active) onAdd({ lat: e.latlng.lat, lon: e.latlng.lng });
    },
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onExit();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, onExit]);
  if (!points.length) return null;
  const latlngs = points.map((p) => [p.lat, p.lon] as [number, number]);
  return (
    <>
      <Polyline positions={latlngs} pathOptions={{ color: '#111827', weight: 3, dashArray: '6 6' }} interactive={false} />
      {points.map((p, i) => (
        <CircleMarker key={i} center={[p.lat, p.lon]} radius={4} pathOptions={{ color: '#111827', fillColor: '#fff', fillOpacity: 1, weight: 2 }} interactive={false}>
          {i === points.length - 1 && i > 0 && (
            <Tooltip permanent direction="right" offset={[8, 0]}>
              {fmtMeasure(measureKm(points))}
            </Tooltip>
          )}
        </CircleMarker>
      ))}
    </>
  );
}
