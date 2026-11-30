// Pure map geometry helpers (no Leaflet), so they can be unit-tested in Node.
import type { GeoPoint } from '../../types';
import { haversineKm } from '../../lib/geo';

export function measureKm(points: GeoPoint[]): number {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1], points[i]);
  return km;
}

export const fmtMeasure = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 2 : 1)} km`);

/** Point at fraction `t` (0..1) along a polyline, by distance. */
export function pointAlong(path: GeoPoint[], t: number): GeoPoint {
  if (path.length === 1) return path[0];
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const d = haversineKm(path[i - 1], path[i]);
    seg.push(d);
    total += d;
  }
  let target = Math.max(0, Math.min(1, t)) * total;
  for (let i = 0; i < seg.length; i++) {
    if (target <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(1, target / seg[i]) : 0;
      return { lat: path[i].lat + (path[i + 1].lat - path[i].lat) * f, lon: path[i].lon + (path[i + 1].lon - path[i].lon) * f };
    }
    target -= seg[i];
  }
  return path[path.length - 1];
}
