import { useEffect, useRef, useState } from 'react';
import { Marker, useMap } from 'react-leaflet';
import L from 'leaflet';
import { haversineKm } from '../../lib/geo';
import { pointAlong } from './geometry';

const playIcon = L.divIcon({ className: '', html: '<div class="play-dot" aria-hidden="true"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });

interface Pt {
  lat: number;
  lon: number;
}

/**
 * Animates a marker along the day's route. Highlights each stop as it is passed (within 150 m).
 * With reduced motion it jumps stop to stop instead.
 */
export function PlaybackLayer({ playing, path, stops, onStop, onDone }: { playing: boolean; path: Pt[]; stops: { id: string; lat: number; lon: number }[]; onStop: (id: string) => void; onDone: () => void }) {
  const [pos, setPos] = useState<Pt | null>(null);
  const map = useMap();
  const reached = useRef(new Set<string>());

  useEffect(() => {
    if (!playing || path.length < 2) {
      setPos(null);
      return;
    }
    reached.current = new Set();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      let i = 0;
      const tick = () => {
        if (i >= stops.length) return onDone();
        const s = stops[i++];
        setPos(s);
        onStop(s.id);
        map.panTo([s.lat, s.lon]);
      };
      tick();
      const id = window.setInterval(tick, 1400);
      return () => window.clearInterval(id);
    }
    const duration = Math.min(20000, Math.max(8000, path.length * 25));
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = (now - start) / duration;
      const p = pointAlong(path, t);
      setPos(p);
      stops.forEach((s) => {
        if (!reached.current.has(s.id) && haversineKm(p, s) < 0.15) {
          reached.current.add(s.id);
          onStop(s.id);
        }
      });
      if (t < 1) raf = requestAnimationFrame(step);
      else onDone();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, path]);

  if (!pos) return null;
  return <Marker position={[pos.lat, pos.lon]} icon={playIcon} zIndexOffset={1500} interactive={false} keyboard={false} />;
}
