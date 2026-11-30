// Compare the possible orders of a trip's destinations, so the user can see why visiting
// A then B costs more or less than B then A, and switch to the best order in one click.
//
// Order can legitimately change the price: the journeys from home to the first stop and back from
// the last stop have different lengths, a real train may run on one route but not the other, and
// arriving earlier or later changes how much sightseeing time each place gets.
import type { TripInput } from '../types';
import { generateTrip } from './planner';
import { computeBudget } from './budget';

export interface RouteOption {
  /** Destination ids in visiting order. */
  order: string[];
  names: string[];
  perPerson: number;
  travelMin: number;
  travelKm: number;
  /** Nights at each destination, by id. */
  nights: Record<string, number>;
  current: boolean;
}

export interface RouteComparison {
  current: RouteOption;
  /** Every order evaluated, best first (cheapest, then least travel). */
  options: RouteOption[];
  /** A clearly better order than the current one, if any. */
  better: (RouteOption & { savesINR: number; savesMin: number; reason: string }) | null;
}

const MAX_EXHAUSTIVE = 4; // 4! = 24 plans; beyond that we compare a few sensible orders.

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  return arr.flatMap((x, i) => permutations([...arr.slice(0, i), ...arr.slice(i + 1)]).map((p) => [x, ...p]));
}

function evaluate(input: TripInput, order: TripInput['destinations'], current: boolean): RouteOption {
  const trip = generateTrip({ ...input, destinations: order });
  const b = computeBudget(trip);
  const nights: Record<string, number> = {};
  trip.days.forEach((d) => {
    if (d.night.type === 'stay') nights[d.night.destinationId] = (nights[d.night.destinationId] ?? 0) + 1;
  });
  return {
    order: order.map((d) => d.id),
    names: order.map((d) => d.name),
    perPerson: b.perPerson,
    travelMin: trip.legs.reduce((a, l) => a + l.durationMin, 0),
    travelKm: trip.legs.reduce((a, l) => a + l.distanceKm, 0),
    nights,
    current,
  };
}

/** Nearest-neighbour order starting from the origin (used when there are too many destinations to try all). */
function greedyOrder(input: TripInput): TripInput['destinations'] {
  const left = [...input.destinations];
  const out: TripInput['destinations'] = [];
  let at: { lat: number; lon: number } = input.origin;
  while (left.length) {
    left.sort((a, b) => Math.hypot(a.lat - at.lat, a.lon - at.lon) - Math.hypot(b.lat - at.lat, b.lon - at.lon));
    const next = left.shift()!;
    out.push(next);
    at = next;
  }
  return out;
}

export function compareRouteOrders(input: TripInput): RouteComparison | null {
  const dests = input.destinations;
  if (dests.length < 2) return null;
  const key = (o: TripInput['destinations']) => o.map((d) => d.id).join('>');
  const currentKey = key(dests);
  const candidates = dests.length <= MAX_EXHAUSTIVE ? permutations(dests) : [dests, [...dests].reverse(), greedyOrder(input)];
  const seen = new Set<string>();
  const options: RouteOption[] = [];
  candidates.forEach((o) => {
    const k = key(o);
    if (seen.has(k)) return;
    seen.add(k);
    options.push(evaluate(input, o, k === currentKey));
  });
  options.sort((a, b) => a.perPerson - b.perPerson || a.travelMin - b.travelMin || a.order.join().localeCompare(b.order.join()));
  const current = options.find((o) => o.current)!;
  const best = options[0];
  const savesINR = current.perPerson - best.perPerson;
  const savesMin = current.travelMin - best.travelMin;
  // Only call it "better" when the difference is worth acting on.
  const worth = !best.current && (savesINR >= 100 || (savesINR >= 0 && savesMin >= 45));
  return {
    current,
    options,
    better: worth ? { ...best, savesINR, savesMin, reason: explain(current, best) } : null,
  };
}

/** Plain-words reason for the difference between two orders. */
function explain(current: RouteOption, best: RouteOption): string {
  const parts: string[] = [];
  if (current.travelMin - best.travelMin >= 30) parts.push(`${Math.round((current.travelMin - best.travelMin) / 60 * 10) / 10} hours less on the road`);
  if (current.travelKm - best.travelKm >= 20) parts.push(`${current.travelKm - best.travelKm} km shorter`);
  const nightShift = Object.keys({ ...current.nights, ...best.nights }).filter((id) => (current.nights[id] ?? 0) !== (best.nights[id] ?? 0));
  if (nightShift.length) parts.push('nights fall at cheaper places');
  if (!parts.length) parts.push('the journeys from and back home line up better with the timetable');
  return parts.join(', ');
}
