import { beforeEach, describe, expect, it } from 'vitest';
import { db, SYNCED_TABLES } from './db';
import { createAccount, saveTransaction, seedCategories } from './repo';
import { endOuting, migrateCashPlaces, startOuting } from './outings';
import {
  createPurpose, lastPurposeId, movePurpose, purposeIdFor, PURPOSES_STAMP, seedPurposes, setOutingPurpose, setPurposeArchived, updatePurpose,
} from './purposes';
import { filterByPurpose, livePurposes, NO_PURPOSE, purposeOf, purposeTotals } from '../domain/purposes';
import { outingHistory, outingsInMonth, outingSummary } from '../domain/outings';
import { buildAuditSnapshot } from '../domain/audit';
import { today } from '../domain/dates';
import { toRemote } from '../sync/engine';
import { DEFAULT_PURPOSES } from '../lib/catalog';

const Rs = (n: number) => n * 100;

async function setup() {
  await seedCategories();
  await createAccount({ name: 'Cash', kind: 'cash', opening_minor: Rs(5000) });
  const r = (await migrateCashPlaces())!;
  await seedPurposes();
  return { home: r.home, wallet: r.wallet! };
}

async function pid(name: string) {
  return (await db.outing_purposes.toArray()).find((p) => p.name === name)!.id;
}

async function food() {
  return (await db.categories.toArray()).find((c) => c.name === 'Food' && c.type === 'expense')!;
}

/** one closed outing: carry, spend each amount, come home with `counted` (null = exact) */
async function trip(purpose: string | null, carry: number, spends: number[], counted: number | null = null) {
  const { wallet } = (await db.accounts.toArray()).reduce((m, a) => (a.cash_role === 'wallet' ? { wallet: a } : m), {} as { wallet: { id: string } });
  const o = await startOuting(Rs(carry), '', purpose ? await pid(purpose) : null);
  const c = await food();
  for (const s of spends) {
    await saveTransaction({ type: 'expense', amount_minor: Rs(s), account_id: wallet.id, category_id: c.id, category_name: c.name, occurred_on: today(), outing_id: o.id });
  }
  return endOuting(o.id, { counted: counted === null ? null : Rs(counted) });
}

const all = async () => ({
  outings: await db.outings.toArray(),
  txs: await db.transactions.toArray(),
  purposes: await db.outing_purposes.toArray(),
});

beforeEach(async () => {
  await Promise.all([...SYNCED_TABLES.map((t) => (db[t] as any).clear()), db.meta.clear()]);
});

describe('purpose defaults', () => {
  it('seeds every default once with stable ids and the old stamp; running again changes nothing', async () => {
    const rows = await seedPurposes();
    expect(rows.map((p) => p.name)).toEqual(DEFAULT_PURPOSES.map((p) => p.name));
    expect(rows.map((p) => p.sort_order)).toEqual(DEFAULT_PURPOSES.map((_, i) => i));
    for (const p of rows) {
      expect(p.id).toBe(await purposeIdFor(p.name));
      expect(p.updated_at).toBe(PURPOSES_STAMP);
      expect(p.dirty).toBe(1);
    }
    const snap = JSON.stringify(await db.outing_purposes.toArray());
    expect(await seedPurposes()).toEqual([]);
    expect(JSON.stringify(await db.outing_purposes.toArray())).toBe(snap);
  });

  it('two devices seeding make identical rows, so sync never duplicates them', async () => {
    const a = JSON.stringify(await seedPurposes());
    await db.outing_purposes.clear();
    expect(JSON.stringify(await seedPurposes())).toBe(a);
  });

  it('never overwrites his edits: a renamed, archived or deleted default is not added back', async () => {
    await seedPurposes();
    const school = await pid('School');
    await updatePurpose(school, { name: 'Uni', icon: 'book-open', color: '#000000' });
    await setPurposeArchived(await pid('Gym'), true);
    await db.outing_purposes.update(await pid('Travel'), { deleted_at: new Date().toISOString() });
    await seedPurposes();
    const list = await db.outing_purposes.toArray();
    expect(list).toHaveLength(DEFAULT_PURPOSES.length);
    expect(list.find((p) => p.id === school)).toMatchObject({ name: 'Uni', icon: 'book-open' });
    expect(list.filter((p) => p.name === 'School')).toHaveLength(0);
  });

  it('a purpose he made with a default’s name (or alias) stops that default from being added', async () => {
    await createPurpose({ name: 'college', icon: 'school', color: '#5856D6' });
    await createPurpose({ name: 'Eating out', icon: 'utensils', color: '#FF3B30' });
    await seedPurposes();
    const names = livePurposes(await db.outing_purposes.toArray()).map((p) => p.name);
    expect(names).not.toContain('School');
    expect(names).not.toContain('Food');
    expect(names.slice(0, 2)).toEqual(['college', 'Eating out']);
  });
});

describe('custom purposes', () => {
  it('create, rename, recolour, reorder and archive; names stay unique', async () => {
    await seedPurposes();
    const p = await createPurpose({ name: 'Temple', icon: 'landmark', color: '#FF9500' });
    expect(livePurposes(await db.outing_purposes.toArray()).at(-1)!.id).toBe(p.id);
    await expect(createPurpose({ name: ' temple ', icon: 'star', color: '#000' })).rejects.toThrow(/already/);
    await expect(createPurpose({ name: '  ', icon: 'star', color: '#000' })).rejects.toThrow(/name/);
    await updatePurpose(p.id, { name: 'Mandir', icon: 'star', color: '#34C759' });
    expect(await db.outing_purposes.get(p.id)).toMatchObject({ name: 'Mandir', icon: 'star', color: '#34C759', dirty: 1 });
    await movePurpose(p.id, -1);
    const order = livePurposes(await db.outing_purposes.toArray()).map((x) => x.name);
    expect(order.at(-2)).toBe('Mandir');
    expect(order.at(-1)).toBe('Other');
    await setPurposeArchived(p.id, true);
    expect(livePurposes(await db.outing_purposes.toArray()).map((x) => x.id)).not.toContain(p.id);
    expect(livePurposes(await db.outing_purposes.toArray(), true).map((x) => x.id)).toContain(p.id);
  });

  it('the last live purpose can’t be archived', async () => {
    const p = await createPurpose({ name: 'Only', icon: 'star', color: '#000' });
    await expect(setPurposeArchived(p.id, true)).rejects.toThrow(/at least one/);
  });
});

describe('purpose on an outing', () => {
  it('is saved with its name, remembered as last used, and survives archive, rename and delete', async () => {
    await setup();
    const school = await pid('School');
    const o = await startOuting(Rs(100), 'Library', school);
    expect(o).toMatchObject({ purpose_id: school, purpose_name: 'School', note: 'Library' });
    expect(await lastPurposeId()).toBe(school);
    const byId = async () => new Map((await db.outing_purposes.toArray()).map((p) => [p.id, p]));

    await setPurposeArchived(school, true);
    expect(purposeOf((await db.outings.get(o.id))!, await byId())).toMatchObject({ key: school, name: 'School', icon: 'school' });
    expect(await lastPurposeId()).toBeNull();

    await updatePurpose(school, { name: 'College', icon: 'school', color: '#5856D6' });
    expect(purposeOf((await db.outings.get(o.id))!, await byId())!.name).toBe('College');

    await db.outing_purposes.delete(school);
    expect(purposeOf((await db.outings.get(o.id))!, await byId())).toMatchObject({ key: school, name: 'School' });
  });

  it('can be changed while out and after coming home', async () => {
    await setup();
    const o = await startOuting(Rs(100), '', await pid('Gym'));
    await setOutingPurpose(o.id, await pid('Friends'));
    expect(await db.outings.get(o.id)).toMatchObject({ purpose_name: 'Friends', dirty: 1 });
    expect(await lastPurposeId()).toBe(await pid('Friends'));
    await endOuting(o.id, { counted: null });
    await setOutingPurpose(o.id, await pid('Family'));
    expect((await db.outings.get(o.id))!.purpose_name).toBe('Family');
    await setOutingPurpose(o.id, null);
    expect(await db.outings.get(o.id)).toMatchObject({ purpose_id: null, purpose_name: null });
  });

  it('an outing without a purpose writes no purpose keys (a v1.3.0 server keeps syncing it)', async () => {
    await setup();
    const o = await startOuting(Rs(100));
    expect('purpose_id' in (await db.outings.get(o.id))!).toBe(false);
  });
});

describe('purpose insights', () => {
  it('per-purpose totals and the filter match the transactions', async () => {
    await setup();
    await trip('School', 300, [50, 30]);
    await trip('School', 200, [20], 170); // Rs 10 untracked
    await trip('Gym', 100, [40]);
    await trip(null, 100, [5]);
    const { outings, txs, purposes } = await all();
    const byId = new Map(purposes.map((p) => [p.id, p]));
    const closed = outingHistory(outings);
    const totals = purposeTotals(closed, txs, byId);
    const school = totals.find((t) => t.name === 'School')!;
    expect(school).toMatchObject({ trips: 2, spent: Rs(100), untracked: Rs(10), avgPerTrip: Rs(50) });
    expect(totals.find((t) => t.name === 'Gym')).toMatchObject({ trips: 1, spent: Rs(40), avgPerTrip: Rs(40), untracked: 0 });
    expect(totals.find((t) => t.key === NO_PURPOSE)).toMatchObject({ trips: 1, spent: Rs(5) });
    expect(totals[0].name).toBe('School');

    // "spent" is what was logged while out; the untracked difference is counted separately
    const schoolOnly = filterByPurpose(closed, await pid('School'));
    expect(schoolOnly).toHaveLength(2);
    const fromTxs = txs.filter((t) => !t.deleted_at && t.type === 'expense' && schoolOnly.some((o) => o.id === t.outing_id && o.diff_tx_id !== t.id));
    expect(fromTxs.reduce((s, t) => s + t.amount_minor, 0)).toBe(school.spent);
    expect(filterByPurpose(closed, 'all')).toHaveLength(4);
    expect(filterByPurpose(closed, NO_PURPOSE)).toHaveLength(1);
    expect(totals.reduce((s, t) => s + t.spent, 0)).toBe(closed.reduce((s, o) => s + outingSummary(o, txs).spent, 0));
  });

  it('the audit breakdown sums to the Going out total and its trip count', async () => {
    await setup();
    await trip('School', 300, [50, 30]);
    await trip('Friends', 500, [200]);
    await trip('School', 100, [10]);
    const { outings, txs, purposes } = await all();
    const m = today().slice(0, 7);
    const month = outingsInMonth(outings, txs, m, purposes);
    expect(month.byPurpose).toEqual([
      { name: 'Friends', count: 1, spent: Rs(200) },
      { name: 'School', count: 2, spent: Rs(90) },
    ]);
    expect(month.byPurpose!.reduce((s, p) => s + p.spent, 0)).toBe(month.spent);
    expect(month.byPurpose!.reduce((s, p) => s + p.count, 0)).toBe(month.count);

    const accounts = await db.accounts.toArray();
    const snap = buildAuditSnapshot({
      ledger: { accounts, transactions: txs, debts: [] }, categories: await db.categories.toArray(), dreamEntries: [], month: m,
      savingsTarget: null, symbol: 'Rs', outings, purposes,
    });
    expect(snap.outings!.byPurpose).toEqual(month.byPurpose);
    // the identity still balances: Going out is display only
    expect(snap.stats.expenses).toBe(Rs(290));
  });
});

describe('purpose sync payload', () => {
  it('outing_purposes rows and the new outing columns go up as they are', async () => {
    await setup();
    const o = await startOuting(Rs(100), '', await pid('Work'));
    const row = toRemote((await db.outings.get(o.id)) as unknown as Record<string, unknown>);
    expect(row).toMatchObject({ purpose_id: await pid('Work'), purpose_name: 'Work' });
    expect('dirty' in row).toBe(false);
    const p = toRemote((await db.outing_purposes.get(await pid('Work'))) as unknown as Record<string, unknown>);
    expect(Object.keys(p).sort()).toEqual(['archived', 'color', 'created_at', 'deleted_at', 'icon', 'id', 'name', 'sort_order', 'updated_at']);
  });
});
