import { getMeta, setMeta } from './repo';
import { withDefaults, type ConfirmKind, type ConfirmPrefs } from '../domain/confirm';

/** Settings → Confirmations. Kept on this device (like App Lock), all on by default. */
const KEY = 'confirmations';

export async function getConfirmPrefs(): Promise<ConfirmPrefs> {
  return withDefaults(await getMeta<Partial<ConfirmPrefs> | null>(KEY, null));
}

export async function setConfirmOn(kind: ConfirmKind, on: boolean): Promise<void> {
  const p = await getConfirmPrefs();
  await setMeta(KEY, { ...p, on: { ...p.on, [kind]: on } });
}

export async function setLargeLimit(limit: number): Promise<void> {
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Enter an amount above 0');
  await setMeta(KEY, { ...(await getConfirmPrefs()), largeLimit: limit });
}
