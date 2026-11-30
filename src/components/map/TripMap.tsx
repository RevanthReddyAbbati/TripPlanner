import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type MutableRefObject, type ReactNode } from 'react';
import { MapContainer, Marker, Polyline, Popup, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import {
  Crosshair, Expand, LocateFixed, MapPinPlus, Maximize2, Minimize2, MoreHorizontal, Pause, Play, Ruler, Share2, Store, X,
} from 'lucide-react';
import clsx from 'clsx';
import type { GeoPoint, Stop, Trip } from '../../types';
import { fetchRoute, reverseGeocode, type SearchResult } from '../../services/geo';
import { viewLink, type NearbyCategory } from '../../services/mapdata';
import { fmtTime, fmtDay, toISODate } from '../../lib/time';
import { inr } from '../../lib/format';
import { directionsTo, mapsLink } from '../../lib/share';
import { centroid } from '../../lib/geo';
import { dayColor } from './colors';
import { PlaceSearch } from '../PlaceSearch';
import { MapStyles } from './MapStyles';
import { LiveCard, LiveLayer, useLiveLocation, type NextStop } from './LiveLocation';
import { BaseTiles, LayersButton, LayersPanel, RadarLayer, ScaleBar, loadLayerPrefs, saveLayerPrefs, type LayerPrefs } from './MapLayers';
import { NearbyMarkers, NearbyPanel, useNearby } from './NearbyEssentials';
import { MeasureLayer, fmtMeasure, measureKm } from './MeasureTool';
import { PlaybackLayer } from './RoutePlayback';

export interface MapAddRequest extends GeoPoint {
  name: string;
}

interface Props {
  trip: Trip;
  /** Day index, or 'all'. */
  day: number | 'all';
  activeStopId?: string;
  onSelectStop?: (dayIndex: number, stopId: string) => void;
  /** When set, the map offers "add to day" on search results and dropped pins. */
  onAddPlace?: (req: MapAddRequest) => void;
  className?: string;
}

interface Pin {
  stop: Stop;
  dayIndex: number;
  n: number;
}

const MAPPABLE: Stop['kind'][] = ['visit', 'custom', 'checkin'];

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** The next stop with a location: later today if the trip is live, else the selected day's first stop. */
function findNextStop(trip: Trip, day: number | 'all'): NextStop | null {
  const today = toISODate(new Date());
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const located = (s: Stop) => s.lat != null && s.lon != null && MAPPABLE.includes(s.kind) && !/home/i.test(s.title);
  const ti = trip.days.findIndex((d) => d.date === today);
  if (ti >= 0) {
    for (let d = ti; d < trip.days.length; d++) {
      const s = trip.days[d].stops.find((x) => located(x) && (d > ti || x.start >= nowMin));
      if (s) return { lat: s.lat!, lon: s.lon!, title: s.title, dayLabel: d === ti ? `Today, ${fmtTime(s.start)}` : `Day ${d + 1}, ${fmtTime(s.start)}` };
    }
  }
  const di = day === 'all' ? trip.days.findIndex((d) => d.stops.some(located)) : day;
  const s = di >= 0 ? trip.days[di]?.stops.find(located) : undefined;
  return s ? { lat: s.lat!, lon: s.lon!, title: s.title, dayLabel: `Day ${di + 1}, ${fmtTime(s.start)}` } : null;
}

export default function TripMap({ trip, day, activeStopId, onSelectStop, onAddPlace, className }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const narrow = useNarrow();
  const [draft, setDraft] = useState<MapAddRequest | null>(null);
  const [dropMode, setDropMode] = useState(false);
  const [fitKey, setFitKey] = useState(0);
  const [prefs, setPrefs] = useState<LayerPrefs>(loadLayerPrefs);
  const [radar, setRadar] = useState<{ time: number | null; error: boolean }>({ time: null, error: false });
  const [live, setLive] = useState(false);
  const [follow, setFollow] = useState(true);
  const { pos, status } = useLiveLocation(live);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [nearbyCat, setNearbyCat] = useState<NearbyCategory | null>(null);
  const [nearbyCenter, setNearbyCenter] = useState<GeoPoint | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [measurePts, setMeasurePts] = useState<GeoPoint[]>([]);
  const [fullscreen, setFullscreen] = useState<'off' | 'native' | 'fallback'>('off');
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playStop, setPlayStop] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; link?: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const nearby = useNearby(nearbyOpen ? nearbyCat : null, nearbyCenter);

  const pins = useMemo<Pin[]>(() => {
    const out: Pin[] = [];
    trip.days.forEach((d) => {
      if (day !== 'all' && d.index !== day) return;
      let n = 0;
      d.stops.forEach((s) => {
        if (s.lat == null || s.lon == null || !MAPPABLE.includes(s.kind)) return;
        if (s.kind === 'checkin' && /home/i.test(s.title)) return;
        out.push({ stop: s, dayIndex: d.index, n: s.kind === 'checkin' ? 0 : ++n });
      });
    });
    return out;
  }, [trip, day]);

  const center = useMemo(() => centroid(trip.input.destinations.length ? trip.input.destinations : [trip.input.origin]), [trip]);
  const dayLabel = day === 'all' ? 'the selected day' : `Day ${day + 1}`;
  const nextStop = useMemo(() => findNextStop(trip, day), [trip, day]);
  const singleDay = day !== 'all';
  const canPlay = singleDay && pins.length >= 2;

  useEffect(() => saveLayerPrefs(prefs), [prefs]);
  // Changing day stops playback and clears the old route.
  useEffect(() => {
    setPlaying(false);
    setPlayStop(null);
  }, [day, trip.id]);

  // Fullscreen: native API when allowed, otherwise a fixed overlay. Esc leaves either.
  useEffect(() => {
    const on = () => setFullscreen((f) => (document.fullscreenElement === wrapRef.current ? 'native' : f === 'native' ? 'off' : f));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => {
    if (fullscreen !== 'fallback') return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFullscreen('off');
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);
  const toggleFullscreen = async () => {
    if (fullscreen === 'native') return void document.exitFullscreen().catch(() => setFullscreen('off'));
    if (fullscreen === 'fallback') return setFullscreen('off');
    try {
      if (document.fullscreenEnabled && wrapRef.current?.requestFullscreen) {
        await wrapRef.current.requestFullscreen();
        setFullscreen('native');
        return;
      }
    } catch {
      /* blocked: use the overlay */
    }
    setFullscreen('fallback');
  };
  useEffect(() => {
    const t = window.setTimeout(() => mapRef.current?.invalidateSize(), 150);
    return () => window.clearTimeout(t);
  }, [fullscreen]);

  const openNearby = () => {
    const c = mapRef.current?.getCenter();
    setNearbyCenter(pos ? { lat: pos.lat, lon: pos.lon } : c ? { lat: c.lat, lon: c.lng } : center);
    setNearbyOpen(true);
    setNearbyCat((c0) => c0 ?? 'atm');
  };

  const share = async () => {
    const m = mapRef.current;
    if (!m) return;
    const c = m.getCenter();
    const link = viewLink(c.lat, c.lng, m.getZoom());
    try {
      await navigator.clipboard.writeText(link);
      setNotice({ text: 'Map link copied.' });
    } catch {
      setNotice({ text: 'Copy is blocked here. Select the link:', link });
    }
  };
  useEffect(() => {
    if (!notice || notice.link) return;
    const t = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const playPath = useMemo(() => {
    if (!canPlay) return [];
    const src = route ?? pins.map((p) => [p.stop.lat!, p.stop.lon!] as [number, number]);
    return src.map(([lat, lon]) => ({ lat, lon }));
  }, [canPlay, route, pins]);
  const playStops = useMemo(() => pins.map((p) => ({ id: p.stop.id, lat: p.stop.lat!, lon: p.stop.lon! })), [pins]);

  const exitMeasure = useCallback(() => setMeasuring(false), []);

  const tools: { key: string; label: string; icon: ReactNode; onClick: () => void; active?: boolean; hidden?: boolean }[] = [
    { key: 'fit', label: 'Fit the route', icon: <Maximize2 className="h-4 w-4" />, onClick: () => setFitKey((k) => k + 1) },
    { key: 'live', label: live ? 'Turn off live view' : 'Live view (follow my location)', icon: <LocateFixed className="h-4 w-4" />, onClick: () => { setLive((v) => !v); setFollow(true); }, active: live },
    { key: 'nearby', label: nearbyOpen ? 'Close nearby essentials' : 'Nearby essentials (ATM, hospital, fuel…)', icon: <Store className="h-4 w-4" />, onClick: () => (nearbyOpen ? setNearbyOpen(false) : openNearby()), active: nearbyOpen },
    { key: 'measure', label: measuring ? 'Stop measuring' : 'Measure distance', icon: <Ruler className="h-4 w-4" />, onClick: () => { setMeasuring((v) => !v); setDropMode(false); }, active: measuring },
    { key: 'play', label: playing ? 'Stop day playback' : 'Play the day route', icon: playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />, onClick: () => { setPlaying((v) => !v); setPlayStop(null); }, active: playing, hidden: !canPlay },
    { key: 'fs', label: fullscreen === 'off' ? 'Full screen map' : 'Exit full screen', icon: fullscreen === 'off' ? <Expand className="h-4 w-4" /> : <Minimize2 className="h-4 w-4" />, onClick: toggleFullscreen, active: fullscreen !== 'off' },
    { key: 'share', label: 'Copy a link to this map view', icon: <Share2 className="h-4 w-4" />, onClick: share },
    { key: 'pin', label: dropMode ? 'Cancel adding a pin' : 'Drop a pin to add a place', icon: dropMode ? <X className="h-4 w-4" /> : <MapPinPlus className="h-4 w-4" />, onClick: () => { setDropMode((v) => !v); setMeasuring(false); }, active: dropMode, hidden: !onAddPlace },
  ];

  return (
    <div
      ref={wrapRef}
      className={clsx(
        'relative isolate overflow-hidden rounded-xl border border-line bg-sunken',
        prefs.base !== 'street' && 'map-no-filter',
        fullscreen === 'fallback' && 'map-fs-fallback',
        fullscreen !== 'off' && 'rounded-none',
        className,
      )}
    >
      <MapStyles />
      <MapContainer center={[center.lat, center.lon]} zoom={9} scrollWheelZoom className={clsx('h-full w-full', (dropMode || measuring) && 'cursor-crosshair')} zoomControl={false}>
        <BaseTiles base={prefs.base} />
        <RadarLayer on={prefs.radar} onTime={(time, error) => setRadar({ time, error: !!error })} />
        <MapBridge mapRef={mapRef} />
        <ZoomControl />
        <ScaleBar />
        <FitTo pins={pins} trip={trip} day={day} fitKey={fitKey} />
        <FocusStop pins={pins} activeStopId={activeStopId} />
        <Legs trip={trip} day={day} />
        {singleDay && prefs.otherDays && <OtherDays trip={trip} day={day as number} />}
        <DayRoutes trip={trip} day={day} pins={pins} onRoute={setRoute} />
        {pins.map((p) => (
          <StopMarker key={p.stop.id} pin={p} active={p.stop.id === activeStopId || p.stop.id === playStop} onSelect={onSelectStop} date={trip.days[p.dayIndex].date} />
        ))}
        <LiveLayer pos={live ? pos : null} follow={follow} onUnfollow={() => setFollow(false)} />
        <NearbyMarkers state={nearby} me={live && pos ? pos : null} />
        <MeasureLayer active={measuring} points={measurePts} onAdd={(p) => setMeasurePts((a) => [...a, p])} onExit={exitMeasure} />
        <PlaybackLayer playing={playing} path={playPath} stops={playStops} onStop={setPlayStop} onDone={() => setPlaying(false)} />
        {draft && (
          <Marker position={[draft.lat, draft.lon]} icon={draftIcon} eventHandlers={{ add: (e) => (e.target as L.Marker).openPopup() }}>
            <Popup eventHandlers={{ remove: () => setDraft(null) }}>
              <DraftForm
                draft={draft}
                dayLabel={dayLabel}
                canAdd={!!onAddPlace && day !== 'all'}
                onAdd={(name) => {
                  onAddPlace?.({ ...draft, name });
                  setDraft(null);
                }}
              />
            </Popup>
          </Marker>
        )}
        <ClickCatcher
          active={dropMode && !measuring}
          onPick={async (p) => {
            setDropMode(false);
            setDraft({ ...p, name: 'Dropped pin' });
            const name = await reverseGeocode(p);
            if (name) setDraft((d) => (d && d.lat === p.lat && d.lon === p.lon ? { ...d, name } : d));
          }}
        />
        <FlyTo target={draft} />
      </MapContainer>

      {/* Search */}
      <div className="pointer-events-none absolute left-3 right-14 top-3 z-[500] flex flex-wrap items-start gap-2 sm:right-16">
        <div className="pointer-events-auto w-full max-w-xs flex-1 shadow-pop">
          <PlaceSearch placeholder="Search places on the map" near={center} onSelect={(r: SearchResult) => setDraft({ lat: r.lat, lon: r.lon, name: r.name })} />
        </div>
      </div>

      {/* Tools: icon column on wide screens, one "Map tools" menu on phones */}
      <div className="absolute right-3 top-3 z-[600] flex flex-col items-end gap-1.5">
        {narrow ? (
          <div className="relative">
            <MapBtn label="Map tools" active={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
              <MoreHorizontal className="h-4 w-4" />
            </MapBtn>
            {menuOpen && (
              <div className="absolute right-0 top-11 w-60 space-y-2" role="menu">
                <div className="rounded-xl border border-line bg-surface py-1 shadow-pop">
                  {tools
                    .filter((t) => !t.hidden)
                    .map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          t.onClick();
                          setMenuOpen(false);
                        }}
                        className={clsx('flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px]', t.active ? 'text-brand' : 'text-ink hover:bg-sunken')}
                      >
                        {t.icon}
                        {t.label}
                      </button>
                    ))}
                </div>
                <LayersPanel prefs={prefs} set={(p) => setPrefs((s) => ({ ...s, ...p }))} singleDay={singleDay} radarTime={radar.time} radarError={radar.error} />
              </div>
            )}
          </div>
        ) : (
          <>
            <LayersButton prefs={prefs} onChange={setPrefs} singleDay={singleDay} radarTime={radar.time} radarError={radar.error} />
            {tools
              .filter((t) => !t.hidden)
              .map((t) => (
                <MapBtn key={t.key} label={t.label} active={t.active} onClick={t.onClick}>
                  {t.icon}
                </MapBtn>
              ))}
          </>
        )}
      </div>

      {/* Bottom-left cards */}
      <div className="pointer-events-none absolute bottom-8 left-3 z-[500] flex flex-col items-start gap-2">
        {nearbyOpen && (
          <NearbyPanel
            state={nearby}
            me={live && pos ? pos : null}
            onPick={(c) => {
              const m = mapRef.current?.getCenter();
              setNearbyCenter(live && pos ? { lat: pos.lat, lon: pos.lon } : m ? { lat: m.lat, lon: m.lng } : center);
              setNearbyCat(c);
            }}
            onClose={() => setNearbyOpen(false)}
            onFocus={(p) => mapRef.current?.flyTo([p.lat, p.lon], Math.max(mapRef.current.getZoom(), 16), { duration: 0.5 })}
          />
        )}
        {live && (
          <LiveCard
            pos={pos}
            status={status}
            next={nextStop}
            follow={follow}
            onFollow={() => {
              setFollow(true);
              if (pos) mapRef.current?.panTo([pos.lat, pos.lon]);
            }}
            onClose={() => setLive(false)}
          />
        )}
      </div>

      {measuring && (
        <div className="absolute bottom-8 left-1/2 z-[500] flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-3 py-1.5 text-[12.5px] text-bg shadow-pop">
          <Ruler className="h-3.5 w-3.5" />
          {measurePts.length < 2 ? 'Click the map to measure' : fmtMeasure(measureKm(measurePts))}
          {measurePts.length > 0 && (
            <button type="button" onClick={() => setMeasurePts([])} className="rounded-full bg-bg/15 px-2 py-0.5 font-medium hover:bg-bg/25">
              Clear
            </button>
          )}
          <button type="button" onClick={exitMeasure} aria-label="Stop measuring" className="rounded-full p-0.5 hover:bg-bg/20">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {dropMode && !measuring && (
        <div className="absolute bottom-8 left-1/2 z-[500] flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-4 py-2 text-[13px] text-bg shadow-pop">
          <Crosshair className="h-4 w-4" /> Click the map to drop a pin
        </div>
      )}
      {notice && (
        <div className="absolute left-1/2 top-16 z-[700] w-[min(22rem,calc(100%-2rem))] -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-[12.5px] shadow-pop" role="status">
          <div className="flex items-center justify-between gap-2">
            <span>{notice.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} className="text-muted hover:text-ink">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {notice.link && <input readOnly className="input mt-1.5 font-mono text-[11.5px]" value={notice.link} onFocus={(e) => e.target.select()} aria-label="Map link" />}
        </div>
      )}
    </div>
  );
}

function MapBtn({ label, onClick, children, active }: { label: string; onClick: () => void; children: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onClick}
      className={clsx('grid h-9 w-9 place-items-center rounded-lg border shadow-pop', active ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface text-ink hover:bg-sunken')}
    >
      {children}
    </button>
  );
}

function MapBridge({ mapRef }: { mapRef: MutableRefObject<L.Map | null> }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    return () => {
      mapRef.current = null;
    };
  }, [map, mapRef]);
  return null;
}

function ZoomControl() {
  const map = useMap();
  useEffect(() => {
    const c = L.control.zoom({ position: 'bottomright' });
    c.addTo(map);
    // Leaflet measures its container once; re-measure when the layout changes (tab switches, resizes).
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => {
      c.remove();
      ro.disconnect();
    };
  }, [map]);
  return null;
}

function FitTo({ pins, trip, day, fitKey }: { pins: Pin[]; trip: Trip; day: number | 'all'; fitKey: number }) {
  const map = useMap();
  useEffect(() => {
    let pts: [number, number][] = pins.map((p) => [p.stop.lat!, p.stop.lon!]);
    if (day === 'all' || pts.length < 2) {
      const extra = day === 'all' ? trip.input.destinations : trip.input.destinations.filter((d) => d.id === trip.days[day as number]?.baseId);
      pts = pts.concat(extra.map((d) => [d.lat, d.lon] as [number, number]));
    }
    if (!pts.length) return;
    if (pts.length === 1) map.setView(pts[0], 12);
    else map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 14 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, trip.id, fitKey]);
  return null;
}

function FocusStop({ pins, activeStopId }: { pins: Pin[]; activeStopId?: string }) {
  const map = useMap();
  useEffect(() => {
    const p = pins.find((x) => x.stop.id === activeStopId);
    if (p) map.flyTo([p.stop.lat!, p.stop.lon!], Math.max(map.getZoom(), 13), { duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStopId]);
  return null;
}

function FlyTo({ target, zoom = 14 }: { target: GeoPoint | null; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lon], Math.max(map.getZoom(), zoom), { duration: 0.6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.lat, target?.lon]);
  return null;
}

function ClickCatcher({ active, onPick }: { active: boolean; onPick: (p: GeoPoint) => void }) {
  useMapEvents({
    click(e) {
      if (active) onPick({ lat: e.latlng.lat, lon: e.latlng.lng });
    },
  });
  return null;
}

/** Intercity journeys, drawn as dashed lines. */
function Legs({ trip, day }: { trip: Trip; day: number | 'all' }) {
  return (
    <>
      {trip.legs.map((l) => {
        const legDay = Math.min(trip.days.length - 1, Math.floor(l.departAbs / 1440));
        const arriveDay = Math.min(trip.days.length - 1, Math.floor((l.departAbs + l.durationMin) / 1440));
        if (day !== 'all' && day !== legDay && day !== arriveDay) return null;
        return (
          <Polyline
            key={l.id}
            positions={[
              [l.from.lat, l.from.lon],
              [l.to.lat, l.to.lon],
            ]}
            pathOptions={{ color: dayColor(legDay), weight: 3, dashArray: '2 8', lineCap: 'round', opacity: 0.85 }}
          />
        );
      })}
    </>
  );
}

/** Other days' routes, faint, for context in single-day view. */
function OtherDays({ trip, day }: { trip: Trip; day: number }) {
  return (
    <>
      {trip.days
        .filter((d) => d.index !== day)
        .map((d) => {
          const pts = d.stops
            .filter((s) => s.lat != null && s.lon != null && MAPPABLE.includes(s.kind) && !/home/i.test(s.title))
            .map((s) => [s.lat!, s.lon!] as [number, number]);
          if (pts.length < 2) return null;
          return <Polyline key={d.index} positions={pts} pathOptions={{ color: dayColor(d.index), weight: 2, opacity: 0.25 }} interactive={false} />;
        })}
    </>
  );
}

/** Road routes between a day's stops. Uses OSRM for the selected day; straight lines in the all-days view. */
function DayRoutes({ trip, day, pins, onRoute }: { trip: Trip; day: number | 'all'; pins: Pin[]; onRoute?: (r: [number, number][] | null) => void }) {
  const [route, setRoute] = useState<[number, number][] | null>(null);
  const reqRef = useRef(0);

  useEffect(() => {
    setRoute(null);
    onRoute?.(null);
    if (day === 'all') return;
    const pts = pins.filter((p) => p.dayIndex === day).map((p) => ({ lat: p.stop.lat!, lon: p.stop.lon! }));
    if (pts.length < 2) return;
    const id = ++reqRef.current;
    const ctrl = new AbortController();
    fetchRoute(pts.slice(0, 25), ctrl.signal).then((r) => {
      if (r && id === reqRef.current) {
        setRoute(r.coords);
        onRoute?.(r.coords);
      }
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, pins]);

  if (day !== 'all') {
    const pts = pins.map((p) => [p.stop.lat!, p.stop.lon!] as [number, number]);
    if (pts.length < 2) return null;
    return route ? (
      <DrawnPolyline key={`r-${day}-${route.length}`} positions={route} pathOptions={{ color: dayColor(day), weight: 5, opacity: 0.85 }} />
    ) : (
      <Polyline positions={pts} pathOptions={{ color: dayColor(day), weight: 3, opacity: 0.6 }} />
    );
  }
  return (
    <>
      {trip.days.map((d) => {
        const pts = pins.filter((p) => p.dayIndex === d.index).map((p) => [p.stop.lat!, p.stop.lon!] as [number, number]);
        if (pts.length < 2) return null;
        return <Polyline key={d.index} positions={pts} pathOptions={{ color: dayColor(d.index), weight: 3, opacity: 0.75 }} />;
      })}
    </>
  );
}

/** A polyline that draws itself once when it appears, then behaves like a normal path (zoom-safe). */
function DrawnPolyline(props: ComponentProps<typeof Polyline>) {
  const ref = useRef<L.Polyline>(null);
  useEffect(() => {
    const el = ref.current?.getElement() as SVGPathElement | undefined;
    if (!el || typeof el.getTotalLength !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const len = Math.ceil(el.getTotalLength());
    el.style.setProperty('--len', String(len));
    el.classList.add('route-draw');
    const done = () => {
      el.classList.remove('route-draw');
      el.style.removeProperty('--len');
    };
    el.addEventListener('animationend', done, { once: true });
    return () => el.removeEventListener('animationend', done);
  }, []);
  return <Polyline ref={ref} {...props} />;
}

const iconCache = new Map<string, L.DivIcon>();
function pinIcon(n: number, color: string, active: boolean, kind: Stop['kind']): L.DivIcon {
  const key = `${n}-${color}-${active}-${kind}`;
  let ic = iconCache.get(key);
  if (!ic) {
    const size = active ? 32 : 26;
    const label = kind === 'checkin' ? '⌂' : String(n);
    ic = L.divIcon({
      className: '',
      html: `<div class="pin${active ? ' active' : ''}" style="width:${size}px;height:${size}px;background:${color}">${label}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      popupAnchor: [0, -size / 2],
    });
    iconCache.set(key, ic);
  }
  return ic;
}

const draftIcon = L.divIcon({
  className: '',
  html: '<div class="pin" style="width:30px;height:30px;background:#111;font-size:16px">+</div>',
  iconSize: [30, 30],
  iconAnchor: [15, 15],
  popupAnchor: [0, -15],
});

function StopMarker({ pin, active, onSelect, date }: { pin: Pin; active: boolean; onSelect?: Props['onSelectStop']; date: string }) {
  const { stop, dayIndex, n } = pin;
  return (
    <Marker
      position={[stop.lat!, stop.lon!]}
      icon={pinIcon(n, dayColor(dayIndex), active, stop.kind)}
      zIndexOffset={active ? 1000 : 0}
      eventHandlers={{ click: () => onSelect?.(dayIndex, stop.id) }}
      title={stop.title}
    >
      <Popup>
        <div className="min-w-[200px]">
          <div className="mb-0.5 font-mono text-[11px] uppercase tracking-wider" style={{ color: dayColor(dayIndex) }}>
            Day {dayIndex + 1} · {fmtDay(date)} · {fmtTime(stop.start)}
          </div>
          <div className="text-[14px] font-semibold">{stop.title}</div>
          {stop.note && <div className="mt-1 text-muted">{stop.note}</div>}
          {stop.cost > 0 && <div className="mt-1 font-mono text-[12px]">{inr(stop.cost)} per person</div>}
          <div className="mt-2 flex gap-3">
            <a href={mapsLink(stop.lat!, stop.lon!, stop.title)} target="_blank" rel="noopener noreferrer">
              Google Maps ↗
            </a>
            <a href={directionsTo(stop.lat!, stop.lon!)} target="_blank" rel="noopener noreferrer">
              Directions ↗
            </a>
          </div>
        </div>
      </Popup>
    </Marker>
  );
}

function DraftForm({ draft, dayLabel, canAdd, onAdd }: { draft: MapAddRequest; dayLabel: string; canAdd: boolean; onAdd: (name: string) => void }) {
  const [name, setName] = useState(draft.name);
  useEffect(() => setName(draft.name), [draft.name]);
  return (
    <form
      className="min-w-[220px] space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onAdd(name.trim());
      }}
    >
      <label className="block text-[12px] font-medium text-muted" htmlFor="draft-name">
        Place name
      </label>
      <input id="draft-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
      {canAdd ? (
        <button type="submit" className="w-full rounded-lg bg-brand px-3 py-2 text-[13px] font-medium text-brand-ink">
          Add to {dayLabel}
        </button>
      ) : (
        <p className="text-[12px] text-muted">Pick a single day above the itinerary to add this place to it.</p>
      )}
      <a className="block text-[12px]" href={mapsLink(draft.lat, draft.lon, name)} target="_blank" rel="noopener noreferrer">
        Open in Google Maps ↗
      </a>
    </form>
  );
}
