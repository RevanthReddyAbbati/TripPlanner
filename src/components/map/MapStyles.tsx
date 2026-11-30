// Styles for the live map pieces. Kept here so the map owns its own look.
// The global dark-mode tile filter (index.css) suits the street map only; photo and terrain
// layers would look wrong inverted, so maps showing them opt out via `.map-no-filter`.
const CSS = `
.map-no-filter .leaflet-tile-pane { filter: none !important; }
:root[data-theme='dark'] .map-radar { filter: none !important; }
.live-dot { position: relative; width: 22px; height: 22px; }
.live-dot__core { position: absolute; inset: 5px; border-radius: 999px; background: #2563eb; border: 2px solid #fff; box-shadow: 0 1px 4px rgb(0 0 0 / .35); }
.live-dot__pulse { position: absolute; inset: 0; border-radius: 999px; background: rgb(37 99 235 / .35); animation: live-pulse 1.8s ease-out infinite; }
.live-dot__arrow { position: absolute; left: 50%; top: -9px; width: 0; height: 0; margin-left: -6px; border-left: 6px solid transparent; border-right: 6px solid transparent; border-bottom: 10px solid #2563eb; transform-origin: 6px 20px; }
@keyframes live-pulse { 0% { transform: scale(.6); opacity: .9 } 100% { transform: scale(2.2); opacity: 0 } }
.poi-pin { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 8px; color: #fff; font: 700 11px/1 Inter, system-ui, sans-serif; border: 2px solid #fff; box-shadow: 0 2px 6px rgb(0 0 0 / .3); }
.play-dot { width: 18px; height: 18px; border-radius: 999px; background: #111827; border: 3px solid #fff; box-shadow: 0 0 0 4px rgb(17 24 39 / .25); }
.map-fs-fallback { position: fixed !important; inset: 0 !important; z-index: 1700 !important; border-radius: 0 !important; height: 100% !important; }
.measure-cursor .leaflet-container { cursor: crosshair; }
@media (prefers-reduced-motion: reduce) { .live-dot__pulse { animation: none; } }
`;

export function MapStyles() {
  return <style>{CSS}</style>;
}
