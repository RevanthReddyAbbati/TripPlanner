// Regression tests for bugs found in the UI/journey/nearby audit.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Destination, TripInput } from '../types';
import { ORIGIN_CITIES, findDestination } from '../data/destinations';
import { generateTrip } from './planner';
import { buildJourney } from './journey';

const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => void mem.set(k, v),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
};

const base: TripInput = {
  name: 't',
  origin: ORIGIN_CITIES[0],
  destinations: [findDestination('gokarna')!] as Destination[],
  startDate: '2026-12-10',
  days: 4,
  travelers: 2,
  budgetPerPerson: 50000,
  transport: 'bus_ac',
  returnTransport: 'bus_ac',
  localTransport: 'taxi',
  stay: 'budget',
  food: 'mixed',
  pace: 'balanced',
  interests: [],
  overnightTravel: true,
};

describe('journey: multi-day arrivals', () => {
  it('says "2 days later" rather than "next day" for trains arriving two days on', () => {
    const trip = generateTrip({ ...base, transport: 'train_sl', returnTransport: 'train_sl' });
    const leg = trip.legs[0];
    const look = {
      hubsFor: () => undefined,
      accessFor: () => undefined,
      corridor: () => ({
        from: 'Hyderabad', to: 'gokarna', buses: [], flights: [],
        trains: [{ number: '12345', name: 'Long Express', fromCode: 'SC', toCode: 'GOK', departs: '20:00', arrives: '06:00', arrivalDayOffset: 2, durationMin: 2040, runsOn: 'daily' as const, classes: ['SL' as const], source: 'https://x' }],
      }),
    };
    const plan = buildJourney(trip, leg, look);
    const arrive = plan.steps.find((s) => s.icon === 'arrive')!;
    expect(arrive.title).toMatch(/2 days later/);
    expect(arrive.title).not.toMatch(/next day/);
  });
});

describe('photos: transient failures are not cached', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('retries after a 429/500 instead of remembering "no photo" forever', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('busy', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'standard',
            title: 'Somewhere',
            originalimage: { source: 'https://upload.wikimedia.org/a/Beach.jpg', width: 2000, height: 1200 },
            thumbnail: { source: 'https://upload.wikimedia.org/thumb/a/Beach.jpg/320px-Beach.jpg', width: 320, height: 192 },
          }),
          { status: 200 },
        ),
      );
    vi.stubGlobal('fetch', f);
    const { fetchPhoto } = await import('../services/photos');
    expect(await fetchPhoto('Audit Test Place')).toBeNull();
    const second = await fetchPhoto('Audit Test Place');
    expect(f).toHaveBeenCalledTimes(2);
    expect(second?.original).toBe('https://upload.wikimedia.org/a/Beach.jpg');
  });
});
