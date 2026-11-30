import { useEffect, useRef, useState } from 'react';
import { TileLayer, useMap } from 'react-leaflet';
import L from 'leaflet';
import { Layers } from 'lucide-react';
import clsx from 'clsx';
import { BASE_LAYERS, latestRadar, type BaseLayer, type RadarFrame } from '../../services/mapdata';

const PREF = 'itinera-map-layers';

export interface LayerPrefs {
  base: BaseLayer;
  radar: boolean;
  /** In single-day view, also show other days faintly. */
  otherDays: boolean;
}

export function loadLayerPrefs(): LayerPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREF) || '{}') as Partial<LayerPrefs>;
    return {
      base: v.base && v.base in BASE_LAYERS ? v.base : 'street',
      radar: !!v.radar,
      otherDays: !!v.otherDays,
    };
  } catch {
    return { base: 'street', radar: false, otherDays: false };
  }
}

export function saveLayerPrefs(p: LayerPrefs) {
  try {
    localStorage.setItem(PREF, JSON.stringify(p));
  } catch {
    /* not remembered */
  }
}

/** The active base map. Keyed by layer so Leaflet swaps tiles cleanly. */
export function BaseTiles({ base }: { base: BaseLayer }) {
  const l = BASE_LAYERS[base];
  return <TileLayer key={base} url={l.url} attribution={l.attribution} maxZoom={l.maxZoom} maxNativeZoom={l.maxZoom} {...(l.subdomains ? { subdomains: l.subdomains } : {})} />;
}

/** Live rain radar overlay, refreshed every 10 minutes while shown. */
export function RadarLayer({ on, onTime }: { on: boolean; onTime: (t: number | null, error?: boolean) => void }) {
  const [frame, setFrame] = useState<RadarFrame | null>(null);
  const map = useMap();
  useEffect(() => {
    if (!on) {
      setFrame(null);
      onTime(null);
      return;
    }
    let ctrl = new AbortController();
    const load = () => {
      ctrl.abort();
      ctrl = new AbortController();
      latestRadar(ctrl.signal).then((f) => {
        if (ctrl.signal.aborted) return;
        setFrame(f);
        onTime(f?.time ?? null, !f);
      });
    };
    load();
    const id = window.setInterval(load, 10 * 60_000);
    return () => {
      ctrl.abort();
      window.clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  // A separate pane above the tiles keeps the radar out of the dark-mode tile filter.
  useEffect(() => {
    if (!map.getPane('radar')) {
      const p = map.createPane('radar');
      p.style.zIndex = '350';
      p.classList.add('map-radar');
      p.style.pointerEvents = 'none';
    }
  }, [map]);
  if (!on || !frame) return null;
  return <TileLayer key={frame.url} url={frame.url} opacity={0.6} pane="radar" maxNativeZoom={7} maxZoom={19} attribution='Radar &copy; <a href="https://www.rainviewer.com">RainViewer</a>' />;
}

/** Compact popover to pick the base map and overlays. */
export function LayersButton({ prefs, onChange, singleDay, radarTime, radarError }: { prefs: LayerPrefs; onChange: (p: LayerPrefs) => void; singleDay: boolean; radarTime: number | null; radarError: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const set = (p: Partial<LayerPrefs>) => onChange({ ...prefs, ...p });
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Map layers"
        title="Map layers"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={clsx('grid h-9 w-9 place-items-center rounded-lg border shadow-pop', open ? 'border-brand bg-brand text-brand-ink' : 'border-line bg-surface text-ink hover:bg-sunken')}
      >
        <Layers className="h-4 w-4" />
      </button>
      {open && <LayersPanel prefs={prefs} set={set} singleDay={singleDay} radarTime={radarTime} radarError={radarError} className="absolute right-11 top-0 w-56" />}
    </div>
  );
}

export function LayersPanel({ prefs, set, singleDay, radarTime, radarError, className }: { prefs: LayerPrefs; set: (p: Partial<LayerPrefs>) => void; singleDay: boolean; radarTime: number | null; radarError: boolean; className?: string }) {
  return (
    <div className={clsx('rounded-xl border border-line bg-surface p-3 text-[13px] shadow-pop', className)} role="group" aria-label="Map layers">
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">Map</div>
      <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Base map">
        {(Object.keys(BASE_LAYERS) as BaseLayer[]).map((b) => (
          <button
            key={b}
            type="button"
            role="radio"
            aria-checked={prefs.base === b}
            onClick={() => set({ base: b })}
            className={clsx('rounded-md border px-1.5 py-1 text-[12px] font-medium', prefs.base === b ? 'border-brand bg-brand-soft text-brand' : 'border-line-strong hover:bg-sunken')}
          >
            {BASE_LAYERS[b].label}
          </button>
        ))}
      </div>
      <div className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-muted">Overlays</div>
      <label className="flex items-center justify-between gap-2 py-1">
        <span>Live rain radar</span>
        <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={prefs.radar} onChange={(e) => set({ radar: e.target.checked })} />
      </label>
      {prefs.radar && (
        <p className="-mt-0.5 text-[11.5px] text-muted">
          {radarError ? 'Radar is unavailable right now.' : radarTime ? `Radar updated ${new Date(radarTime * 1000).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : 'Loading radar…'}
        </p>
      )}
      <label className={clsx('flex items-center justify-between gap-2 py-1', !singleDay && 'opacity-50')}>
        <span>Show other days faintly</span>
        <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" disabled={!singleDay} checked={prefs.otherDays} onChange={(e) => set({ otherDays: e.target.checked })} />
      </label>
    </div>
  );
}

/** Metric scale bar. */
export function ScaleBar() {
  const map = useMap();
  useEffect(() => {
    const c = L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 110 });
    c.addTo(map);
    return () => {
      c.remove();
    };
  }, [map]);
  return null;
}
