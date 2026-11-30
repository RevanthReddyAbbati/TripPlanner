import { useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, Route, Sparkles } from 'lucide-react';
import clsx from 'clsx';
import type { TripInput } from '../../types';
import { compareRouteOrders } from '../../engine/routeOrder';
import { fmtDuration } from '../../lib/time';
import { inr } from '../../lib/format';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Fields';

/**
 * Shows whether another visiting order is cheaper or shorter, why, and every order compared.
 * `onApply` receives the destinations in the better order (omit it for a read-only view).
 */
export function RouteOrderCard({ input, onApply, compact }: { input: TripInput; onApply?: (order: TripInput['destinations']) => void; compact?: boolean }) {
  const cmp = useMemo(() => compareRouteOrders(input), [input]);
  const [open, setOpen] = useState(false);
  if (!cmp) return null;
  const { better, options, current } = cmp;
  const byId = new Map(input.destinations.map((d) => [d.id, d]));

  return (
    <section className={clsx('rounded-xl border', better ? 'border-ok/30 bg-ok-soft/40' : 'border-line bg-surface')}>
      <div className="flex flex-wrap items-start gap-3 p-4">
        <span className={clsx('grid h-9 w-9 shrink-0 place-items-center rounded-lg', better ? 'bg-ok-soft text-ok' : 'bg-sunken text-muted')}>
          {better ? <Sparkles className="h-[18px] w-[18px]" /> : <Route className="h-[18px] w-[18px]" />}
        </span>
        <div className="min-w-0 flex-1">
          {better ? (
            <>
              <h3 className="text-[14.5px] font-semibold">
                Visiting in a different order saves {better.savesINR >= 100 ? `${inr(better.savesINR)} per person` : `${fmtDuration(better.savesMin)} of travel`}
              </h3>
              <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[13px] text-ink-2">
                {[input.origin.name, ...better.names, input.origin.name].map((n, i, arr) => (
                  <span key={i} className="inline-flex items-center gap-1">
                    <span className={clsx(i > 0 && i < arr.length - 1 && 'font-medium')}>{n}</span>
                    {i < arr.length - 1 && <ArrowRight className="h-3.5 w-3.5 text-muted" />}
                  </span>
                ))}
              </p>
              <p className="mt-1 text-[12.5px] text-muted">Why: {better.reason}.</p>
            </>
          ) : (
            <>
              <h3 className="text-[14.5px] font-semibold">Your route order is already the best value</h3>
              {!compact && <p className="mt-0.5 text-[12.5px] text-muted">We compared {options.length} orders for cost and travel time.</p>}
            </>
          )}
        </div>
        {better && onApply && (
          <Button size="sm" onClick={() => onApply(better.order.map((id) => byId.get(id)!).filter(Boolean))}>
            Use this order
          </Button>
        )}
      </div>
      {options.length > 1 && (
        <div className="border-t border-line/70 px-4 py-2">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline">
            <ChevronDown className={clsx('h-4 w-4 transition-transform', open && 'rotate-180')} />
            Compare all {options.length} orders
          </button>
          {open && (
            <div className="mt-2 overflow-x-auto">
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th className="!text-right">Per person</th>
                    <th className="!text-right">Travel</th>
                    <th className="!text-right">Distance</th>
                  </tr>
                </thead>
                <tbody>
                  {options.map((o) => (
                    <tr key={o.order.join('>')}>
                      <td>
                        <span className="font-medium">{o.names.join(' → ')}</span>{' '}
                        {o.current && <Badge>Current</Badge>} {o === options[0] && <Badge tone="ok">Best</Badge>}
                      </td>
                      <td className="text-right tabular">
                        {inr(o.perPerson)}
                        {o.perPerson !== current.perPerson && (
                          <span className={clsx('ml-1 text-[11.5px]', o.perPerson < current.perPerson ? 'text-ok' : 'text-bad')}>
                            {o.perPerson < current.perPerson ? '−' : '+'}
                            {inr(Math.abs(o.perPerson - current.perPerson))}
                          </span>
                        )}
                      </td>
                      <td className="text-right tabular">{fmtDuration(o.travelMin)}</td>
                      <td className="text-right tabular">{o.travelKm.toLocaleString('en-IN')} km</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12px] text-muted">
                Order can change the price: the journeys from home and back have different lengths, a direct train may run on one route but not the other, and arrival times change how much time each place gets.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
