// Live map data from free, keyless services. Formats verified Nov 2026:
// - Esri World Imagery tiles: https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x} (JPEG)
// - OpenTopoMap tiles: https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png (max zoom 17)
// - RainViewer: https://api.rainviewer.com/public/weather-maps.json → host + radar.past[].path,
//   tiles at {host}{path}/256/{z}/{x}/{y}/2/1_1.png (PNG)
// - Overpass: the main instance can refuse some clients (HTTP 406), so a CORS-enabled mirror is tried next.
import type { GeoPoint } from '../types';
import { haversineKm } from '../lib/geo';
import { fetchRoute } from './geo';
import { overpassQuery } from './overpass';

export type BaseLayer = 'street' | 'satellite' | 'terrain';

export const BASE_LAYERS: Record<BaseLayer, { label: string; url: string; attribution: string; maxZoom: number; subdomains?: string }> = {
  street: {
    label: 'Street',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
  satellite: {
    label: 'Satellite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri, Maxar, Earthstar Geographics',
    maxZoom: 19,
  },
  terrain: {
    label: 'Terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: 'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | Style &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
    maxZoom: 17,
    subdomains: 'abc',
  },
};

// ---------------------------------------------------------------------------------------------
// Rain radar

export interface RadarFrame {
  /** Tile URL template for Leaflet. */
  url: string;
  /** Unix seconds of the frame. */
  time: number;
}

/** The most recent radar frame, or null when the service is unavailable. */
export async function latestRadar(signal?: AbortSignal): Promise<RadarFrame | null> {
  try {
    const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { host?: string; radar?: { past?: { time: number; path: string }[] } };
    const last = data.radar?.past?.at(-1);
    if (!data.host || !last) return null;
    return { url: `${data.host}${last.path}/256/{z}/{x}/{y}/2/1_1.png`, time: last.time };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Nearby essentials (Overpass)

export type NearbyCategory = 'atm' | 'hospital' | 'pharmacy' | 'fuel' | 'police' | 'toilets' | 'restaurant' | 'transit' | 'ev';

export const NEARBY: Record<NearbyCategory, { label: string; color: string; glyph: string; query: string }> = {
  atm: { label: 'ATM', color: '#15803d', glyph: '₹', query: 'nwr[amenity=atm];nwr[amenity=bank][atm=yes];' },
  hospital: { label: 'Hospital', color: '#dc2626', glyph: '+', query: 'nwr[amenity=hospital];nwr[amenity=clinic];' },
  pharmacy: { label: 'Pharmacy', color: '#16a34a', glyph: '℞', query: 'nwr[amenity=pharmacy];' },
  fuel: { label: 'Fuel', color: '#ea580c', glyph: '⛽', query: 'nwr[amenity=fuel];' },
  police: { label: 'Police', color: '#1d4ed8', glyph: '⚑', query: 'nwr[amenity=police];' },
  toilets: { label: 'Toilets', color: '#0891b2', glyph: 'WC', query: 'nwr[amenity=toilets];' },
  restaurant: { label: 'Food', color: '#c2410c', glyph: '🍴', query: 'nwr[amenity=restaurant];nwr[amenity=cafe];nwr[amenity=fast_food];' },
  transit: { label: 'Station', color: '#7c3aed', glyph: '🚉', query: 'nwr[railway=station];nwr[amenity=bus_station];' },
  ev: { label: 'EV charging', color: '#0d9488', glyph: '⚡', query: 'nwr[amenity=charging_station];' },
};

export interface NearbyPlace extends GeoPoint {
  id: string;
  name: string;
  category: NearbyCategory;
  /** km from the search centre. */
  km: number;
  note?: string;
}

// Overpass servers and fallback live in ./overpass.ts.

/** Places of one category within `radiusM` of `center`, nearest first, capped at `limit`. */
export async function nearbyPlaces(center: GeoPoint, category: NearbyCategory, opts: { radiusM?: number; limit?: number; signal?: AbortSignal } = {}): Promise<NearbyPlace[]> {
  const r = Math.round(opts.radiusM ?? 2000);
  const around = `(around:${r},${center.lat.toFixed(5)},${center.lon.toFixed(5)})`;
  const body = NEARBY[category].query
    .split(';')
    .filter(Boolean)
    .map((q) => q.replace(/^nwr/, `nwr${around}`) + ';')
    .join('');
  const q = `[out:json][timeout:20];(${body});out center 60;`;
  const data = await overpassQuery<{ elements?: { id: number; type: string; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] }>(q, opts.signal);
  const seen = new Set<string>();
  const out: NearbyPlace[] = [];
  (data.elements ?? []).forEach((e) => {
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (lat == null || lon == null) return;
    const id = `${e.type}/${e.id}`;
    if (seen.has(id)) return;
    seen.add(id);
    const t = e.tags ?? {};
    const name = t['name:en'] || t.name || t.operator || t.brand || NEARBY[category].label;
    const note = [t['opening_hours'] && `Hours: ${t['opening_hours']}`, t.emergency === 'yes' && 'Emergency', t['addr:street']].filter(Boolean).join(' · ') || undefined;
    out.push({ id, name, lat, lon, category, km: haversineKm(center, { lat, lon }), note });
  });
  return out.sort((a, b) => a.km - b.km).slice(0, opts.limit ?? 30);
}

// ---------------------------------------------------------------------------------------------
// Live ETA

export interface Eta {
  km: number;
  minutes: number;
  /** True when it came from a road route; false for the straight-line estimate. */
  routed: boolean;
}

/** Road distance and time from `from` to `to` (OSRM), falling back to straight line × 1.3 at 30 km/h. */
export async function etaTo(from: GeoPoint, to: GeoPoint, signal?: AbortSignal): Promise<Eta> {
  const r = await fetchRoute([from, to], signal).catch(() => null);
  if (r) return { km: r.distanceKm, minutes: r.durationMin, routed: true };
  const km = haversineKm(from, to) * 1.3;
  return { km, minutes: (km / 30) * 60, routed: false };
}

/** Google Maps link to the current view. */
export function viewLink(lat: number, lon: number, zoom: number): string {
  return `https://www.google.com/maps/@${lat.toFixed(5)},${lon.toFixed(5)},${Math.round(zoom)}z`;
}
