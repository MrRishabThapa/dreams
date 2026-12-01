import { ArrowDownLeft, Clock, Footprints, House, Minus, Wallet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Money } from './Money';
import { Button } from './Button';
import { useApp } from '../lib/app';
import type { Data } from '../db/hooks';
import { activeOuting, cashPlaces, formatTimer, isStale, outingSummary } from '../domain/outings';
import { purposeOf } from '../domain/purposes';
import { IconTile } from './Icon';

/** Wall-clock time that ticks every 30 s and when the app comes back to the front. */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const vis = () => document.visibilityState === 'visible' && tick();
    const t = window.setInterval(tick, every);
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('pageshow', tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('pageshow', tick);
    };
  }, [every]);
  return now;
}

/** "Still outside?" after 12 h: a gentle card at the top of Home. */
export function StillOutside({ data }: { data: Data }) {
  const { openSheet } = useApp();
  const now = useNow();
  const o = activeOuting(data.outings);
  if (!o || !isStale(o, now)) return null;
  return (
    <button
      type="button"
      onClick={() => openSheet({ kind: 'endOuting', id: o.id })}
      className="pressable mx-4 mb-4 flex w-[calc(100%-2rem)] items-center gap-3 rounded-card bg-[color-mix(in_srgb,var(--warn)_14%,var(--surface))] px-4 py-3 text-left"
      data-testid="still-outside"
    >
      <Clock size={24} className="shrink-0 text-warn" />
      <span className="min-w-0 flex-1">
        <span className="block text-headline">Still outside?</span>
        <span className="block text-footnote text-label-2">You left {formatTimer(now - Date.parse(o.started_at))} ago. End your outing when you’re back.</span>
      </span>
      <span className="text-subhead font-semibold text-accent">End</span>
    </button>
  );
}

/** Home's cash card: Home vs Wallet, and the live outing while out. Plain card, like the others. */
export function CashCard({ data, balances }: { data: Data; balances: Map<string, number> }) {
  const { openSheet } = useApp();
  const now = useNow();
  const places = cashPlaces(data.accounts);
  const o = activeOuting(data.outings);
  const summary = useMemo(() => (o ? outingSummary(o, data.transactions, now) : null), [o, data.transactions, now]);
  const purpose = useMemo(() => (o ? purposeOf(o, new Map(data.outing_purposes.map((p) => [p.id, p]))) : null), [o, data.outing_purposes]);
  if (!places.home || !places.wallet) return null;
  const home = balances.get(places.home.id) ?? 0;
  const wallet = balances.get(places.wallet.id) ?? 0;

  if (o && summary) {
    return (
      <section className="card mx-4 mt-4 p-5" aria-label="Outside" data-testid="outside-card">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5" aria-hidden>
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-50 motion-reduce:animate-none" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent" />
          </span>
          <span className="text-headline">Outside</span>
          <span className="ml-auto text-subhead font-semibold text-label-2 tnum" data-testid="outside-timer" aria-label="Time out">
            {formatTimer(summary.durationMs)}
          </span>
        </div>
        <button
          type="button"
          onClick={() => openSheet({ kind: 'pickPurpose', outingId: o.id })}
          className="mt-1 flex min-h-[32px] max-w-full items-center gap-1.5 text-subhead font-medium"
          aria-label={purpose ? `Purpose: ${purpose.name}. Change` : 'Add a purpose'}
          data-testid="outside-purpose"
        >
          {purpose ? (
            <>
              <IconTile name={purpose.icon} color={purpose.color} size={22} />
              <span className="truncate">{purpose.name}</span>
            </>
          ) : (
            <span className="text-accent">Add a purpose</span>
          )}
          {o.note && <span className="truncate font-normal text-label-2">· {o.note}</span>}
        </button>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Tile label="Carried" value={summary.carried + summary.walletStart} />
          <Tile label="Spent" value={summary.spent} testid="outside-spent" />
          <Tile label="Wallet now" value={wallet} testid="outside-wallet" strong />
        </div>
        <div className="mt-4 grid grid-cols-[1fr_auto] gap-2">
          <Button size="md" onClick={() => openSheet({ kind: 'add', type: 'expense', accountId: places.wallet!.id, outingId: o.id })}>
            <Minus size={18} /> Add expense
          </Button>
          <Button size="md" variant="gray" aria-label="Received cash" onClick={() => openSheet({ kind: 'add', type: 'income', accountId: places.wallet!.id, outingId: o.id })}>
            <ArrowDownLeft size={18} /> Received
          </Button>
        </div>
        <Button size="md" variant="tinted" block className="mt-2" onClick={() => openSheet({ kind: 'endOuting', id: o.id })}>
          <House size={18} /> I’m home
        </Button>
      </section>
    );
  }

  return (
    <section className="card mx-4 mt-4 p-5" aria-label="Cash" data-testid="cash-card">
      <div className="flex items-center justify-between">
        <button type="button" className="min-h-[32px] text-subhead font-medium text-label-2" onClick={() => openSheet({ kind: 'outings' })}>
          Cash
        </button>
        <button type="button" className="min-h-[32px] text-subhead font-medium text-accent" onClick={() => openSheet({ kind: 'outings' })}>
          Outings
        </button>
      </div>
      <div className="mt-1 grid grid-cols-2 gap-2" data-testid="cash-split">
        <Place icon={<House size={16} />} label="Home" value={home} onPress={() => openSheet({ kind: 'accountDetail', id: places.home!.id })} />
        <Place icon={<Wallet size={16} />} label="Wallet" value={wallet} onPress={() => openSheet({ kind: 'accountDetail', id: places.wallet!.id })} />
      </div>
      <Button size="md" block className="mt-3" onClick={() => openSheet({ kind: 'goOut' })}>
        <Footprints size={18} /> Going out
      </Button>
    </section>
  );
}

function Place({ icon, label, value, onPress }: { icon: React.ReactNode; label: string; value: number; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} className="pressable min-w-0 rounded-ctl bg-surface-2 px-3 py-2 text-left" aria-label={`${label} cash`}>
      <div className="flex items-center gap-1.5 text-caption font-medium text-label-2">{icon}{label}</div>
      <Money value={value} animated compact className={`block truncate text-[17px] font-semibold ${value < 0 ? 'text-expense' : ''}`} />
    </button>
  );
}

function Tile({ label, value, strong, testid }: { label: string; value: number; strong?: boolean; testid?: string }) {
  return (
    <div className="min-w-0 rounded-ctl bg-surface-2 px-3 py-2">
      <div className="truncate text-caption font-medium text-label-2">{label}</div>
      <Money value={value} animated compact data-testid={testid} className={`block truncate text-subhead font-semibold ${strong ? 'text-accent' : ''}`} />
    </div>
  );
}
