import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, SYNCED_TABLES } from './db';
import { ensureSyncSlots, getSyncCursor, pendingChanges, setSyncCursor } from './sync';
import { addDreamMoney, createAccount, createDebt, createDream, ensureSettings, saveTransaction, seedCategories, softDelete } from './repo';
import { restoreBackup, buildBackup } from './backup';
import { demoYear } from '../../scripts/demo-year.mjs';
import { setAutoLock, setFaceId, setPin } from '../lib/lock';
import { toRemote } from '../sync/engine';
import { NEWER_COLUMNS, schemaFixSQL } from '../sync/schema';
import { endOuting, migrateCashPlaces, startOuting } from './outings';

// v4 from crypto.randomUUID(); v5-shaped stable ids for default categories
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[45][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sql = readFileSync(new URL('../../supabase/schema.sql', import.meta.url), 'utf8');

/** Column names per table, parsed from supabase/schema.sql. */
function schemaColumns(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of sql.matchAll(/create table public\.(\w+) \(([\s\S]*?)\n\);/g)) {
    out[m[1]] = m[2]
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('unique'))
      .flatMap((l) => l.replace(/,$/, '').split(/,\s*(?=[a-z_]+ (?:text|uuid))/))
      .map((l) => l.split(/\s+/)[0]);
  }
  return out;
}

/** the user_settings columns the app writes: schema.sql minus server-only ones */
const cols = (t: string[]) => schemaColumns()[t[0]].filter((c) => !['user_id', 'server_modified_at', 'display_name'].includes(c)).sort();

beforeEach(async () => {
  await Promise.all([...SYNCED_TABLES.map((t) => (db[t] as any).clear()), db.meta.clear()]);
});

describe('sync readiness (no network)', () => {
  it('schema.sql has a table for every synced table, with RLS, the touch trigger and soft delete', () => {
    const cols = schemaColumns();
    expect(Object.keys(cols).sort()).toEqual([...SYNCED_TABLES].sort());
    for (const t of SYNCED_TABLES) {
      for (const c of ['id', 'user_id', 'created_at', 'updated_at', 'deleted_at', 'server_modified_at']) expect(cols[t], `${t}.${c}`).toContain(c);
    }
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('new.updated_at < old.updated_at');
    expect(sql).not.toMatch(/service_role/);
  });

  it('every field the app stores has a column in schema.sql (except the local dirty flag)', async () => {
    await restoreBackup(demoYear('2026-11-25').backup);
    const cols = schemaColumns();
    const b = await buildBackup();
    for (const t of SYNCED_TABLES) {
      for (const row of b.tables[t]) for (const k of Object.keys(row)) expect(cols[t], `${t}.${k} missing in schema.sql`).toContain(k);
    }
  });

  it('every field an outing writes (outing, tagged transactions, cash places) has a column in schema.sql', async () => {
    await createAccount({ name: 'Cash', kind: 'cash', opening_minor: 50_000 });
    await migrateCashPlaces();
    const o = await startOuting(15_000);
    await endOuting(o.id, { counted: 10_000, keep: 2_000 });
    const cols = schemaColumns();
    const b = await buildBackup();
    for (const t of ['outings', 'transactions', 'accounts', 'categories'] as const) {
      expect(b.tables[t].length, t).toBeGreaterThan(0);
      for (const row of b.tables[t]) for (const k of Object.keys(row)) expect(cols[t], `${t}.${k} missing in schema.sql`).toContain(k);
    }
  });

  it('every newer column is in schema.sql, both in its table and in the idempotent schema-changes block', () => {
    const cols = schemaColumns();
    const block = sql.slice(sql.indexOf('Schema changes after the first release'));
    for (const c of NEWER_COLUMNS) {
      expect(cols[c.table]).toContain(c.column);
      if (c.column === 'id') expect(block).toContain(`create table if not exists public.${c.table} (`);
      else expect(block).toContain(`alter table public.${c.table} add column if not exists ${c.column}`);
    }
    // the fix SQL shown in the app is exactly what schema.sql runs
    for (const line of schemaFixSQL().split('\n')) expect(block, line).toContain(line);
    expect(schemaFixSQL().trimEnd().endsWith("notify pgrst, 'reload schema';")).toBe(true);
    expect(sql.trimEnd().endsWith("notify pgrst, 'reload schema';")).toBe(true);
  });

  it('the v1.3.0 block is safe to run again: no bare create table/policy/trigger/index', () => {
    const block = sql.slice(sql.indexOf('-- v1.3.0'));
    expect(block).not.toMatch(/create table public\./);
    for (const m of block.matchAll(/create policy "([^"]+)" on public\.(\w+)/g)) expect(block).toContain(`drop policy if exists "${m[1]}" on public.${m[2]};`);
    for (const m of block.matchAll(/create trigger (\w+) .* on public\.(\w+)/g)) expect(block).toContain(`drop trigger if exists ${m[1]} on public.${m[2]};`);
    expect(block).not.toMatch(/create index on/);
  });

  it('device-local lock settings (PIN hash, Face ID credential, timeout) never reach user_settings or the sync payload', async () => {
    const s = await ensureSettings();
    await setPin('123456', 60_000);
    await setFaceId('cred-abc');
    await setAutoLock(300_000);
    const row = (await db.user_settings.get(s.id))!;
    const payload = JSON.stringify(toRemote(row as unknown as Record<string, unknown>));
    for (const k of ['pin', 'hash', 'salt', 'faceId', 'cred-abc', 'autoLock', '300000']) expect(payload).not.toContain(k);
    expect(Object.keys(toRemote(row as unknown as Record<string, unknown>)).sort()).toEqual(cols(['user_settings']));
    // they live in meta, which is not a synced table
    expect((SYNCED_TABLES as readonly string[]).includes('meta')).toBe(false);
    expect(await db.meta.get('appLock')).toBeTruthy();
  });

  it('every write stamps a uuid, timestamps and the dirty flag; soft delete syncs like an edit', async () => {
    await ensureSettings();
    await seedCategories();
    const a = await createAccount({ name: 'Cash', kind: 'cash', opening_minor: 100 });
    const t = await saveTransaction({ type: 'expense', amount_minor: 50, account_id: a.id, occurred_on: '2026-11-01' });
    await createDebt({ person: 'X', direction: 'owe', amount_minor: 10, opened_on: '2026-11-01', cashAccountId: a.id });
    const d = await createDream({ title: 'D', icon: 'star', color: 'sky', target_minor: 100 });
    await addDreamMoney(d, { amount_minor: 10, mode: 'add', entered_on: '2026-11-01' });
    for (const tb of SYNCED_TABLES) {
      for (const r of (await (db[tb] as any).toArray()) as Record<string, unknown>[]) {
        expect(r.id, tb).toMatch(UUID);
        expect(typeof r.created_at).toBe('string');
        expect(typeof r.updated_at).toBe('string');
        expect(r.deleted_at).toBeNull();
        expect(r.dirty).toBe(1);
      }
    }
    await db.transactions.update(t.id, { dirty: 0 });
    const before = (await db.transactions.get(t.id))!.updated_at;
    await new Promise((r) => setTimeout(r, 5));
    await softDelete('transactions', [t.id]);
    const after = (await db.transactions.get(t.id))!;
    expect(after.deleted_at).toBeTruthy();
    expect(after.dirty).toBe(1);
    expect(after.updated_at > before).toBe(true);
    expect((await pendingChanges()).transactions).toBeGreaterThan(0);
  });

  it('keeps a cursor slot per table in local meta', async () => {
    await ensureSyncSlots();
    for (const t of SYNCED_TABLES) expect(await getSyncCursor(t)).toBeNull();
    await setSyncCursor('transactions', { ts: '2026-11-25T10:00:00.123456+00:00', id: 'abc' });
    await ensureSyncSlots(); // idempotent
    expect(await getSyncCursor('transactions')).toEqual({ ts: '2026-11-25T10:00:00.123456+00:00', id: 'abc' });
  });
});
