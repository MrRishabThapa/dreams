import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appVersionName, PATCH_NOTES, versionName } from './patchNotes';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
const parts = (v: string) => v.split('.').map(Number);
const cmp = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

describe('patch notes', () => {
  it('the newest entry is the version in package.json', () => {
    expect(PATCH_NOTES[0].version).toBe(pkg.version);
  });

  it('versions are valid, unique and sorted newest first, dates never go forward', () => {
    for (const n of PATCH_NOTES) {
      expect(n.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(n.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(new Set(PATCH_NOTES.map((n) => n.version)).size).toBe(PATCH_NOTES.length);
    for (let i = 1; i < PATCH_NOTES.length; i++) {
      expect(cmp(PATCH_NOTES[i - 1].version, PATCH_NOTES[i].version)).toBeGreaterThan(0);
      expect(PATCH_NOTES[i - 1].date >= PATCH_NOTES[i].date).toBe(true);
    }
  });

  it('labels look like versions, are unique, and the app shows the label of the running version', () => {
    const names = PATCH_NOTES.map(versionName);
    for (const v of names) expect(v).toMatch(/^\d+\.\d+\.\d+(\.\d+)?$/);
    expect(new Set(names).size).toBe(names.length);
    expect(appVersionName('1.2.3')).toBe('1.2.2.1');
    expect(appVersionName('1.2.2')).toBe('1.2.2');
    expect(appVersionName('9.9.9')).toBe('9.9.9');
  });

  it('nicknames are short and unique; v1.3.0 is the Outgoing update', () => {
    const nick = PATCH_NOTES.filter((n) => n.nickname).map((n) => n.nickname!);
    for (const k of nick) {
      expect(k.trim().length).toBeGreaterThan(0);
      expect(k.length).toBeLessThanOrEqual(32);
    }
    expect(new Set(nick).size).toBe(nick.length);
    expect(PATCH_NOTES.find((n) => n.version === '1.3.0')?.nickname).toBe('Outgoing update');
  });

  it('every release says something, and every item has a keyword and text', () => {
    for (const n of PATCH_NOTES) {
      const items = [...(n.groups.new ?? []), ...(n.groups.improved ?? []), ...(n.groups.fixed ?? [])];
      expect(items.length).toBeGreaterThan(0);
      for (const g of Object.values(n.groups)) expect(g!.length).toBeGreaterThan(0);
      for (const it of items) {
        expect(it.keyword.trim()).not.toBe('');
        expect(it.text.trim()).not.toBe('');
      }
    }
  });
});
