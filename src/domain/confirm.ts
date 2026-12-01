import type { Account, AccountKind, Minor, Transaction } from './types';
import { balance, txEffect } from './ledger';

/**
 * "Confirm before saving" (v1.3.1): what a money change will do, worked out before anything is
 * written. Pure: the review sheet shows these numbers and the write path produces the same ones.
 */

export type ConfirmKind = 'expense' | 'income' | 'transfer' | 'rebalance' | 'debt' | 'outing' | 'import' | 'delete';

export const CONFIRM_KINDS: { kind: ConfirmKind; label: string; hint: string }[] = [
  { kind: 'expense', label: 'Expenses', hint: 'Adding or editing an expense' },
  { kind: 'income', label: 'Income', hint: 'Adding or editing income' },
  { kind: 'transfer', label: 'Transfers', hint: 'Moving money between accounts' },
  { kind: 'rebalance', label: 'Rebalance', hint: 'Correcting a balance or updating a value' },
  { kind: 'debt', label: 'Debts', hint: 'New debts, edits and payments' },
  { kind: 'outing', label: 'Outings', hint: 'Going out and coming home' },
  { kind: 'import', label: 'Imports', hint: 'eSewa statement imports' },
  { kind: 'delete', label: 'Deletes', hint: 'Deleting a transaction' },
];

/** Turning these off asks first: they change balances in ways that are easy to miss. */
export const GUARDED: ConfirmKind[] = ['rebalance', 'delete', 'import'];

export interface ConfirmPrefs {
  on: Record<ConfirmKind, boolean>;
  /** an amount above this always gets the stronger warning (paisa) */
  largeLimit: Minor;
  /** …and so does one this many times his median entry */
  largeMultiple: number;
}

export const DEFAULT_CONFIRM_PREFS: ConfirmPrefs = {
  on: { expense: true, income: true, transfer: true, rebalance: true, debt: true, outing: true, import: true, delete: true },
  largeLimit: 50_000_00,
  largeMultiple: 10,
};

/** Stored prefs merged over the defaults (new kinds default to on). */
export function withDefaults(p: Partial<ConfirmPrefs> | null | undefined): ConfirmPrefs {
  return {
    on: { ...DEFAULT_CONFIRM_PREFS.on, ...(p?.on ?? {}) },
    largeLimit: Number.isSafeInteger(p?.largeLimit) && p!.largeLimit! > 0 ? p!.largeLimit! : DEFAULT_CONFIRM_PREFS.largeLimit,
    largeMultiple: typeof p?.largeMultiple === 'number' && p.largeMultiple >= 2 ? p.largeMultiple : DEFAULT_CONFIRM_PREFS.largeMultiple,
  };
}

export function median(values: Minor[]): Minor | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

/** His usual entry sizes: expenses and income he logged himself (no debts, transfers or corrections). */
export function entryAmounts(txs: Transaction[], limit = 200): Minor[] {
  return txs
    .filter((t) => !t.deleted_at && !t.debt_id && (t.type === 'expense' || t.type === 'income'))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit)
    .map((t) => t.amount_minor);
}

/** Needs at least this many past entries before "N× your usual" means anything. */
export const MEDIAN_MIN_ENTRIES = 5;

/** Why this amount is unusually big, or null. */
export function largeAmount(amount: Minor, history: Minor[], prefs: ConfirmPrefs, fmt: (v: Minor) => string): string | null {
  const a = Math.abs(amount);
  if (a > prefs.largeLimit) return `That’s more than ${fmt(prefs.largeLimit)}. Check the amount.`;
  const m = history.length >= MEDIAN_MIN_ENTRIES ? median(history) : null;
  if (m && m > 0 && a > prefs.largeMultiple * m) return `That’s about ${Math.round(a / m)}× your usual entry (${fmt(m)}). Check the amount.`;
  return null;
}

export interface BalanceChange {
  account: Account;
  before: Minor;
  after: Minor;
}

export interface TxPreview {
  changes: BalanceChange[];
  /** Σ (after − before): what net worth does (0 for a transfer) */
  netWorthDelta: Minor;
}

/** Fields of a transaction that move money. */
export type TxShape = Pick<Transaction, 'type' | 'amount_minor' | 'account_id' | 'to_account_id'> & { occurred_on?: string };

const asTx = (s: TxShape): Transaction =>
  ({ id: '', deleted_at: null, category_id: null, category_name: null, note: '', debt_id: null, debt_event: null, created_at: '', updated_at: '', occurred_on: '', ...s }) as Transaction;

/**
 * Balances before and after replacing `before` (an edit; undefined for a new entry) with
 * `after` (undefined for a delete), for every account either touches.
 */
export function txPreview(accounts: Account[], txs: Transaction[], before: TxShape | undefined, after: TxShape | undefined): TxPreview {
  const ids = new Set<string>();
  for (const s of [before, after]) {
    if (!s) continue;
    ids.add(s.account_id);
    if (s.type === 'transfer' && s.to_account_id) ids.add(s.to_account_id);
  }
  const changes: BalanceChange[] = [];
  for (const id of ids) {
    const account = accounts.find((a) => a.id === id);
    if (!account) continue;
    const cur = balance(account, txs);
    const next = cur - (before ? txEffect(asTx(before), id) : 0) + (after ? txEffect(asTx(after), id) : 0);
    changes.push({ account, before: cur, after: next });
  }
  return { changes, netWorthDelta: changes.reduce((s, c) => s + c.after - c.before, 0) };
}

/** A line for every account this change would push below zero (only when it goes down). */
export function negativeWarnings(changes: BalanceChange[], fmt: (v: Minor) => string): string[] {
  return changes.filter((c) => c.after < 0 && c.after < c.before).map((c) => `This leaves ${c.account.name} at ${fmt(c.after)}.`);
}

export interface RebalancePlan {
  diff: Minor;
  /** how the difference is written */
  recordedAs: 'nothing' | 'correction' | 'gain' | 'loss';
  /** what net worth does: always the difference */
  netWorthDelta: Minor;
}

/** Correct balance / update value: one `adjust` entry for target − current. */
export function rebalancePlan(current: Minor, target: Minor, kind: AccountKind): RebalancePlan {
  const diff = target - current;
  const recordedAs = diff === 0 ? 'nothing' : kind === 'investment' ? (diff > 0 ? 'gain' : 'loss') : 'correction';
  return { diff, recordedAs, netWorthDelta: diff };
}

export const REBALANCE_TEXT: Record<RebalancePlan['recordedAs'], string> = {
  nothing: 'Nothing is written: it already matches.',
  correction: 'One adjustment entry: a correction, not income or spending.',
  gain: 'One adjustment entry, counted as investment gain.',
  loss: 'One adjustment entry, counted as investment loss.',
};

export interface ImportTotals {
  count: number;
  totalIn: Minor;
  totalOut: Minor;
  duplicates: number;
  /** left out by hand or with an error */
  skipped: number;
}

/** What an import will write, from the preview rows (same filter as importRows). */
export function importTotals(rows: { include: boolean; duplicate: boolean; error: string | null; type: 'income' | 'expense'; amount_minor: Minor; date: string | null }[]): ImportTotals {
  const t: ImportTotals = { count: 0, totalIn: 0, totalOut: 0, duplicates: 0, skipped: 0 };
  for (const r of rows) {
    if (r.duplicate) t.duplicates++;
    else if (!r.include || r.error || !r.date || r.amount_minor <= 0) t.skipped++;
    else {
      t.count++;
      if (r.type === 'income') t.totalIn += r.amount_minor;
      else t.totalOut += r.amount_minor;
    }
  }
  return t;
}
