/**
 * Outing purposes: the write side. Defaults are seeded with stable ids (same on every device,
 * so two devices never make duplicates) and an old timestamp (so his edits always win).
 * Seeding never touches a row that's already there, deleted or renamed.
 */
import { db } from './db';
import { emitWrite } from './events';
import { getMeta, patch, save, setMeta, stableId } from './repo';
import { DEFAULT_PURPOSES, type DefaultPurpose } from '../lib/catalog';
import { livePurposes } from '../domain/purposes';
import type { OutingPurpose } from '../domain/types';

/** Older than any real edit, so a rename made on another device always wins over a fresh seed. */
export const PURPOSES_STAMP = '2026-12-01T00:00:00.000Z';
export const PURPOSE_NAME_MAX = 24;
const LAST = 'outing:lastPurpose';

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export const purposeIdFor = (name: string) => stableId(`dreams:purpose:${norm(name)}`);

async function defaultRow(p: DefaultPurpose, sort: number): Promise<OutingPurpose> {
  return {
    id: await purposeIdFor(p.name),
    name: p.name, icon: p.icon, color: p.color, sort_order: sort, archived: false,
    created_at: PURPOSES_STAMP, updated_at: PURPOSES_STAMP, deleted_at: null, dirty: 1,
  };
}

/**
 * Adds the default purposes this install doesn't have yet. Idempotent: a default is skipped
 * when its stable id exists (even deleted, archived or renamed) or a purpose with its name or
 * an alias exists. Existing rows are never changed. New ones go after the current list.
 */
export async function seedPurposes(): Promise<OutingPurpose[]> {
  const all = await db.outing_purposes.toArray();
  const ids = new Set(all.map((p) => p.id));
  const names = new Set(all.map((p) => norm(p.name)));
  let next = all.filter((p) => !p.deleted_at).reduce((m, p) => Math.max(m, p.sort_order + 1), 0);
  const rows: OutingPurpose[] = [];
  for (const p of DEFAULT_PURPOSES) {
    const id = await purposeIdFor(p.name);
    if (ids.has(id) || [p.name, ...(p.aliases ?? [])].some((n) => names.has(norm(n)))) continue;
    rows.push(await defaultRow(p, next++));
  }
  if (rows.length) {
    await db.outing_purposes.bulkPut(rows);
    emitWrite();
  }
  return rows;
}

export interface PurposeInput {
  name: string;
  icon: string;
  color: string;
}

/** Why a name can't be used, or null. */
export function purposeNameProblem(name: string, all: OutingPurpose[], selfId?: string): string | null {
  const n = norm(name);
  if (!n) return 'Give it a name';
  if (n.length > PURPOSE_NAME_MAX) return 'That name is too long';
  if (all.some((p) => !p.deleted_at && p.id !== selfId && norm(p.name) === n)) return 'There’s already a purpose with that name';
  return null;
}

export async function createPurpose(input: PurposeInput): Promise<OutingPurpose> {
  const all = await db.outing_purposes.toArray();
  const problem = purposeNameProblem(input.name, all);
  if (problem) throw new Error(problem);
  const sort = all.filter((p) => !p.deleted_at).reduce((m, p) => Math.max(m, p.sort_order + 1), 0);
  return (await save('outing_purposes', { name: input.name.trim(), icon: input.icon, color: input.color, sort_order: sort, archived: false } as Partial<OutingPurpose>)) as OutingPurpose;
}

/** Rename / new icon or colour. Outings show the new name; the name saved on each outing stays as a fallback. */
export async function updatePurpose(id: string, input: PurposeInput): Promise<void> {
  const all = await db.outing_purposes.toArray();
  const problem = purposeNameProblem(input.name, all, id);
  if (problem) throw new Error(problem);
  await patch('outing_purposes', id, { name: input.name.trim(), icon: input.icon, color: input.color });
}

/** Archived purposes leave the picker; old outings keep their label. */
export async function setPurposeArchived(id: string, archived: boolean): Promise<void> {
  const p = await db.outing_purposes.get(id);
  if (!p || p.deleted_at) return;
  if (archived && livePurposes(await db.outing_purposes.toArray()).length <= 1) throw new Error('Keep at least one purpose');
  const changes: Partial<OutingPurpose> = { archived };
  // unarchived ones go to the end of the picker
  if (!archived) changes.sort_order = (await db.outing_purposes.toArray()).filter((x) => !x.deleted_at).reduce((m, x) => Math.max(m, x.sort_order + 1), 0);
  await patch('outing_purposes', id, changes);
  if (archived && (await lastPurposeId()) === id) await setMeta(LAST, null);
}

/** Moves a purpose up or down in the picker (only rows whose position changes are written). */
export async function movePurpose(id: string, dir: -1 | 1): Promise<void> {
  const list = livePurposes(await db.outing_purposes.toArray());
  const i = list.findIndex((p) => p.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await db.transaction('rw', db.outing_purposes, async () => {
    for (let k = 0; k < list.length; k++) if (list[k].sort_order !== k) await patch('outing_purposes', list[k].id, { sort_order: k });
  });
}

export async function lastPurposeId(): Promise<string | null> {
  return getMeta<string | null>(LAST, null);
}

export async function rememberPurpose(id: string | null): Promise<void> {
  await setMeta(LAST, id);
}

/** Sets (or clears) an outing's purpose, active or closed. The name is saved with it. */
export async function setOutingPurpose(outingId: string, purposeId: string | null): Promise<void> {
  const o = await db.outings.get(outingId);
  if (!o || o.deleted_at) throw new Error('This outing was deleted');
  const p = purposeId ? await db.outing_purposes.get(purposeId) : undefined;
  if (purposeId && (!p || p.deleted_at)) throw new Error('That purpose was deleted');
  await patch('outings', outingId, { purpose_id: p?.id ?? null, purpose_name: p?.name ?? null });
  if (o.status === 'active' && p) await rememberPurpose(p.id);
}
