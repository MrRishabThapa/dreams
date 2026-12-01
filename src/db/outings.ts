/**
 * Going-out sessions: the write side. Every balance change is a normal transaction, so the
 * net-worth identity and the monthly audit need no special cases:
 *  - start: transfer Home → Wallet (carried), tagged with the outing
 *  - while out: expenses / income on the Wallet, tagged (AddSheet)
 *  - end: the difference (if any) as an expense, income or adjustment, then a transfer
 *    Wallet → Home for everything not kept
 */
import { db } from './db';
import { emitWrite } from './events';
import { getMeta, patch, restore, save, setMeta, softDelete, stableCategoryId, stableId, uuid } from './repo';
import { balance } from '../domain/ledger';
import { activeOuting, cashPlaces, checkStart, endPlan, outingTxs } from '../domain/outings';
import { formatMoney } from '../domain/money';
import { today } from '../domain/dates';
import type { Account, Category, Minor, Outing, Transaction } from '../domain/types';
import { KIND_META, PALETTE } from '../lib/catalog';

/** Older than any real edit, so a rename made on another device always wins over a fresh migration. */
export const CASH_PLACES_STAMP = '2026-11-29T00:00:00.000Z';
export const HOME_NAME = 'Cash at home';
export const WALLET_NAME = 'Cash in wallet';
export const UNTRACKED = 'Untracked cash';

/** Same Wallet id on every device for the same Home account. */
export const walletIdFor = (homeId: string) => stableId(`dreams:cash-wallet:${homeId}`);

/**
 * Splits cash into two places for existing installs. Idempotent:
 *  - Home = the account already marked home, else the oldest live cash account (its balance
 *    is the current cash, untouched); a plain "Cash" name becomes "Cash at home"
 *  - Wallet = a new cash account at 0 with a stable id, so net worth doesn't move and two
 *    devices migrating offline make the same row. Skipped if that id exists, even deleted.
 * With no cash account at all it does nothing.
 */
export async function migrateCashPlaces(): Promise<{ home: Account; wallet: Account | null; created: boolean } | null> {
  const all = await db.accounts.toArray();
  const live = all.filter((a) => !a.deleted_at && a.kind === 'cash');
  const places = cashPlaces(all);
  let home = places.home;
  if (!home) {
    const pick = live
      .filter((a) => !a.archived && !a.cash_role)
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0];
    if (!pick) return null;
    const changes: Partial<Account> = { cash_role: 'home' };
    if (pick.name.trim() === KIND_META.cash.label) changes.name = HOME_NAME;
    await patch('accounts', pick.id, changes);
    home = { ...pick, ...changes };
  }
  if (places.wallet) return { home, wallet: places.wallet, created: false };
  const id = await walletIdFor(home.id);
  const existing = all.find((a) => a.id === id);
  if (existing) return { home, wallet: existing.deleted_at ? null : existing, created: false };
  const wallet: Account = {
    id,
    name: WALLET_NAME,
    kind: 'cash',
    opening_minor: 0,
    icon: 'wallet',
    color: PALETTE.green,
    sort: home.sort,
    archived: false,
    cash_role: 'wallet',
    created_at: CASH_PLACES_STAMP,
    updated_at: CASH_PLACES_STAMP,
    deleted_at: null,
    dirty: 1,
  };
  await db.accounts.put(wallet);
  emitWrite();
  return { home, wallet, created: true };
}

async function ledgerNow() {
  const [accounts, transactions, outings] = await Promise.all([db.accounts.toArray(), db.transactions.toArray(), db.outings.toArray()]);
  return { accounts, transactions, outings };
}

function placesOrThrow(accounts: Account[]) {
  const { home, wallet } = cashPlaces(accounts);
  if (!home || !wallet) throw new Error('Add a cash account first');
  return { home, wallet };
}

const OUTING_TABLES = () => [db.outings, db.transactions, db.accounts, db.categories, db.outing_purposes, db.meta];

export async function lastCarried(): Promise<Minor | null> {
  return getMeta<Minor | null>('outing:lastCarried', null);
}

/**
 * Starts a session: one transfer Home → Wallet for `carried` (none for 0, when the wallet already
 * has cash). `purposeId` is why (School, Gym…); its name is saved on the outing too.
 */
export async function startOuting(carried: Minor, note = '', purposeId: string | null = null): Promise<Outing> {
  return db.transaction('rw', OUTING_TABLES(), async () => {
    const l = await ledgerNow();
    const { home, wallet } = placesOrThrow(l.accounts);
    if (activeOuting(l.outings)) throw new Error('You’re already out. End that outing first.');
    const homeBal = balance(home, l.transactions);
    const walletBal = balance(wallet, l.transactions);
    const check = checkStart(carried, homeBal, walletBal);
    if (!check.ok) throw new Error(check.reason === 'more' ? `Only ${formatMoney(homeBal)} is at home` : check.reason);
    const purpose = purposeId ? await db.outing_purposes.get(purposeId) : undefined;
    if (purposeId && (!purpose || purpose.deleted_at)) throw new Error('That purpose was deleted. Pick another.');
    const id = uuid();
    const startedAt = new Date().toISOString();
    let txId: string | null = null;
    if (carried > 0) {
      const tx = (await save('transactions', {
        type: 'transfer', amount_minor: carried, account_id: home.id, to_account_id: wallet.id,
        category_id: null, category_name: null, occurred_on: today(), note: 'Going out', debt_id: null, debt_event: null, outing_id: id,
      } as Partial<Transaction>)) as Transaction;
      txId = tx.id;
    }
    const outing = (await save('outings', {
      id, started_at: startedAt, ended_at: null, status: 'active',
      home_account_id: home.id, wallet_account_id: wallet.id,
      wallet_start_minor: walletBal, carried_minor: carried, returned_minor: 0, kept_minor: 0,
      unaccounted_minor: 0, unaccounted_as: null, start_tx_id: txId, end_tx_id: null, diff_tx_id: null, note: note.trim(),
      // only outings with a purpose carry the keys, so a v1.3.0 server keeps syncing the rest
      ...(purpose ? { purpose_id: purpose.id, purpose_name: purpose.name } : {}),
    } as Partial<Outing>)) as Outing;
    if (carried > 0) await setMeta('outing:lastCarried', carried);
    if (purpose) await setMeta('outing:lastPurpose', purpose.id);
    return outing;
  });
}

/** The "Untracked cash" expense category, created (stable id) or brought back when needed. */
export async function ensureUntrackedCategory(knownId?: string): Promise<Category> {
  // pass the id when inside a Dexie transaction: crypto.subtle there would end it early
  const id = knownId ?? (await stableCategoryId('expense', UNTRACKED));
  const cur = await db.categories.get(id);
  if (cur) {
    if (cur.deleted_at) await restore('categories', [id]);
    return { ...cur, deleted_at: null };
  }
  const named = (await db.categories.toArray()).find((c) => !c.deleted_at && c.type === 'expense' && c.name.trim().toLowerCase() === UNTRACKED.toLowerCase());
  if (named) return named;
  const sort = (await db.categories.toArray()).filter((c) => c.type === 'expense').reduce((m, c) => Math.max(m, c.sort + 1), 0);
  return (await save('categories', { id, name: UNTRACKED, type: 'expense', icon: 'coins', color: PALETTE.gray, sort })) as Category;
}

export interface EndInput {
  /** what's really in the wallet now; null = exactly what was expected */
  counted: Minor | null;
  /** left in the wallet (default 0) */
  keep?: Minor | null;
  /** how a difference is recorded: missing → expense or adjust, extra → income or adjust */
  diffAs?: 'expense' | 'income' | 'adjust';
  /** category for an expense / income difference (default: Untracked cash / Other) */
  categoryId?: string | null;
}

/** Ends the active session. Never drops a difference: it's always written down as something. */
export async function endOuting(outingId: string, input: EndInput): Promise<Outing> {
  const untrackedId = await stableCategoryId('expense', UNTRACKED);
  return db.transaction('rw', OUTING_TABLES(), async () => {
    const o = await db.outings.get(outingId);
    if (!o || o.deleted_at || o.status !== 'active') throw new Error('This outing has already ended');
    const l = await ledgerNow();
    const wallet = l.accounts.find((a) => a.id === o.wallet_account_id && !a.deleted_at);
    const home = l.accounts.find((a) => a.id === o.home_account_id && !a.deleted_at);
    if (!wallet || !home) throw new Error('The cash accounts for this outing were deleted');
    const expected = balance(wallet, l.transactions);
    const plan = endPlan(expected, input.counted, input.keep ?? 0);
    if (plan.error) throw new Error(plan.error);
    const on = today();
    let diffTx: Transaction | null = null;
    let as: Outing['unaccounted_as'] = null;
    if (plan.diff !== 0) {
      const missing = plan.diff > 0;
      as = input.diffAs ?? (missing ? 'expense' : 'adjust');
      if (as === 'adjust') {
        diffTx = (await save('transactions', {
          type: 'adjust', amount_minor: -plan.diff, account_id: wallet.id, to_account_id: null, category_id: null, category_name: null,
          occurred_on: on, note: missing ? 'Untracked cash (outing)' : 'Extra cash found (outing)', debt_id: null, debt_event: null, outing_id: o.id,
        } as Partial<Transaction>)) as Transaction;
      } else {
        const type = missing ? 'expense' : 'income';
        if (as !== type) throw new Error(missing ? 'Missing cash can be an expense or an adjustment' : 'Extra cash can be income or an adjustment');
        let cat = input.categoryId ? await db.categories.get(input.categoryId) : undefined;
        if (!cat || cat.deleted_at || cat.type !== type) {
          cat = missing
            ? await ensureUntrackedCategory(untrackedId)
            : (await db.categories.toArray()).find((c) => !c.deleted_at && c.type === 'income' && c.name === 'Other');
        }
        diffTx = (await save('transactions', {
          type, amount_minor: Math.abs(plan.diff), account_id: wallet.id, to_account_id: null,
          category_id: cat?.id ?? null, category_name: cat?.name ?? (missing ? UNTRACKED : 'Other'),
          occurred_on: on, note: missing ? 'Not logged while out' : 'Extra cash found', debt_id: null, debt_event: null, outing_id: o.id,
        } as Partial<Transaction>)) as Transaction;
      }
    }
    let endTx: Transaction | null = null;
    if (plan.returned > 0) {
      endTx = (await save('transactions', {
        type: 'transfer', amount_minor: plan.returned, account_id: wallet.id, to_account_id: home.id,
        category_id: null, category_name: null, occurred_on: on, note: 'Back home', debt_id: null, debt_event: null, outing_id: o.id,
      } as Partial<Transaction>)) as Transaction;
    }
    const changes: Partial<Outing> = {
      status: 'closed', ended_at: new Date().toISOString(), returned_minor: plan.returned, kept_minor: plan.kept,
      unaccounted_minor: plan.diff, unaccounted_as: as, end_tx_id: endTx?.id ?? null, diff_tx_id: diffTx?.id ?? null,
    };
    await patch('outings', o.id, changes);
    return { ...o, ...changes } as Outing;
  });
}

/** Cancels an accidental session: the top-up goes back home. Only while nothing was logged in it. */
export async function discardOuting(outingId: string): Promise<void> {
  await db.transaction('rw', OUTING_TABLES(), async () => {
    const o = await db.outings.get(outingId);
    if (!o || o.deleted_at || o.status !== 'active') throw new Error('This outing has already ended');
    const l = await ledgerNow();
    if (outingTxs(o, l.transactions).length) throw new Error('This outing has spending in it. End it with “I’m home” instead.');
    if (o.start_tx_id) await softDelete('transactions', [o.start_tx_id]);
    await patch('outings', o.id, { status: 'discarded', ended_at: new Date().toISOString() });
  });
}

/* ---------- deleting safely ---------- */

/**
 * Why deleting these transactions isn't allowed, or null. Cash can't go below zero, so a
 * delete that would leave a Wallet negative is blocked, and an outing's own transfers are
 * managed from the outing.
 */
export async function deleteProblem(ids: string[]): Promise<string | null> {
  const l = await ledgerNow();
  const drop = new Set(ids);
  for (const o of l.outings) {
    if (o.deleted_at || o.status === 'discarded') continue;
    if ((o.start_tx_id && drop.has(o.start_tx_id)) || (o.end_tx_id && drop.has(o.end_tx_id))) {
      return o.status === 'active' ? 'This transfer started your outing. To undo it, discard the outing.' : 'This transfer belongs to an outing, so it stays.';
    }
  }
  const after = l.transactions.filter((t) => !drop.has(t.id));
  for (const a of l.accounts) {
    if (a.deleted_at || a.kind !== 'cash' || a.cash_role !== 'wallet') continue;
    const before = balance(a, l.transactions);
    const b = balance(a, after);
    if (b < 0 && b < before) return `That would leave ${a.name} at ${formatMoney(b)}. Delete the spending from it first, or correct its balance.`;
  }
  return null;
}

/** Soft-deletes transactions after the safety check; throws with a readable message when blocked. */
export async function deleteTransactions(ids: string[]): Promise<void> {
  const problem = await deleteProblem(ids);
  if (problem) throw new Error(problem);
  await softDelete('transactions', ids);
}
