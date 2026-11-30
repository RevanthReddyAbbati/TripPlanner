import { afterEach, describe, expect, it, vi } from 'vitest';
import { OVERPASS_URLS, overpassQuery } from './overpass';

/** A fetch that never answers until aborted, like an overloaded Overpass server. */
const hanging = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));

describe('overpassQuery', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('falls through to the mirror when the main server hangs', async () => {
    vi.useFakeTimers();
    const f = vi.fn((url: string, init?: RequestInit) =>
      url === OVERPASS_URLS[0] ? hanging(url, init) : Promise.resolve(new Response(JSON.stringify({ elements: [1] }), { status: 200 })),
    );
    vi.stubGlobal('fetch', f);
    const p = overpassQuery<{ elements: number[] }>('q');
    await vi.advanceTimersByTimeAsync(12_500);
    await expect(p).resolves.toEqual({ elements: [1] });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('falls through on a quick 502 at capacity', async () => {
    const f = vi.fn((url: string) =>
      Promise.resolve(url === OVERPASS_URLS[0] ? new Response('at capacity', { status: 502 }) : new Response('{"elements":[]}', { status: 200 })),
    );
    vi.stubGlobal('fetch', f);
    await expect(overpassQuery('q')).resolves.toEqual({ elements: [] });
  });

  it('stops immediately when the caller cancels', async () => {
    const f = vi.fn(hanging);
    vi.stubGlobal('fetch', f);
    const ctrl = new AbortController();
    const p = overpassQuery('q', ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(f).toHaveBeenCalledTimes(1);
  });
});
