import { beforeEach, describe, expect, it } from 'vitest';
import { db, SYNCED_TABLES } from './db';
import { correctBalance, createAccount, createDebt, recordPayment, saveTransaction, seedCategories } from './repo';
import { deleteTransactions, endOuting, migrateCashPlaces, startOuting } from './outings';
import { importRows } from './imports';
import { recordChanges, undoChanges } from './undo';
import { getConfirmPrefs, setConfirmOn, setLargeLimit } from './confirmPrefs';
import {
  DEFAULT_CONFIRM_PREFS, entryAmounts, importTotals, largeAmount, median, negativeWarnings, rebalancePlan, txPreview, withDefaults,
} from '../domain/confirm';
import { balance, monthStats, netWorth } from '../domain/ledger';
import { buildAuditSnapshot } from '../domain/audit';
import { formatMoney } from '../domain/money';
import { today } from '../domain/dates';
import { toRemote } from '../sync/engine';
import type { Account } from '../domain/types';

const Rs = (n: number) => n * 100;
const fmt = (v: number) => formatMoney(v);

async function snapshotAll() {
  const out: Record<string, unknown[]> = {};
  for (const t of SYNCED_TABLES) {
    const rows = (await (db[t] as any).toArray()) as Record<string, unknown>[];
    out[t] = rows.map(({ updated_at: _u, dirty: _d, ...r }) => r).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  }
  return out;
}

async function ledger() {
  const [accounts, transactions, debts] = await Promise.all([db.accounts.toArray(), db.transactions.toArray(), db.debts.toArray()]);
  return { accounts, transactions, debts };
}

const bal = async (a: Account) => balance(a, await db.transactions.toArray());

let bank: Account;
let food: { id: string; name: string };

beforeEach(async () => {
  await Promise.all([...SYNCED_TABLES.map((t) => (db[t] as any).clear()), db.meta.clear()]);
  await seedCategories();
  bank = await createAccount({ name: 'Bank', kind: 'bank', opening_minor: Rs(1000) });
  const c = (await db.categories.toArray()).find((x) => x.name === 'Food' && x.type === 'expense')!;
  food = { id: c.id, name: c.name };
});

describe('preview math', () => {
  it('a new expense: balance before → after and the net worth effect', async () => {
    const l = await ledger();
    const p = txPreview(l.accounts, l.transactions, undefined, { type: 'expense', amount_minor: Rs(250), account_id: bank.id, to_account_id: null });
    expect(p.changes).toEqual([{ account: expect.objectContaining({ id: bank.id }), before: Rs(1000), after: Rs(750) }]);
    expect(p.netWorthDelta).toBe(-Rs(250));
    await saveTransaction({ type: 'expense', amount_minor: Rs(250), account_id: bank.id, category_id: food.id, category_name: food.name, occurred_on: today() });
    expect(await bal(bank)).toBe(p.changes[0].after);
  });

  it('an edit replaces the old effect; a transfer moves money but not net worth; a delete reverses it', async () => {
    const cash = await createAccount({ name: 'Cash', kind: 'cash', opening_minor: 0 });
    const t = await saveTransaction({ type: 'expense', amount_minor: Rs(100), account_id: bank.id, category_id: food.id, category_name: food.name, occurred_on: today() });
    let l = await ledger();
    const edit = txPreview(l.accounts, l.transactions, t, { type: 'expense', amount_minor: Rs(40), account_id: bank.id, to_account_id: null });
    expect(edit.changes[0]).toMatchObject({ before: Rs(900), after: Rs(960) });
    const tr = txPreview(l.accounts, l.transactions, undefined, { type: 'transfer', amount_minor: Rs(300), account_id: bank.id, to_account_id: cash.id });
    expect(tr.changes.map((c) => [c.account.name, c.before, c.after])).toEqual([['Bank', Rs(900), Rs(600)], ['Cash', 0, Rs(300)]]);
    expect(tr.netWorthDelta).toBe(0);
    const del = txPreview(l.accounts, l.transactions, t, undefined);
    expect(del.changes[0]).toMatchObject({ before: Rs(900), after: Rs(1000) });
    await deleteTransactions([t.id]);
    l = await ledger();
    expect(await bal(bank)).toBe(del.changes[0].after);
  });

  it('warns when an account would go below zero, only when it goes down', async () => {
    const l = await ledger();
    const p = txPreview(l.accounts, l.transactions, undefined, { type: 'expense', amount_minor: Rs(1200), account_id: bank.id, to_account_id: null });
    expect(negativeWarnings(p.changes, fmt)).toEqual(['This leaves Bank at −Rs 200.']);
    const up = txPreview(l.accounts, l.transactions, undefined, { type: 'income', amount_minor: Rs(1), account_id: bank.id, to_account_id: null });
    expect(negativeWarnings(up.changes, fmt)).toEqual([]);
  });

  it('large amounts: over the limit, or 10× the median of his entries (with enough history)', () => {
    const prefs = DEFAULT_CONFIRM_PREFS;
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(3);
    expect(median([])).toBeNull();
    const hist = [Rs(100), Rs(120), Rs(80), Rs(200), Rs(90)];
    expect(largeAmount(Rs(50_001), [], prefs, fmt)).toMatch(/more than Rs 50,000/);
    expect(largeAmount(Rs(50_000), [], prefs, fmt)).toBeNull();
    expect(largeAmount(Rs(1001), hist, prefs, fmt)).toMatch(/about 10× your usual entry \(Rs 100\)/);
    expect(largeAmount(Rs(1000), hist, prefs, fmt)).toBeNull();
    expect(largeAmount(Rs(5000), hist.slice(0, 4), prefs, fmt)).toBeNull();
    expect(largeAmount(Rs(600), hist, { ...prefs, largeLimit: Rs(500) }, fmt)).toMatch(/more than Rs 500/);
  });

  it('his usual entries leave out debts, transfers, corrections and deleted rows', async () => {
    await saveTransaction({ type: 'expense', amount_minor: Rs(10), account_id: bank.id, category_id: food.id, category_name: food.name, occurred_on: today() });
    await correctBalance(bank.id, Rs(990), Rs(5000));
    await createDebt({ person: 'Ram', direction: 'owe', amount_minor: Rs(900), opened_on: today(), cashAccountId: bank.id });
    expect(entryAmounts(await db.transactions.toArray())).toEqual([Rs(10)]);
  });

  it('rebalance preview equals what gets written', async () => {
    for (const target of [Rs(1250), Rs(800), Rs(1000)]) {
      const current = await bal(bank);
      const plan = rebalancePlan(current, target, 'bank');
      const before = netWorth(await ledger());
      const t = await correctBalance(bank.id, current, target);
      expect(await bal(bank)).toBe(target);
      expect(netWorth(await ledger()) - before).toBe(plan.netWorthDelta);
      if (plan.recordedAs === 'nothing') expect(t).toBeNull();
      else expect(t).toMatchObject({ type: 'adjust', amount_minor: plan.diff });
    }
    expect(rebalancePlan(Rs(100), Rs(150), 'investment').recordedAs).toBe('gain');
    expect(rebalancePlan(Rs(100), Rs(50), 'investment').recordedAs).toBe('loss');
    expect(rebalancePlan(Rs(100), Rs(50), 'cash').recordedAs).toBe('correction');
  });

  it('import totals match what importRows writes (duplicates and unticked rows skipped)', async () => {
    const rows = [
      { include: true, duplicate: false, error: null, type: 'expense' as const, amount_minor: Rs(50), date: today(), description: 'Tea', ref: 'a', balance_minor: null, line: 1, key: 'a', categoryId: null },
      { include: true, duplicate: false, error: null, type: 'income' as const, amount_minor: Rs(500), date: today(), description: 'Salary', ref: 'b', balance_minor: null, line: 2, key: 'b', categoryId: null },
      { include: true, duplicate: true, error: null, type: 'expense' as const, amount_minor: Rs(70), date: today(), description: 'Dup', ref: 'c', balance_minor: null, line: 3, key: 'c', categoryId: null },
      { include: false, duplicate: false, error: null, type: 'expense' as const, amount_minor: Rs(9), date: today(), description: 'Off', ref: 'd', balance_minor: null, line: 4, key: 'd', categoryId: null },
    ];
    const t = importTotals(rows);
    expect(t).toEqual({ count: 2, totalIn: Rs(500), totalOut: Rs(50), duplicates: 1, skipped: 1 });
    const r = await importRows(bank.id, rows as any, await db.categories.toArray());
    expect(r.added).toBe(t.count);
    expect(await bal(bank)).toBe(Rs(1000) + t.totalIn - t.totalOut);
  });
});

describe('nothing is written before Confirm', () => {
  it('building a preview (what the review sheet does) leaves the database untouched', async () => {
    const before = JSON.stringify(await snapshotAll());
    const l = await ledger();
    txPreview(l.accounts, l.transactions, undefined, { type: 'expense', amount_minor: Rs(250), account_id: bank.id, to_account_id: null });
    rebalancePlan(await bal(bank), Rs(5), 'bank');
    expect(JSON.stringify(await snapshotAll())).toBe(before);
  });
});

describe('undo', () => {
  it('a new expense: undo soft-deletes it, balances and the audit go back, and it syncs as a delete', async () => {
    const before = await bal(bank);
    const { result: t, undo } = await recordChanges(() =>
      saveTransaction({ type: 'expense', amount_minor: Rs(250), account_id: bank.id, category_id: food.id, category_name: food.name, occurred_on: today() }),
    );
    expect(undo.changes.map((c) => [c.table, c.id, c.before])).toEqual([['transactions', t.id, null]]);
    await undoChanges(undo);
    const row = (await db.transactions.get(t.id))!;
    expect(row.deleted_at).not.toBeNull();
    expect(row.dirty).toBe(1);
    expect(row.updated_at > t.updated_at).toBe(true);
    expect(await bal(bank)).toBe(before);
    expect(monthStats(await ledger(), today().slice(0, 7)).expenses).toBe(0);
    expect(toRemote(row as any)).toMatchObject({ id: t.id, deleted_at: row.deleted_at });
  });

  it('an edit: undo puts the old values back exactly (newer stamp, dirty)', async () => {
    const t = await saveTransaction({ type: 'expense', amount_minor: Rs(100), account_id: bank.id, category_id: food.id, category_name: food.name, occurred_on: today(), note: 'lunch' });
    await db.transactions.update(t.id, { dirty: 0 });
    const { undo } = await recordChanges(() => saveTransaction({ id: t.id, type: 'income', amount_minor: Rs(7), account_id: bank.id, occurred_on: '2026-01-01', note: 'oops' }));
    await undoChanges(undo);
    const row = (await db.transactions.get(t.id))!;
    const { updated_at: _a, dirty: _b, ...want } = { ...t };
    const { updated_at: ua, dirty, ...got } = row;
    expect(got).toEqual(want);
    expect(dirty).toBe(1);
    expect(ua > t.updated_at).toBe(true);
  });

  it('a rebalance, a debt with cash, a payment, a delete and an import each reverse exactly', async () => {
    const start = JSON.stringify(await snapshotAll());
    const steps: (() => Promise<unknown>)[] = [
      () => correctBalance(bank.id, Rs(1000), Rs(1234)),
      () => createDebt({ person: 'Sita', direction: 'owed', amount_minor: Rs(300), opened_on: today(), cashAccountId: bank.id }),
      async () => {
        const d = (await db.debts.toArray())[0];
        return recordPayment(d, { amount_minor: Rs(100), account_id: bank.id, occurred_on: today() });
      },
      async () => {
        const t = (await db.transactions.toArray()).find((x) => x.type === 'adjust')!;
        return deleteTransactions([t.id]);
      },
      () =>
        importRows(bank.id, [{ include: true, duplicate: false, error: null, type: 'expense', amount_minor: Rs(5), date: today(), description: 'X', ref: 'x', balance_minor: null, line: 1, key: 'x', categoryId: null }] as any, []),
    ];
    const tokens = [];
    const states = [start];
    for (const s of steps) {
      tokens.push((await recordChanges(s)).undo);
      states.push(JSON.stringify(await snapshotAll()));
    }
    // undo newest first: after each, the data is back to the state before that step
    // (created rows stay as soft-deleted tombstones, so compare live rows only)
    const live = (json: string) => {
      const o = JSON.parse(json) as Record<string, Record<string, unknown>[]>;
      for (const k of Object.keys(o)) o[k] = o[k].filter((r) => !r.deleted_at);
      return JSON.stringify(o);
    };
    for (let i = tokens.length - 1; i >= 0; i--) {
      await undoChanges(tokens[i]);
      expect(live(JSON.stringify(await snapshotAll()))).toBe(live(states[i]));
    }
    expect(await bal(bank)).toBe(Rs(1000));
  });

  it('an outing start and end each undo exactly; the audit identity still balances', async () => {
    await createAccount({ name: 'Cash', kind: 'cash', opening_minor: Rs(500) });
    const { home, wallet } = (await migrateCashPlaces()) as { home: Account; wallet: Account };
    const { result: o, undo: undoStart } = await recordChanges(() => startOuting(Rs(200)));
    await saveTransaction({ type: 'expense', amount_minor: Rs(30), account_id: wallet.id, category_id: food.id, category_name: food.name, occurred_on: today(), outing_id: o.id });
    const { undo: undoEnd } = await recordChanges(() => endOuting(o.id, { counted: Rs(150) }));
    expect(await bal(home)).toBe(Rs(450));
    await undoChanges(undoEnd);
    expect((await db.outings.get(o.id))!.status).toBe('active');
    expect(await bal(wallet)).toBe(Rs(170));
    expect(await bal(home)).toBe(Rs(300));

    const accounts = await db.accounts.toArray();
    const txs = await db.transactions.toArray();
    const snap = buildAuditSnapshot({ ledger: { accounts, transactions: txs, debts: [] }, categories: await db.categories.toArray(), dreamEntries: [], month: today().slice(0, 7), savingsTarget: null, symbol: 'Rs' });
    const s = snap.stats;
    expect(s.netWorthEnd - s.netWorthStart).toBe(s.income - s.expenses + s.investmentGainLoss + s.corrections + s.other);

    await deleteTransactions((await db.transactions.toArray()).filter((t) => t.type === 'expense').map((t) => t.id));
    await undoChanges(undoStart);
    expect((await db.outings.get(o.id))!.deleted_at).not.toBeNull();
    expect(await bal(home)).toBe(Rs(500));
    expect(await bal(wallet)).toBe(0);
  });

  it('a row pulled by sync in the middle is never undone', async () => {
    const { undo } = await recordChanges(async () => {
      await db.accounts.put({ ...bank, name: 'From server', updated_at: new Date(Date.now() + 5).toISOString(), dirty: 0 });
      return saveTransaction({ type: 'expense', amount_minor: Rs(1), account_id: bank.id, category_id: food.id, category_name: food.name, occurred_on: today() });
    });
    expect(undo.changes.map((c) => c.table)).toEqual(['transactions']);
    await undoChanges(undo);
    expect((await db.accounts.get(bank.id))!.name).toBe('From server');
  });
});

describe('confirmation settings', () => {
  it('all on by default; per-type toggles and the large-amount limit are kept', async () => {
    expect(await getConfirmPrefs()).toEqual(DEFAULT_CONFIRM_PREFS);
    await setConfirmOn('expense', false);
    await setLargeLimit(Rs(20_000));
    const p = await getConfirmPrefs();
    expect(p.on.expense).toBe(false);
    expect(p.on.delete).toBe(true);
    expect(p.largeLimit).toBe(Rs(20_000));
    await expect(setLargeLimit(0)).rejects.toThrow();
    expect(withDefaults({ on: { income: false } as any }).on.import).toBe(true);
  });
});
