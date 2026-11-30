import { useEffect, useRef, useState } from 'react';
import { Circle, Marker, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { Navigation, X } from 'lucide-react';
import type { GeoPoint } from '../../types';
import { haversineKm } from '../../lib/geo';
import { fmtDuration } from '../../lib/time';
import { directionsTo } from '../../lib/share';
import { etaTo, type Eta } from '../../services/mapdata';

export interface LivePosition extends GeoPoint {
  accuracy: number;
  heading: number | null;
  at: number;
}

export type LiveStatus = 'off' | 'locating' | 'on' | 'denied' | 'unavailable';

/** watchPosition wrapper: starts when `on`, stops on toggle off or unmount. */
export function useLiveLocation(on: boolean): { pos: LivePosition | null; status: LiveStatus } {
  const [pos, setPos] = useState<LivePosition | null>(null);
  const [status, setStatus] = useState<LiveStatus>('off');
  useEffect(() => {
    if (!on) {
      setStatus('off');
      return;
    }
    if (!('geolocation' in navigator)) {
      setStatus('unavailable');
      return;
    }
    setStatus('locating');
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setPos({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, heading: Number.isFinite(p.coords.heading ?? NaN) ? p.coords.heading : null, at: p.timestamp });
        setStatus('on');
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  return { pos, status };
}

function liveIcon(heading: number | null): L.DivIcon {
  const arrow = heading == null ? '' : `<span class="live-dot__arrow" style="transform: rotate(${Math.round(heading)}deg)"></span>`;
  return L.divIcon({
    className: '',
    html: `<div class="live-dot" aria-label="Your location"><span class="live-dot__pulse"></span>${arrow}<span class="live-dot__core"></span></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

/** Blue dot + accuracy circle; keeps the map centred while `follow` is on and drops follow when the user drags. */
export function LiveLayer({ pos, follow, onUnfollow }: { pos: LivePosition | null; follow: boolean; onUnfollow: () => void }) {
  const map = useMap();
  const first = useRef(true);
  useMapEvents({ dragstart: () => follow && onUnfollow() });
  useEffect(() => {
    if (!pos) {
      first.current = true; // fly to the location again the next time live view starts
      return;
    }
    if (first.current) {
      first.current = false;
      map.flyTo([pos.lat, pos.lon], Math.max(map.getZoom(), 14), { duration: 0.6 });
    } else if (follow) {
      map.panTo([pos.lat, pos.lon], { animate: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos?.lat, pos?.lon, follow]);
  if (!pos) return null;
  return (
    <>
      {pos.accuracy < 3000 && <Circle center={[pos.lat, pos.lon]} radius={pos.accuracy} pathOptions={{ color: '#2563eb', weight: 1, fillOpacity: 0.08 }} interactive={false} />}
      <Marker position={[pos.lat, pos.lon]} icon={liveIcon(pos.heading)} zIndexOffset={2000} keyboard={false} />
    </>
  );
}

export interface NextStop extends GeoPoint {
  title: string;
  dayLabel: string;
}

/** Distance and ETA from the live position to the next stop, re-routed when you move ~200 m or every 2 min. */
export function LiveCard({ pos, status, next, follow, onFollow, onClose }: { pos: LivePosition | null; status: LiveStatus; next: NextStop | null; follow: boolean; onFollow: () => void; onClose: () => void }) {
  const [eta, setEta] = useState<Eta | null>(null);
  const last = useRef<{ p: GeoPoint; t: number; key: string } | null>(null);

  useEffect(() => {
    if (!pos || !next) return;
    const key = `${next.lat},${next.lon}`;
    const prev = last.current;
    const moved = prev ? haversineKm(prev.p, pos) * 1000 : Infinity;
    if (prev && prev.key === key && moved < 200 && Date.now() - prev.t < 120_000) return;
    last.current = { p: { lat: pos.lat, lon: pos.lon }, t: Date.now(), key };
    const ctrl = new AbortController();
    etaTo(pos, next, ctrl.signal)
      .then((e) => !ctrl.signal.aborted && setEta(e))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [pos, next]);

  const message =
    status === 'locating' ? 'Finding your location…'
    : status === 'denied' ? 'Location permission was denied. Allow location for this site in your browser settings to use live view.'
    : status === 'unavailable' ? 'Your location is unavailable right now. Check that location services are on.'
    : null;

  return (
    <div className="pointer-events-auto w-[min(20rem,calc(100vw-3rem))] rounded-xl border border-line bg-surface p-3 shadow-pop" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold">
          <span className="h-2 w-2 animate-pulse rounded-full bg-ok" /> Live view
          {pos && <span className="font-normal text-muted">· ±{Math.round(pos.accuracy)} m</span>}
        </span>
        <button type="button" aria-label="Turn off live view" onClick={onClose} className="rounded p-0.5 text-muted hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>
      {message ? (
        <p className="mt-1.5 text-[12.5px] text-muted">{message}</p>
      ) : next ? (
        <div className="mt-1.5">
          <div className="text-[11.5px] text-muted">Next stop · {next.dayLabel}</div>
          <div className="truncate text-[13.5px] font-semibold">{next.title}</div>
          <div className="mt-0.5 text-[12.5px] tabular text-ink-2">
            {eta ? `${eta.km < 1 ? `${Math.round(eta.km * 1000)} m` : `${eta.km.toFixed(1)} km`} · about ${fmtDuration(eta.minutes)}${eta.routed ? ' by road' : ' (estimate)'}` : 'Working out the route…'}
          </div>
          <div className="mt-2 flex gap-2">
            <a href={directionsTo(next.lat, next.lon)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-brand px-2.5 py-1.5 text-[12.5px] font-medium text-brand-ink hover:bg-brand/90">
              <Navigation className="h-3.5 w-3.5" /> Navigate
            </a>
            {!follow && (
              <button type="button" onClick={onFollow} className="rounded-lg border border-line-strong px-2.5 py-1.5 text-[12.5px] font-medium hover:bg-sunken">
                Follow me
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-1.5 text-[12.5px] text-muted">No upcoming stop with a location on this trip.</p>
      )}
    </div>
  );
}
