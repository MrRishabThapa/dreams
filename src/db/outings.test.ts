import { beforeEach, describe, expect, it } from 'vitest';
import { db, SYNCED_TABLES } from './db';
import { createAccount, saveTransaction, seedCategories, softDelete } from './repo';
import { deleteProblem, deleteTransactions, discardOuting, endOuting, migrateCashPlaces, startOuting, UNTRACKED, walletIdFor, WALLET_NAME, HOME_NAME } from './outings';
import { balance, monthStats, netWorth } from '../domain/ledger';
import { activeOuting, cashPlaces, outingsInMonth, outingSummary } from '../domain/outings';
import { buildAuditSnapshot } from '../domain/audit';
import { today } from '../domain/dates';
import { toRemote } from '../sync/engine';
import type { Account, Ledger, Outing } from '../domain/types';

const Rs = (n: number) => n * 100;

async function ledger(): Promise<Ledger & { outings: Outing[] }> {
  const [accounts, transactions, debts, outings] = await Promise.all([db.accounts.toArray(), db.transactions.toArray(), db.debts.toArray(), db.outings.toArray()]);
  return { accounts, transactions, debts, outings };
}

async function bal(a: Account) {
  return balance(a, (await db.transactions.toArray()));
}

async function categoryId(name: string, type: 'income' | 'expense' = 'expense') {
  return (await db.categories.toArray()).find((c) => c.name === name && c.type === type)!.id;
}

/** Cash Rs 500 at home, a bank account, split into places. */
async function setup() {
  await seedCategories();
  const cash = await createAccount({ name: 'Cash', kind: 'cash', opening_minor: Rs(500) });
  await createAccount({ name: 'Bank', kind: 'bank', opening_minor: Rs(10_000) });
  const r = (await migrateCashPlaces())!;
  return { cash, home: r.home, wallet: r.wallet! };
}

async function spend(walletId: string, outingId: string, amount: number, cat = 'Food') {
  return saveTransaction({ type: 'expense', amount_minor: Rs(amount), account_id: walletId, category_id: await categoryId(cat), category_name: cat, occurred_on: today(), outing_id: outingId });
}

beforeEach(async () => {
  await Promise.all([...SYNCED_TABLES.map((t) => (db[t] as any).clear()), db.meta.clear()]);
});

describe('cash places migration', () => {
  it('current cash becomes Home, Wallet is created at 0, net worth unchanged; running again changes nothing', async () => {
    await createAccount({ name: 'Cash', kind: 'cash', opening_minor: Rs(500) });
    const before = netWorth(await ledger());
    const r = (await migrateCashPlaces())!;
    expect(r.created).toBe(true);
    expect(r.home.cash_role).toBe('home');
    expect(r.home.name).toBe(HOME_NAME);
    expect(r.wallet!.cash_role).toBe('wallet');
    expect(r.wallet!.name).toBe(WALLET_NAME);
    expect(r.wallet!.opening_minor).toBe(0);
    expect(r.wallet!.id).toBe(await walletIdFor(r.home.id));
    expect(netWorth(await ledger())).toBe(before);
    expect(await bal(r.home)).toBe(Rs(500));

    const snapshot = JSON.stringify(await db.accounts.toArray());
    const again = (await migrateCashPlaces())!;
    expect(again.created).toBe(false);
    expect(JSON.stringify(await db.accounts.toArray())).toBe(snapshot);
    expect((await db.accounts.toArray()).filter((a) => a.kind === 'cash')).toHaveLength(2);
  });

  it('keeps a custom cash name, does nothing without cash, and never brings back a deleted wallet', async () => {
    expect(await migrateCashPlaces()).toBeNull();
    await createAccount({ name: 'Gullak', kind: 'cash', opening_minor: Rs(100) });
    const r = (await migrateCashPlaces())!;
    expect(r.home.name).toBe('Gullak');
    await softDelete('accounts', [r.wallet!.id]);
    const again = (await migrateCashPlaces())!;
    expect(again.wallet).toBeNull();
    expect((await db.accounts.toArray()).filter((a) => a.kind === 'cash')).toHaveLength(2);
  });

  it('two devices migrating the same data make the same Wallet row (stable id, old stamp)', async () => {
    await createAccount({ name: 'Cash', kind: 'cash', opening_minor: Rs(500) });
    const a = (await migrateCashPlaces())!;
    const homeRow = (await db.accounts.get(a.home.id))!;
    await db.accounts.clear();
    await db.accounts.put({ ...homeRow, cash_role: null, name: 'Cash' });
    const b = (await migrateCashPlaces())!;
    expect(b.wallet!.id).toBe(a.wallet!.id);
    expect(b.wallet!.updated_at).toBe(a.wallet!.updated_at);
  });
});

describe('going out', () => {
  it('starting moves exactly the carried amount Home → Wallet as a transfer; net worth unchanged', async () => {
    const { home, wallet } = await setup();
    const before = netWorth(await ledger());
    const o = await startOuting(Rs(150));
    const l = await ledger();
    expect(await bal(home)).toBe(Rs(350));
    expect(await bal(wallet)).toBe(Rs(150));
    expect(netWorth(l)).toBe(before);
    const tx = l.transactions.find((t) => t.id === o.start_tx_id)!;
    expect(tx).toMatchObject({ type: 'transfer', amount_minor: Rs(150), account_id: home.id, to_account_id: wallet.id, outing_id: o.id });
    const s = monthStats(l, today().slice(0, 7));
    expect(s.income).toBe(0);
    expect(s.expenses).toBe(0);
    expect(activeOuting(l.outings)?.id).toBe(o.id);
  });

  it('can’t carry more than is at home, and only one outing can be active', async () => {
    await setup();
    await expect(startOuting(Rs(600))).rejects.toThrow(/Only Rs 500 is at home/);
    await expect(startOuting(0)).rejects.toThrow();
    await startOuting(Rs(100));
    await expect(startOuting(Rs(50))).rejects.toThrow(/already out/);
    expect((await db.outings.toArray()).filter((o) => o.status === 'active')).toHaveLength(1);
  });

  it('spending while out reduces the Wallet and counts in income/expenses/audit exactly once', async () => {
    const { wallet } = await setup();
    const o = await startOuting(Rs(150));
    await spend(wallet.id, o.id, 40);
    await spend(wallet.id, o.id, 30, 'Transport');
    await saveTransaction({ type: 'income', amount_minor: Rs(20), account_id: wallet.id, category_id: await categoryId('Other', 'income'), category_name: 'Other', occurred_on: today(), outing_id: o.id });
    const l = await ledger();
    expect(await bal(wallet)).toBe(Rs(100));
    const s = outingSummary((await db.outings.get(o.id))!, l.transactions);
    expect(s).toMatchObject({ carried: Rs(150), spent: Rs(70), received: Rs(20), expected: Rs(100) });
    const m = monthStats(l, today().slice(0, 7));
    expect(m.expenses).toBe(Rs(70));
    expect(m.income).toBe(Rs(20));
    expect(m.other).toBe(0);
    expect(m.corrections).toBe(0);
  });

  it('ending with the exact amount sends it all home and closes the outing', async () => {
    const { home, wallet } = await setup();
    const o = await startOuting(Rs(150));
    await spend(wallet.id, o.id, 50);
    const done = await endOuting(o.id, { counted: null });
    expect(done).toMatchObject({ status: 'closed', returned_minor: Rs(100), kept_minor: 0, unaccounted_minor: 0, diff_tx_id: null });
    expect(await bal(wallet)).toBe(0);
    expect(await bal(home)).toBe(Rs(450));
    const l = await ledger();
    expect(monthStats(l, today().slice(0, 7)).saved).toBe(-Rs(50));
    expect(activeOuting(l.outings)).toBeUndefined();
    await expect(endOuting(o.id, { counted: null })).rejects.toThrow(/already ended/);
  });

  it('ending with less logs the difference as an “Untracked cash” expense by default', async () => {
    const { home, wallet } = await setup();
    const before = netWorth(await ledger());
    const o = await startOuting(Rs(150));
    await spend(wallet.id, o.id, 50);
    const done = await endOuting(o.id, { counted: Rs(80) });
    expect(done.unaccounted_minor).toBe(Rs(20));
    expect(done.unaccounted_as).toBe('expense');
    const l = await ledger();
    const diff = l.transactions.find((t) => t.id === done.diff_tx_id)!;
    expect(diff).toMatchObject({ type: 'expense', amount_minor: Rs(20), category_name: UNTRACKED, account_id: wallet.id, outing_id: o.id });
    expect(await bal(wallet)).toBe(0);
    expect(await bal(home)).toBe(Rs(430));
    const m = monthStats(l, today().slice(0, 7));
    expect(m.expenses).toBe(Rs(70));
    expect(netWorth(l)).toBe(before - Rs(70));
    // the difference isn't counted as normal spending in the summary
    expect(outingSummary(done, l.transactions).spent).toBe(Rs(50));
  });

  it('ending with less can record an adjustment instead (a correction, not spending)', async () => {
    const { wallet } = await setup();
    const o = await startOuting(Rs(150));
    const done = await endOuting(o.id, { counted: Rs(130), diffAs: 'adjust' });
    const l = await ledger();
    expect(l.transactions.find((t) => t.id === done.diff_tx_id)).toMatchObject({ type: 'adjust', amount_minor: -Rs(20) });
    const m = monthStats(l, today().slice(0, 7));
    expect(m.expenses).toBe(0);
    expect(m.corrections).toBe(-Rs(20));
    expect(m.other).toBe(0);
    expect(await bal(wallet)).toBe(0);
  });

  it('ending with more (extra cash found) offers income or an adjustment', async () => {
    const { home } = await setup();
    const o = await startOuting(Rs(100));
    const asAdjust = await endOuting(o.id, { counted: Rs(110) });
    expect(asAdjust.unaccounted_minor).toBe(-Rs(10));
    expect(asAdjust.unaccounted_as).toBe('adjust');
    expect(await bal(home)).toBe(Rs(510));

    const o2 = await startOuting(Rs(100));
    const asIncome = await endOuting(o2.id, { counted: Rs(105), diffAs: 'income' });
    const l = await ledger();
    expect(l.transactions.find((t) => t.id === asIncome.diff_tx_id)).toMatchObject({ type: 'income', amount_minor: Rs(5), category_name: 'Other' });
    expect(await bal(home)).toBe(Rs(515));
    await expect(endOuting((await startOuting(Rs(10))).id, { counted: Rs(20), diffAs: 'expense' })).rejects.toThrow(/income or an adjustment/);
  });

  it('keep-in-wallet: only the rest goes home, and the next outing starts with it', async () => {
    const { home, wallet } = await setup();
    const o = await startOuting(Rs(150));
    await spend(wallet.id, o.id, 50);
    const done = await endOuting(o.id, { counted: null, keep: Rs(40) });
    expect(done).toMatchObject({ returned_minor: Rs(60), kept_minor: Rs(40) });
    expect(await bal(wallet)).toBe(Rs(40));
    expect(await bal(home)).toBe(Rs(410));
    await expect(endOuting((await startOuting(Rs(10))).id, { counted: Rs(50), keep: Rs(60) })).rejects.toThrow(/keep more/);
    // a fresh outing can top up from 0 because the wallet has cash
    await discardOuting((await db.outings.toArray()).find((x) => x.status === 'active')!.id);
    const next = await startOuting(0);
    expect(next.wallet_start_minor).toBe(Rs(40));
    expect(next.start_tx_id).toBeNull();
    const s = outingSummary(next, (await ledger()).transactions);
    expect(s.expected).toBe(Rs(40));
  });

  it('discarding an accidental outing reverses the transfer; not allowed once something was spent', async () => {
    const { home, wallet } = await setup();
    const before = netWorth(await ledger());
    const o = await startOuting(Rs(200));
    await discardOuting(o.id);
    expect(await bal(home)).toBe(Rs(500));
    expect(await bal(wallet)).toBe(0);
    expect((await db.outings.get(o.id))!.status).toBe('discarded');
    expect(netWorth(await ledger())).toBe(before);

    const o2 = await startOuting(Rs(100));
    await spend(wallet.id, o2.id, 10);
    await expect(discardOuting(o2.id)).rejects.toThrow(/spending/);
  });

  it('blocks deletes that would leave the Wallet negative, and an outing’s own transfers', async () => {
    const { wallet } = await setup();
    const o = await startOuting(Rs(100));
    const food = await spend(wallet.id, o.id, 80);
    expect(await deleteProblem([o.start_tx_id!])).toMatch(/discard the outing/);
    const gift = await saveTransaction({ type: 'income', amount_minor: Rs(50), account_id: wallet.id, category_id: null, category_name: 'Other', occurred_on: today(), outing_id: o.id });
    await spend(wallet.id, o.id, 60);
    // wallet: 100 + 50 − 80 − 60 = 10; deleting the 50 income would make it −40
    await expect(deleteTransactions([gift.id])).rejects.toThrow(/Cash in wallet at −Rs 40/);
    // deleting an expense is fine, and the expected balance follows it
    await deleteTransactions([food.id]);
    const s = outingSummary((await db.outings.get(o.id))!, (await ledger()).transactions);
    expect(s.spent).toBe(Rs(60));
    expect(s.expected).toBe(Rs(90));
    expect(await bal(wallet)).toBe(Rs(90));
  });

  it('editing an outing expense recomputes the expected balance; ending uses the live wallet', async () => {
    const { wallet } = await setup();
    const o = await startOuting(Rs(150));
    const t = await spend(wallet.id, o.id, 40);
    await saveTransaction({ ...t, amount_minor: Rs(55), to_account_id: null });
    const l = await ledger();
    expect((await db.transactions.get(t.id))!.outing_id).toBe(o.id);
    expect(outingSummary((await db.outings.get(o.id))!, l.transactions).expected).toBe(Rs(95));
    const done = await endOuting(o.id, { counted: Rs(95) });
    expect(done.unaccounted_minor).toBe(0);
  });

  it('the monthly audit balances and shows outings as their own section without double counting', async () => {
    const { wallet } = await setup();
    const o = await startOuting(Rs(150));
    await spend(wallet.id, o.id, 50);
    await endOuting(o.id, { counted: Rs(90) }); // Rs 10 untracked
    const l = await ledger();
    const m = today().slice(0, 7);
    const s = monthStats(l, m);
    expect(s.netWorthChange).toBe(s.income - s.expenses + s.investmentGainLoss + s.corrections);
    expect(s.other).toBe(0);
    expect(s.expenses).toBe(Rs(60));
    const om = outingsInMonth(l.outings, l.transactions, m);
    expect(om).toEqual({ count: 1, spent: Rs(50), received: 0, unaccounted: Rs(10) });
    const snap = buildAuditSnapshot({ ledger: l, categories: await db.categories.toArray(), dreamEntries: [], month: m, savingsTarget: null, symbol: 'Rs', outings: l.outings });
    expect(snap.outings).toEqual(om);
    expect(snap.stats.expenses).toBe(Rs(60));
  });

  it('Home cash card numbers: Home and Wallet balances follow each step', async () => {
    const { wallet } = await setup();
    const show = async () => {
      const l = await ledger();
      const p = cashPlaces(l.accounts);
      return [balance(p.home!, l.transactions), balance(p.wallet!, l.transactions)];
    };
    expect(await show()).toEqual([Rs(500), 0]);
    const o = await startOuting(Rs(200));
    expect(await show()).toEqual([Rs(300), Rs(200)]);
    await spend(wallet.id, o.id, 75);
    expect(await show()).toEqual([Rs(300), Rs(125)]);
    await endOuting(o.id, { counted: null, keep: Rs(25) });
    expect(await show()).toEqual([Rs(400), Rs(25)]);
  });

  it('the sync payload carries outings and outing_id; untagged transactions don’t carry the key', async () => {
    const { wallet } = await setup();
    const plain = await saveTransaction({ type: 'expense', amount_minor: Rs(5), account_id: wallet.id, occurred_on: today() });
    const o = await startOuting(Rs(100));
    const tagged = await spend(wallet.id, o.id, 10);
    expect(SYNCED_TABLES).toContain('outings');
    const dirtyOutings = await db.outings.where('dirty').equals(1).toArray();
    expect(dirtyOutings.map((x) => x.id)).toEqual([o.id]);
    const payload = toRemote(dirtyOutings[0] as unknown as Record<string, unknown>);
    expect(payload).toMatchObject({ id: o.id, status: 'active', carried_minor: Rs(100), wallet_account_id: wallet.id });
    expect(payload).not.toHaveProperty('dirty');
    expect(toRemote((await db.transactions.get(tagged.id)) as unknown as Record<string, unknown>).outing_id).toBe(o.id);
    expect(toRemote((await db.transactions.get(plain.id)) as unknown as Record<string, unknown>)).not.toHaveProperty('outing_id');
    const accounts = (await db.accounts.where('dirty').equals(1).toArray()).map((a) => toRemote(a as unknown as Record<string, unknown>));
    expect(accounts.filter((a) => a.cash_role).map((a) => a.cash_role).sort()).toEqual(['home', 'wallet']);
  });
});
