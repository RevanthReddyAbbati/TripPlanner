// Overpass (OpenStreetMap query) client with fallback.
// The main instance is often at capacity: it may answer 429/502/504 quickly, or not answer at all.
// Each server gets its own time limit, so a stuck server falls through to the next one instead of
// leaving the UI on "Searching…" forever.

export const OVERPASS_URLS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

/** Per-server limit. The mirror can take ~20 s on busy queries, so it gets longer. */
const TIMEOUTS_MS = [12_000, 30_000];

/** POST an Overpass QL query and return the parsed JSON, trying each server in turn. */
export async function overpassQuery<T>(query: string, signal?: AbortSignal): Promise<T> {
  let lastErr: unknown = null;
  for (let i = 0; i < OVERPASS_URLS.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => ctrl.abort(), TIMEOUTS_MS[i] ?? 20_000);
    try {
      const res = await fetch(OVERPASS_URLS[i], {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        lastErr = new Error(`Overpass ${res.status}`);
        continue;
      }
      return (await res.json()) as T;
    } catch (e) {
      // A caller's abort is final; our own timeout just moves on to the next server.
      if (signal?.aborted) throw e;
      lastErr = (e as Error).name === 'AbortError' ? new Error('Overpass timed out') : e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('OpenStreetMap search is unavailable right now.');
}
