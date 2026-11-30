// Regression tests for bugs found in the money / data / sharing audit.
import { beforeEach, describe, expect, it } from 'vitest';
import type { DayPlan, Destination, Trip, TripInput } from '../types';
import { ORIGIN_CITIES, findDestination } from '../data/destinations';
import { fmtDuration } from '../lib/time';
import { insertStop } from './edit';
import { buildChecklist } from './checklist';
import { csvCell, expensesToCSV } from './expenses';
import { generateTrip } from './planner';

const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => void mem.set(k, v),
  removeItem: (k) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
};

const input = (over: Partial<TripInput> = {}): TripInput => ({
  name: 'Goa',
  origin: ORIGIN_CITIES[0],
  destinations: ['north-goa', 'gokarna'].map((id) => findDestination(id)!) as Destination[],
  startDate: '2026-12-05',
  days: 5,
  travelers: 4,
  budgetPerPerson: 10000,
  transport: 'bus_ac',
  returnTransport: 'bus_ac',
  localTransport: 'scooter',
  stay: 'budget',
  food: 'mixed',
  pace: 'balanced',
  interests: ['beaches'],
  overnightTravel: true,
  ...over,
});

describe('durations', () => {
  it('never prints "1h 60m" for fractional minutes', () => {
    expect(fmtDuration(119.7)).toBe('2h');
    expect(fmtDuration(59.6)).toBe('1h');
    expect(fmtDuration(125)).toBe('2h 5m');
  });
});

describe('inserting on a departure day', () => {
  it('does not overlap the fixed departure when the day only has fixed stops', () => {
    const day: DayPlan = {
      index: 0,
      date: '2026-12-05',
      title: 'Leave',
      night: { type: 'transit' },
      stops: [
        { id: 'pack', kind: 'rest', title: 'Pack up', start: 17 * 60 + 30, end: 18 * 60 + 30, cost: 0, fixed: true },
        { id: 'bus', kind: 'travel', title: 'Bus', start: 18 * 60 + 30, end: 32 * 60, cost: 0, fixed: true },
      ],
    };
    const next = insertStop(day, { kind: 'custom', title: 'Shopping', cost: 0, durationMin: 90 });
    const added = next.stops.find((s) => s.title === 'Shopping')!;
    const bus = next.stops.find((s) => s.id === 'bus')!;
    const pack = next.stops.find((s) => s.id === 'pack')!;
    expect(added.end).toBeLessThanOrEqual(pack.start);
    expect(added.end).toBeLessThanOrEqual(bus.start);
  });
});

describe('checklist ids', () => {
  it('are unique even when long labels share a prefix', () => {
    const trip = generateTrip(
      input({
        origin: ORIGIN_CITIES.find((c) => c.name === 'Thiruvananthapuram')!,
        destinations: ['alleppey', 'munnar'].map((id) => findDestination(id)!) as Destination[],
        transport: 'train_sl',
        returnTransport: 'train_sl',
      }),
    );
    const items = buildChecklist(trip);
    expect(new Set(items.map((c) => c.id)).size).toBe(items.length);
  });
});

describe('CSV export', () => {
  it('neutralises spreadsheet formulas in user text', () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csvCell('+91 call')).toBe("'+91 call");
    expect(csvCell('-50 refund')).toBe("'-50 refund");
    expect(csvCell('@sum')).toBe("'@sum");
    expect(csvCell(-50)).toBe('-50'); // real numbers stay numbers
    expect(csvCell('Lunch, thali')).toBe('"Lunch, thali"');
  });

  it('is used by the trip expense export', () => {
    const trip = generateTrip(input());
    const t: Trip = {
      ...trip,
      expenses: [
        { id: 'x', title: '=cmd|calc', amount: 100, category: 'food', date: '2026-12-06', paidBy: trip.travelers[0].id, splitWith: [trip.travelers[0].id], method: 'upi', createdAt: '' },
      ],
    };
    expect(expensesToCSV(t)).toContain("'=cmd|calc");
  });
});

describe('store integrity', () => {
  beforeEach(() => mem.clear());

  it('deleting a booking clears the link on its expense', async () => {
    const { useTrips } = await import('../store/trips');
    const s = useTrips.getState();
    const id = s.create(input());
    const t = useTrips.getState().trips[id];
    const bookingId = s.addBooking(id, { type: 'stay', title: 'Hotel', date: '2026-12-06', amount: 2000, status: 'confirmed' });
    const expenseId = s.addExpense(id, { title: 'Hotel', amount: 2000, category: 'stay', date: '2026-12-06', paidBy: t.travelers[0].id, splitWith: [t.travelers[0].id], method: 'upi', bookingId });
    s.updateBooking(id, bookingId, { expenseId });
    s.removeBooking(id, bookingId);
    const after = useTrips.getState().trips[id];
    expect(after.expenses.find((e) => e.id === expenseId)?.bookingId).toBeUndefined();
  });

  it('duplicating a trip starts with an unticked checklist', async () => {
    const { useTrips } = await import('../store/trips');
    const s = useTrips.getState();
    const id = s.create(input());
    const first = useTrips.getState().trips[id].checklist[0];
    s.toggleCheck(id, first.id);
    const copyId = s.duplicate(id)!;
    expect(useTrips.getState().trips[copyId].checklist.every((c) => !c.done)).toBe(true);
  });
});

describe('normalizing imported trips', () => {
  it('drops or repairs expenses that would make totals NaN', async () => {
    const { normalizeTrip } = await import('./people');
    const { summarize } = await import('./expenses');
    const trip = generateTrip(input());
    const p = trip.travelers[0].id;
    const dirty = {
      ...trip,
      expenses: [
        { id: 'a', title: 'Ok', amount: 400, category: 'food', date: '2026-12-06', paidBy: p, splitWith: [p], method: 'upi', createdAt: '' },
        { id: 'b', title: 'Text amount', amount: '250', category: 'food', date: '2026-12-06', paidBy: p, splitWith: [p], method: 'upi', createdAt: '' },
        { id: 'c', title: 'Broken', amount: 'abc', category: 'food', date: '2026-12-06', paidBy: p, splitWith: [p], method: 'upi', createdAt: '' },
        { id: 'd', title: 'No split', amount: 100, category: 'weird', date: '2026-12-06', paidBy: p, method: 'bitcoin', createdAt: '' },
        null,
      ],
    } as unknown as Trip;
    const clean = normalizeTrip(dirty);
    expect(clean.expenses.map((e) => e.id)).toEqual(['a', 'b', 'd']);
    expect(clean.expenses.find((e) => e.id === 'd')).toMatchObject({ category: 'other', method: 'other', splitWith: [p] });
    const s = summarize(clean, '2026-12-06');
    expect(Number.isFinite(s.spent)).toBe(true);
    expect(s.spent).toBe(750);
  });
});
