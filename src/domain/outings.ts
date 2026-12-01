import type { Account, Minor, Month, Outing, OutingPurpose, Transaction } from './types';
import { outingsOfMonth, purposeTotals } from './purposes';

/**
 * "Going out" sessions (v1.3.0). Cash lives in two cash accounts: Home and Wallet.
 * Starting moves the carried amount Home → Wallet (a transfer, so net worth doesn't move),
 * what's spent or received while out is a normal expense/income on the Wallet tagged with
 * the outing, and ending moves what's left back home. Nothing here writes; see db/outings.ts.
 */

/** After this long, an open outing asks "Still outside?". */
export const STALE_AFTER_MS = 12 * 60 * 60 * 1000;

export interface CashPlaces {
  home: Account | undefined;
  wallet: Account | undefined;
}

/** The live Home and Wallet cash accounts (the oldest one of each role if a sync ever made two). */
export function cashPlaces(accounts: Account[]): CashPlaces {
  const pick = (role: 'home' | 'wallet') =>
    accounts
      .filter((a) => !a.deleted_at && a.kind === 'cash' && a.cash_role === role)
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0];
  return { home: pick('home'), wallet: pick('wallet') };
}

/** The open session, if any. With two devices each starting one offline, the newest wins the banner. */
export function activeOuting(outings: Outing[]): Outing | undefined {
  return outings
    .filter((o) => !o.deleted_at && o.status === 'active')
    .sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id.localeCompare(a.id))[0];
}

/** Closed sessions, newest first (discarded ones are left out of the history). */
export function outingHistory(outings: Outing[]): Outing[] {
  return outings
    .filter((o) => !o.deleted_at && o.status === 'closed')
    .sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id.localeCompare(a.id));
}

/** Expenses and income logged during the session, on its wallet (the difference entry excluded). */
export function outingTxs(o: Outing, txs: Transaction[]): Transaction[] {
  return txs.filter(
    (t) =>
      !t.deleted_at &&
      t.outing_id === o.id &&
      t.account_id === o.wallet_account_id &&
      t.id !== o.diff_tx_id &&
      !t.debt_id &&
      (t.type === 'expense' || t.type === 'income'),
  );
}

export interface OutingSummary {
  carried: Minor;
  /** in the wallet before the top-up (kept from last time) */
  walletStart: Minor;
  spent: Minor;
  received: Minor;
  /** walletStart + carried + received − spent */
  expected: Minor;
  returned: Minor;
  kept: Minor;
  /** positive = missing, negative = extra */
  unaccounted: Minor;
  durationMs: number;
  expenses: Transaction[];
  income: Transaction[];
}

export function outingSummary(o: Outing, txs: Transaction[], nowMs = Date.now()): OutingSummary {
  const list = outingTxs(o, txs);
  const expenses = list.filter((t) => t.type === 'expense');
  const income = list.filter((t) => t.type === 'income');
  const spent = expenses.reduce((s, t) => s + t.amount_minor, 0);
  const received = income.reduce((s, t) => s + t.amount_minor, 0);
  const end = o.ended_at ? Date.parse(o.ended_at) : nowMs;
  return {
    carried: o.carried_minor,
    walletStart: o.wallet_start_minor,
    spent,
    received,
    expected: o.wallet_start_minor + o.carried_minor + received - spent,
    returned: o.returned_minor,
    kept: o.kept_minor,
    unaccounted: o.unaccounted_minor,
    durationMs: Math.max(0, end - Date.parse(o.started_at)),
    expenses,
    income,
  };
}

export function isStale(o: Outing, nowMs = Date.now()): boolean {
  return o.status === 'active' && nowMs - Date.parse(o.started_at) >= STALE_AFTER_MS;
}

/** "45 min", "2 h 5 min", "1 d 3 h". */
export function formatDuration(ms: number): string {
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** Timer text for the banner: "0:42" under an hour, "2:05" (h:mm) after, days once it's long. */
export function formatTimer(ms: number): string {
  const totalMin = Math.floor(ms / 60000);
  if (totalMin >= 24 * 60) return formatDuration(ms);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export type StartCheck = { ok: true } | { ok: false; reason: string };

/** Can this amount be taken out? 0 is fine only when the wallet already has something in it. */
export function checkStart(carried: Minor, homeBalance: Minor, walletBalance: Minor): StartCheck {
  if (!Number.isSafeInteger(carried) || carried < 0) return { ok: false, reason: 'Enter an amount' };
  if (carried > homeBalance) return { ok: false, reason: 'more' };
  if (carried === 0 && walletBalance <= 0) return { ok: false, reason: 'Enter how much you’re taking' };
  return { ok: true };
}

export interface EndPlan {
  /** expected − counted: positive = missing, negative = extra */
  diff: Minor;
  /** goes back home */
  returned: Minor;
  kept: Minor;
  error: string | null;
}

/** What ending with `counted` in the wallet and `keep` left there does. */
export function endPlan(expected: Minor, counted: Minor | null, keep: Minor | null): EndPlan {
  const c = counted ?? expected;
  const k = keep ?? 0;
  let error: string | null = null;
  if (!Number.isSafeInteger(c) || c < 0) error = 'Enter what’s in your wallet';
  else if (!Number.isSafeInteger(k) || k < 0) error = 'Enter how much to keep';
  else if (k > c) error = 'You can’t keep more than what’s in your wallet';
  return { diff: expected - c, returned: Math.max(0, c - k), kept: k, error };
}

export interface OutingMonth {
  count: number;
  spent: Minor;
  received: Minor;
  /** Σ unaccounted (positive = missing) */
  unaccounted: Minor;
  /** per purpose (v1.3.1); sums to `spent` and `count` */
  byPurpose?: { name: string; count: number; spent: Minor }[];
}

/** Sessions started in month `m` (by local date). These are already normal expenses: display only. */
export function outingsInMonth(outings: Outing[], txs: Transaction[], m: Month, purposes: OutingPurpose[] = []): OutingMonth {
  const out: OutingMonth = { count: 0, spent: 0, received: 0, unaccounted: 0 };
  const list = outingsOfMonth(outings, m);
  for (const o of list) {
    const s = outingSummary(o, txs);
    out.count++;
    out.spent += s.spent;
    out.received += s.received;
    out.unaccounted += s.unaccounted;
  }
  if (list.some((o) => o.purpose_id || o.purpose_name)) {
    const byId = new Map(purposes.map((p) => [p.id, p]));
    out.byPurpose = purposeTotals(list, txs, byId).map((t) => ({ name: t.name, count: t.trips, spent: t.spent }));
  }
  return out;
}
