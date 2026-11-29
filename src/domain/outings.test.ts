import { describe, expect, it } from 'vitest';
import { activeOuting, checkStart, endPlan, formatDuration, formatTimer, isStale, STALE_AFTER_MS } from './outings';
import type { Outing } from './types';

const o = (p: Partial<Outing>): Outing => ({
  id: 'o1', created_at: '', updated_at: '', deleted_at: null, started_at: '2026-11-29T04:00:00.000Z', ended_at: null, status: 'active',
  home_account_id: 'h', wallet_account_id: 'w', wallet_start_minor: 0, carried_minor: 15_000, returned_minor: 0, kept_minor: 0,
  unaccounted_minor: 0, unaccounted_as: null, start_tx_id: null, end_tx_id: null, diff_tx_id: null, note: '', ...p,
});

describe('outings (pure)', () => {
  it('“Still outside?” shows after 12 hours, only while active', () => {
    const start = Date.parse('2026-11-29T04:00:00.000Z');
    expect(isStale(o({}), start + STALE_AFTER_MS - 1)).toBe(false);
    expect(isStale(o({}), start + STALE_AFTER_MS)).toBe(true);
    expect(isStale(o({ status: 'closed' }), start + 2 * STALE_AFTER_MS)).toBe(false);
  });

  it('timer and duration text', () => {
    expect(formatTimer(42 * 60_000)).toBe('0:42');
    expect(formatTimer(125 * 60_000)).toBe('2:05');
    expect(formatTimer(27 * 3600_000)).toBe('1 d 3 h');
    expect(formatDuration(30_000)).toBe('just now');
    expect(formatDuration(45 * 60_000)).toBe('45 min');
    expect(formatDuration(125 * 60_000)).toBe('2 h 5 min');
  });

  it('start check: not more than home; 0 only when the wallet already has cash', () => {
    expect(checkStart(15_000, 50_000, 0)).toEqual({ ok: true });
    expect(checkStart(60_000, 50_000, 0)).toEqual({ ok: false, reason: 'more' });
    expect(checkStart(0, 50_000, 0).ok).toBe(false);
    expect(checkStart(0, 50_000, 4_000).ok).toBe(true);
  });

  it('end plan: difference, kept and returned', () => {
    expect(endPlan(8_000, null, null)).toEqual({ diff: 0, returned: 8_000, kept: 0, error: null });
    expect(endPlan(8_000, 6_000, 1_000)).toEqual({ diff: 2_000, returned: 5_000, kept: 1_000, error: null });
    expect(endPlan(8_000, 9_000, 0).diff).toBe(-1_000);
    expect(endPlan(8_000, 6_000, 7_000).error).toMatch(/keep more/);
    expect(endPlan(8_000, -1, 0).error).toBeTruthy();
  });

  it('one active outing is shown: the newest, never a deleted or closed one', () => {
    const list = [o({ id: 'a', started_at: '2026-11-29T01:00:00.000Z' }), o({ id: 'b', started_at: '2026-11-29T02:00:00.000Z' }), o({ id: 'c', started_at: '2026-11-29T03:00:00.000Z', deleted_at: 'x' }), o({ id: 'd', status: 'closed', started_at: '2026-11-29T05:00:00.000Z' })];
    expect(activeOuting(list)?.id).toBe('b');
  });
});
