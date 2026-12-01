/**
 * Undo for confirmed money changes (v1.3.1). `recordChanges` runs a write and notes every synced
 * row it created or changed; `undoChanges` puts each one back exactly as it was (a created row is
 * soft-deleted, a changed one gets its old values back). Every reverted row is stamped newer and
 * marked dirty, so the undo syncs like any other edit and wins over what was pushed before.
 * Only rows this device wrote are counted (dirty and newly stamped), so a sync that lands in
 * the middle is never undone by mistake.
 */
import { db, SYNCED_TABLES, type SyncedTable } from './db';
import { emitWrite } from './events';

type Row = Record<string, unknown> & { id: string; updated_at: string; dirty?: number };

export interface UndoToken {
  changes: { table: SyncedTable; id: string; before: Row | null }[];
}

async function snapshot(tables: readonly SyncedTable[]): Promise<Map<SyncedTable, Map<string, Row>>> {
  const out = new Map<SyncedTable, Map<string, Row>>();
  for (const t of tables) {
    const rows = (await (db[t] as any).toArray()) as Row[];
    out.set(t, new Map(rows.map((r) => [r.id, r])));
  }
  return out;
}

/** Runs `fn` and returns its result with a token that undoes exactly what it wrote. */
export async function recordChanges<T>(fn: () => Promise<T>, tables: readonly SyncedTable[] = SYNCED_TABLES): Promise<{ result: T; undo: UndoToken }> {
  const before = await snapshot(tables);
  const result = await fn();
  const after = await snapshot(tables);
  const changes: UndoToken['changes'] = [];
  for (const t of tables) {
    const old = before.get(t)!;
    for (const [id, row] of after.get(t)!) {
      const prev = old.get(id);
      if (row.dirty !== 1) continue;
      if (prev && prev.updated_at === row.updated_at) continue;
      changes.push({ table: t, id, before: prev ?? null });
    }
  }
  return { result, undo: { changes } };
}

/** A timestamp later than `than` (so last-write-wins always picks the undo). */
function laterThan(than: unknown): string {
  const now = Date.now();
  const t = typeof than === 'string' ? Date.parse(than) : NaN;
  return new Date(Number.isNaN(t) ? now : Math.max(now, t + 1)).toISOString();
}

/** Reverts every change in the token. Safe to call twice (the second time changes nothing new). */
export async function undoChanges(token: UndoToken): Promise<void> {
  const tables = [...new Set(token.changes.map((c) => c.table))];
  if (!tables.length) return;
  await db.transaction('rw', tables.map((t) => db[t]), async () => {
    for (const c of token.changes) {
      const cur = (await (db[c.table] as any).get(c.id)) as Row | undefined;
      if (!cur) continue;
      const stamp = laterThan(cur.updated_at);
      if (c.before) {
        const { dirty: _d, ...old } = c.before;
        await (db[c.table] as any).put({ ...old, updated_at: stamp, dirty: 1 });
      } else if (!cur.deleted_at) {
        await (db[c.table] as any).update(c.id, { deleted_at: stamp, updated_at: stamp, dirty: 1 });
      }
    }
  });
  emitWrite();
}
