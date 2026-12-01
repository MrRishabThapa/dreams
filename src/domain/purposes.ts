import type { Minor, Month, Outing, OutingPurpose, Transaction } from './types';
import { outingSummary } from './outings';
import { toISODate } from './dates';

/**
 * Outing purposes (v1.3.1): why he went out. An outing stores the purpose's id and its name at
 * the time (so an archived or deleted purpose still labels old outings). Everything here is
 * display only: the money is already in normal transactions, so totals never count twice.
 */

/** Key used for outings without a purpose (from before v1.3.1). */
export const NO_PURPOSE = 'none';

export interface PurposeLabel {
  /** purpose id, or NO_PURPOSE */
  key: string;
  name: string;
  icon: string;
  color: string;
}

const FALLBACK = { icon: 'circle-ellipsis', color: '#8E8E93' };

/** Purposes in picker order (archived ones only when asked). */
export function livePurposes(list: OutingPurpose[], includeArchived = false): OutingPurpose[] {
  return list
    .filter((p) => !p.deleted_at && (includeArchived || !p.archived))
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** How an outing's purpose shows: the live purpose (renames follow), else the name saved on the outing. */
export function purposeOf(o: Pick<Outing, 'purpose_id' | 'purpose_name'>, byId: Map<string, OutingPurpose>): PurposeLabel | null {
  if (!o.purpose_id && !o.purpose_name) return null;
  const p = o.purpose_id ? byId.get(o.purpose_id) : undefined;
  if (p && !p.deleted_at) return { key: p.id, name: p.name, icon: p.icon, color: p.color };
  return { key: o.purpose_id ?? NO_PURPOSE, name: o.purpose_name ?? 'Other', ...FALLBACK };
}

export const purposeKey = (o: Pick<Outing, 'purpose_id'>) => o.purpose_id ?? NO_PURPOSE;

/** Outings for one purpose filter: 'all', a purpose id, or NO_PURPOSE. */
export function filterByPurpose<T extends Pick<Outing, 'purpose_id'>>(outings: T[], key: string): T[] {
  return key === 'all' ? outings : outings.filter((o) => purposeKey(o) === key);
}

export interface PurposeTotal extends PurposeLabel {
  trips: number;
  spent: Minor;
  received: Minor;
  /** Σ unaccounted: positive = cash that went missing */
  untracked: Minor;
  /** spent / trips, rounded to whole paisa */
  avgPerTrip: Minor;
}

/** Per-purpose totals for these outings, biggest spending first. */
export function purposeTotals(outings: Outing[], txs: Transaction[], byId: Map<string, OutingPurpose>): PurposeTotal[] {
  const out = new Map<string, PurposeTotal>();
  for (const o of outings) {
    const label = purposeOf(o, byId) ?? { key: NO_PURPOSE, name: 'No purpose', ...FALLBACK };
    const s = outingSummary(o, txs);
    const t = out.get(label.key) ?? { ...label, trips: 0, spent: 0, received: 0, untracked: 0, avgPerTrip: 0 };
    t.trips++;
    t.spent += s.spent;
    t.received += s.received;
    t.untracked += s.unaccounted;
    out.set(label.key, t);
  }
  return [...out.values()]
    .map((t) => ({ ...t, avgPerTrip: t.trips ? Math.round(t.spent / t.trips) : 0 }))
    .sort((a, b) => b.spent - a.spent || b.trips - a.trips || a.name.localeCompare(b.name));
}

/** Outings counted in month `m` (same rule as the audit's Going out card: started that month, not discarded). */
export function outingsOfMonth(outings: Outing[], m: Month): Outing[] {
  return outings.filter((o) => !o.deleted_at && o.status !== 'discarded' && toISODate(new Date(o.started_at)).slice(0, 7) === m);
}
