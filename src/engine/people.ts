import type { Booking, Expense, Trip, Traveler } from '../types';
import { uid } from '../lib/format';

export const PEOPLE_COLORS = ['#2557d6', '#0f9488', '#d9480f', '#c2255c', '#7048e8', '#1098ad', '#b08800', '#2b8a3e', '#9c36b5', '#e8590c'];

/** Keep the traveller list in step with the group size, never dropping someone who has expenses. */
export function syncTravelers(current: Traveler[] | undefined, count: number, firstName?: string, inUse: Set<string> = new Set()): Traveler[] {
  const list = [...(current ?? [])];
  while (list.length < count) {
    const i = list.length;
    list.push({ id: uid('p_'), name: i === 0 ? firstName || 'You' : `Traveller ${i + 1}`, color: PEOPLE_COLORS[i % PEOPLE_COLORS.length] });
  }
  while (list.length > count && !inUse.has(list[list.length - 1].id)) list.pop();
  return list;
}

export function travelersInUse(trip: Pick<Trip, 'expenses'>): Set<string> {
  const s = new Set<string>();
  (trip.expenses ?? []).forEach((e) => {
    s.add(e.paidBy);
    e.splitWith.forEach((id) => s.add(id));
  });
  return s;
}

const EXPENSE_CATEGORIES = new Set(['transport', 'stay', 'food', 'local', 'activities', 'shopping', 'other']);
const METHODS = new Set(['cash', 'upi', 'card', 'other']);

/** Drop or repair expense records that would turn every total into NaN (from old or hand-edited files). */
function cleanExpenses(list: unknown): Expense[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((e): e is Expense => !!e && typeof e === 'object')
    .map((e) => ({ ...e, amount: Number(e.amount) }))
    .filter((e) => Number.isFinite(e.amount) && e.amount > 0 && typeof e.paidBy === 'string' && typeof e.date === 'string')
    .map((e) => ({
      ...e,
      title: typeof e.title === 'string' && e.title.trim() ? e.title : 'Expense',
      splitWith: Array.isArray(e.splitWith) ? e.splitWith.filter((id): id is string => typeof id === 'string') : [e.paidBy],
      category: EXPENSE_CATEGORIES.has(e.category) ? e.category : 'other',
      method: METHODS.has(e.method) ? e.method : 'other',
    }))
    .map((e) => (e.splitWith.length ? e : { ...e, splitWith: [e.paidBy] }));
}

function cleanBookings(list: unknown): Booking[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((b): b is Booking => !!b && typeof b === 'object' && typeof b.title === 'string' && typeof b.date === 'string')
    .map((b) => ({ ...b, amount: Number.isFinite(Number(b.amount)) && Number(b.amount) >= 0 ? Number(b.amount) : 0 }));
}

/** Fill fields added after version 1 so older saved trips and share links keep working. */
export function normalizeTrip(t: Trip, firstName?: string): Trip {
  const expenses = cleanExpenses(t.expenses);
  const bookings = cleanBookings(t.bookings);
  const travelers = syncTravelers(t.travelers, t.input.travelers, firstName, travelersInUse({ expenses }));
  return { ...t, expenses, bookings, travelers, version: 2 };
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
