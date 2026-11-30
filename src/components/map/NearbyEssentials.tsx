import { useEffect, useRef, useState } from 'react';
import { Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import { ExternalLink, X } from 'lucide-react';
import clsx from 'clsx';
import type { GeoPoint } from '../../types';
import { NEARBY, nearbyPlaces, type NearbyCategory, type NearbyPlace } from '../../services/mapdata';
import { mapsLink } from '../../lib/share';
import { haversineKm } from '../../lib/geo';
import { Spinner } from '../ui/Spinner';

const iconCache = new Map<NearbyCategory, L.DivIcon>();
function poiIcon(c: NearbyCategory): L.DivIcon {
  let ic = iconCache.get(c);
  if (!ic) {
    ic = L.divIcon({
      className: '',
      html: `<div class="poi-pin" style="background:${NEARBY[c].color}">${NEARBY[c].glyph}</div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
      popupAnchor: [0, -12],
    });
    iconCache.set(c, ic);
  }
  return ic;
}

const fmtKm = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

export interface NearbyState {
  category: NearbyCategory | null;
  loading: boolean;
  error: string;
  results: NearbyPlace[];
  /** Where the search was centred. */
  center: GeoPoint | null;
}

/** Runs the Overpass search for the chosen category around `center`, debounced and abortable. */
export function useNearby(category: NearbyCategory | null, center: GeoPoint | null): NearbyState {
  const [state, setState] = useState<NearbyState>({ category: null, loading: false, error: '', results: [], center: null });
  const key = category && center ? `${category}:${center.lat.toFixed(3)},${center.lon.toFixed(3)}` : '';
  useEffect(() => {
    if (!category || !center) {
      setState({ category: null, loading: false, error: '', results: [], center: null });
      return;
    }
    const ctrl = new AbortController();
    setState((s) => ({ ...s, category, loading: true, error: '', center }));
    const t = window.setTimeout(() => {
      nearbyPlaces(center, category, { radiusM: 2000, limit: 30, signal: ctrl.signal })
        .then((results) => setState({ category, loading: false, error: '', results, center }))
        .catch((e) => {
          if ((e as Error).name === 'AbortError') return;
          setState({ category, loading: false, error: 'Nearby search is busy or offline. Try again in a minute.', results: [], center });
        });
    }, 400);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

export function NearbyMarkers({ state, me }: { state: NearbyState; me: GeoPoint | null }) {
  if (!state.category) return null;
  return (
    <>
      {state.results.map((p) => (
        <Marker key={p.id} position={[p.lat, p.lon]} icon={poiIcon(p.category)} title={p.name}>
          <Popup>
            <div className="min-w-[180px]">
              <div className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: NEARBY[p.category].color }}>
                {NEARBY[p.category].label}
              </div>
              <div className="text-[14px] font-semibold">{p.name}</div>
              <div className="mt-0.5 text-[12px] text-muted">
                {me ? `${fmtKm(haversineKm(me, p))} from you` : `${fmtKm(p.km)} from map centre`}
              </div>
              {p.note && <div className="mt-1 text-[12px] text-muted">{p.note}</div>}
              <a className="mt-1.5 inline-block text-[12.5px]" href={mapsLink(p.lat, p.lon, p.name)} target="_blank" rel="noopener noreferrer">
                Google Maps ↗
              </a>
            </div>
          </Popup>
        </Marker>
      ))}
    </>
  );
}

/** Category chips plus a dismissible results list. */
export function NearbyPanel({ state, me, onPick, onClose, onFocus }: { state: NearbyState; me: GeoPoint | null; onPick: (c: NearbyCategory) => void; onClose: () => void; onFocus: (p: NearbyPlace) => void }) {
  const listRef = useRef<HTMLUListElement>(null);
  return (
    <div className="pointer-events-auto w-[min(21rem,calc(100vw-3rem))] rounded-xl border border-line bg-surface shadow-pop" role="dialog" aria-label="Nearby essentials">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <span className="text-[13px] font-semibold">Nearby essentials</span>
        <button type="button" aria-label="Close nearby" onClick={onClose} className="rounded p-0.5 text-muted hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-1 px-3 py-2">
        {(Object.keys(NEARBY) as NearbyCategory[]).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={state.category === c}
            onClick={() => onPick(c)}
            className={clsx('rounded-full border px-2 py-0.5 text-[12px] font-medium', state.category === c ? 'border-transparent text-white' : 'border-line-strong hover:bg-sunken')}
            style={state.category === c ? { background: NEARBY[c].color } : undefined}
          >
            {NEARBY[c].label}
          </button>
        ))}
      </div>
      {state.category && (
        <div className="border-t border-line">
          {state.loading ? (
            <p className="flex items-center gap-2 px-3 py-3 text-[12.5px] text-muted">
              <Spinner className="h-4 w-4" /> Searching within 2 km…
            </p>
          ) : state.error ? (
            <p className="px-3 py-3 text-[12.5px] text-bad">{state.error}</p>
          ) : state.results.length === 0 ? (
            <p className="px-3 py-3 text-[12.5px] text-muted">No {NEARBY[state.category].label.toLowerCase()} found within 2 km. Move the map and try again.</p>
          ) : (
            <ul ref={listRef} className="max-h-48 divide-y divide-line overflow-y-auto">
              {state.results.map((p) => (
                <li key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
                  <button type="button" onClick={() => onFocus(p)} className="min-w-0 flex-1 truncate text-left font-medium hover:text-brand">
                    {p.name}
                  </button>
                  <span className="shrink-0 tabular text-muted">{fmtKm(me ? haversineKm(me, p) : p.km)}</span>
                  <a href={mapsLink(p.lat, p.lon, p.name)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${p.name} in Google Maps`} className="shrink-0 text-muted hover:text-brand">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-line px-3 py-1.5 text-[11px] text-muted">From OpenStreetMap. Opening hours may be out of date.</p>
        </div>
      )}
    </div>
  );
}
