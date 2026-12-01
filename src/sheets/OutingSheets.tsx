import { ArrowDownLeft, ArrowUpRight, ChevronDown, House, Wallet } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Sheet } from '../ui/Sheet';
import { Button, NavButton } from '../ui/Button';
import { Segmented } from '../ui/Segmented';
import { Keypad, applyKey, type KeyValue } from '../ui/Keypad';
import { Chip, EmptyState, Art } from '../ui/bits';
import { Group, Row } from '../ui/List';
import { Money } from '../ui/Money';
import { TxGroups } from '../ui/TxList';
import { useToast } from '../ui/Toast';
import { useConfirm } from '../ui/ActionSheet';
import { useApp } from '../lib/app';
import { liveCategories, useBalances, useData } from '../db/hooks';
import { discardOuting, endOuting, lastCarried, startOuting, UNTRACKED } from '../db/outings';
import { lastPurposeId } from '../db/purposes';
import { filterByPurpose, livePurposes, purposeOf, purposeTotals, type PurposeLabel } from '../domain/purposes';
import { Icon, IconTile } from '../ui/Icon';
import { PurposeBadge, PurposeChips } from './PurposeSheets';
import { useReview } from '../ui/Review';
import { BalanceMove } from '../ui/moneyReview';
import { recordChanges } from '../db/undo';
import { activeOuting, cashPlaces, checkStart, endPlan, formatDuration, outingHistory, outingSummary, outingTxs } from '../domain/outings';
import { evalExpression, formatMoney, parseMoney } from '../domain/money';
import { dayLabel, toISODate } from '../domain/dates';
import type { Minor, Outing } from '../domain/types';

const QUICK = [10_000, 20_000, 50_000];

function toExpr(minor: number): string {
  const w = Math.floor(minor / 100);
  const p = minor % 100;
  return p ? `${w}.${String(p).padStart(2, '0').replace(/0$/, '')}` : String(w);
}
const bare = (v: Minor) => formatMoney(v, { bare: true }).replace(/,/g, '');

export function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
export function outingWhen(o: Outing): string {
  return `${dayLabel(toISODate(new Date(o.started_at)))} · ${timeOf(o.started_at)}`;
}

/* ---------------- start: "Going out" ---------------- */

export function GoOutSheet({ open, onClose, z }: { open: boolean; onClose: () => void; z: number }) {
  const data = useData();
  const bal = useBalances(data);
  const toast = useToast();
  const { review, receipt } = useReview();
  const { symbol } = useApp();
  const last = useLiveQuery(() => lastCarried(), []);
  const lastPurpose = useLiveQuery(() => lastPurposeId(), []);
  const [picked, setPicked] = useState<string | null>(null);
  const [expr, setExpr] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const places = cashPlaces(data?.accounts ?? []);
  const homeBal = places.home ? bal.get(places.home.id) ?? 0 : 0;
  const walletBal = places.wallet ? bal.get(places.wallet.id) ?? 0 : 0;
  // the last purpose used (while it's still in the picker), else the first one
  const purposes = livePurposes(data?.outing_purposes ?? []);
  const purposeId = picked ?? purposes.find((p) => p.id === lastPurpose)?.id ?? purposes[0]?.id ?? null;
  const purpose = purposes.find((p) => p.id === purposeId);

  // defaults to the last amount taken (until a key is pressed)
  const shown = expr ?? (last ? toExpr(Math.min(last, Math.max(homeBal, 0))) : '');
  const amount = evalExpression(shown) ?? (shown === '' ? 0 : null);
  const check = amount === null ? null : checkStart(amount, homeBal, walletBal);
  const over = amount !== null && amount > homeBal;
  const topUp = walletBal > 0;
  const chips = [...new Set([...(last && !QUICK.includes(last) ? [last] : []), ...QUICK])].filter((v) => v <= Math.max(homeBal, 0));

  const go = async () => {
    if (amount === null || !check?.ok || busy || !places.home || !places.wallet) return;
    const answer = await review({
      kind: 'outing',
      title: purpose ? `Going out for ${purpose.name}?` : 'Going out?',
      amount: { value: amount, caption: amount > 0 ? 'Taking from home' : 'Nothing taken from home' },
      lines: [
        ...(purpose ? [{ label: 'Purpose', value: <PurposeBadge p={{ key: purpose.id, name: purpose.name, icon: purpose.icon, color: purpose.color }} size={18} /> }] : []),
        { label: places.home.name, value: <BalanceMove c={{ before: homeBal, after: homeBal - amount }} /> },
        { label: places.wallet.name, value: <BalanceMove c={{ before: walletBal, after: walletBal + amount }} /> },
        ...(note.trim() ? [{ label: 'Where to', value: note.trim() }] : []),
      ],
    });
    if (answer === 'edit') return;
    if (answer === 'cancel') return onClose();
    setBusy(true);
    try {
      const { undo } = await recordChanges(() => startOuting(amount, note, purposeId));
      receipt({
        title: purpose ? `Out for ${purpose.name} · have a good time` : 'Outing started · have a good time',
        amount: { value: amount },
        lines: [{ label: 'On you', value: <Money value={walletBal + amount} /> }],
        undo,
        undoneMessage: 'Outing undone',
      });
      onClose();
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} z={z} fill label="Going out" title="Going Out" left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold disabled={!check?.ok || busy} onClick={go}>Start</NavButton>}>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 px-5 pt-1 text-center">
          <h2 className="text-headline">{topUp ? 'Top up from home?' : 'How much are you taking?'}</h2>
          <p className="mt-0.5 text-subhead text-label-2">
            {topUp ? (
              <>
                <Money value={walletBal} /> is already in your wallet. Add more, or start with 0.
              </>
            ) : (
              <>
                <Money value={homeBal} /> is at home.
              </>
            )}
          </p>
        </div>
        <div className="shrink-0 px-5 pb-1 pt-3 text-center" aria-live="polite">
          <div className={`rounded-num money flex items-baseline justify-center gap-2 font-bold ${over ? 'text-expense' : 'text-label'}`} data-testid="carry-amount">
            <span className="text-[24px] font-semibold text-label-2">{symbol}</span>
            <span className="truncate text-[48px] leading-[56px] tracking-tight">{amount === null ? '—' : formatMoney(amount, { bare: true })}</span>
          </div>
          <div className="h-6 text-footnote font-medium" role={over ? 'alert' : undefined}>
            {over ? (
              <span className="text-expense">That’s more than the <Money value={homeBal} /> at home</span>
            ) : topUp && amount ? (
              <span className="text-label-2">You’ll have <Money value={walletBal + amount} /> on you</span>
            ) : null}
          </div>
        </div>
        <div className="no-scrollbar flex shrink-0 justify-center gap-2 overflow-x-auto px-4 pb-3">
          {chips.map((v) => (
            <Chip key={v} active={amount === v} onClick={() => setExpr(toExpr(v))}>
              {formatMoney(v, { symbol })}
            </Chip>
          ))}
          {homeBal > 0 && !chips.includes(homeBal) && (
            <Chip active={amount === homeBal} onClick={() => setExpr(toExpr(homeBal))}>All</Chip>
          )}
        </div>
        <div className="flex-1" />
        <PurposeChips value={purposeId} onChange={setPicked} className="pb-1 pt-1" />
        <div className="shrink-0 px-4 pt-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Where to? (optional)"
            aria-label="Where to"
            maxLength={80}
            enterKeyHint="done"
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            className="h-10 w-full rounded-ctl bg-surface px-4 text-[16px] outline-none placeholder:text-label-3"
          />
        </div>
        <div className="shrink-0 pt-2">
          <Keypad onKey={(k: KeyValue) => setExpr(applyKey(shown, k))} />
          <div className="px-2 pt-2">
            <Button block onClick={go} disabled={!check?.ok || busy}>
              {amount ? `Take ${formatMoney(amount, { symbol })}` : 'Start outing'}
            </Button>
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/* ---------------- end: "I'm home" ---------------- */

export function EndOutingSheet({ open, onClose, id, z }: { open: boolean; onClose: () => void; id: string; z: number }) {
  const data = useData();
  const bal = useBalances(data);
  const toast = useToast();
  const { review, receipt } = useReview();
  const confirm = useConfirm();
  const { symbol, openSheet } = useApp();
  const o = data?.outings.find((x) => x.id === id);
  const expected = o ? bal.get(o.wallet_account_id) ?? 0 : 0;
  const [counted, setCounted] = useState<string | null>(null);
  const [keep, setKeep] = useState('');
  const [as, setAs] = useState<'record' | 'adjust'>('record');
  const [cat, setCat] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const countedText = counted ?? bare(expected);
  const countedV = countedText.trim() === '' ? null : parseMoney(countedText);
  const keepV = keep.trim() === '' ? 0 : parseMoney(keep);
  const plan = endPlan(expected, countedV, keepV);
  const invalid = countedV === null || keepV === null || !!plan.error;
  const missing = plan.diff > 0;
  const expenseCats = liveCategories(data, 'expense');
  const incomeCats = liveCategories(data, 'income');
  const untracked = expenseCats.find((c) => c.name.toLowerCase() === UNTRACKED.toLowerCase());
  const summary = useMemo(() => (o && data ? outingSummary(o, data.transactions) : null), [o, data]);
  const canDiscard = !!o && !!data && outingTxs(o, data.transactions).length === 0;

  useEffect(() => setCat(''), [missing]);

  if (!o || !summary) return <Sheet open={open} onClose={onClose} z={z}>{null}</Sheet>;

  const done = async () => {
    if (invalid || busy) return;
    const diffAs = plan.diff === 0 ? undefined : as === 'adjust' ? 'adjust' : missing ? 'expense' : 'income';
    const home = data?.accounts.find((a) => a.id === o.home_account_id);
    const homeBal = bal.get(o.home_account_id) ?? 0;
    const catName = cat ? (missing ? expenseCats : incomeCats).find((c) => c.id === cat)?.name : missing ? UNTRACKED : 'Other';
    const answer = await review({
      kind: 'outing',
      title: 'Home now?',
      amount: { value: plan.returned, caption: 'Going back home' },
      lines: [
        { label: 'Should be in wallet', value: <Money value={expected} /> },
        { label: 'You counted', value: <Money value={countedV ?? expected} /> },
        ...(plan.diff !== 0
          ? [{
              label: missing ? 'Unaccounted' : 'Extra',
              value: <span><Money value={Math.abs(plan.diff)} className="text-warn" /> · {diffAs === 'adjust' ? 'adjustment' : `${missing ? 'expense' : 'income'} (${catName})`}</span>,
            }]
          : []),
        ...(plan.kept ? [{ label: 'Stays in wallet', value: <Money value={plan.kept} /> }] : []),
        { label: home?.name ?? 'Home', value: <BalanceMove c={{ before: homeBal, after: homeBal + plan.returned }} /> },
      ],
      warnings: missing && plan.diff > 0 ? [`${formatMoney(plan.diff, { symbol })} isn’t accounted for. It will be ${diffAs === 'adjust' ? 'recorded as an adjustment' : 'logged as spending'}.`] : [],
    });
    if (answer === 'edit') return;
    if (answer === 'cancel') return onClose();
    setBusy(true);
    try {
      const { undo } = await recordChanges(() => endOuting(o.id, { counted: countedV, keep: keepV, diffAs, categoryId: cat || null }));
      onClose();
      openSheet({ kind: 'outing', id: o.id, justEnded: true });
      receipt({ title: 'Welcome home', amount: { value: plan.returned }, lines: [{ label: home?.name ?? 'Home', value: <Money value={homeBal + plan.returned} /> }], undo, undoneMessage: 'You’re out again' });
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!(await confirm(`The ${formatMoney(o.carried_minor, { symbol })} goes back home as if you never left.`, 'Discard Outing'))) return;
    try {
      await discardOuting(o.id);
      onClose();
      toast({ message: 'Outing discarded' });
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    }
  };

  return (
    <Sheet open={open} onClose={onClose} z={z} label="I'm home" title="I’m Home" left={<NavButton onClick={onClose}>Cancel</NavButton>} right={<NavButton bold disabled={invalid || busy} onClick={done}>Done</NavButton>}>
      <Group header="While you were out" className="mt-2">
        <Row title="Carried" value={<Money value={summary.carried} />} />
        {summary.walletStart > 0 && <Row title="Already in wallet" value={<Money value={summary.walletStart} />} />}
        {summary.received > 0 && <Row title="Received" value={<Money value={summary.received} className="text-income" />} />}
        <Row title="Spent" value={<Money value={summary.spent} />} />
        <Row title="Should be in your wallet" value={<Money value={expected} className="font-semibold text-label" />} />
      </Group>

      <Group header="How much is left in your wallet?" className="mt-6" footer={plan.diff === 0 && countedV !== null ? 'It matches. Count it to be sure, or correct it.' : undefined}>
        <label className="row sep flex min-h-[52px] items-center bg-surface pl-4">
          <span className="row-body flex flex-1 items-center gap-2 pr-4">
            <span className="text-label-2">{symbol}</span>
            <input
              inputMode="decimal"
              value={countedText}
              onChange={(e) => setCounted(e.target.value)}
              onFocus={(e) => e.target.select()}
              aria-label="Left in wallet"
              className="money h-12 min-w-0 flex-1 bg-transparent text-[22px] font-semibold outline-none"
            />
          </span>
        </label>
      </Group>
      {countedV === null && countedText.trim() !== '' && <p className="mx-8 mt-2 text-footnote text-expense">Enter a number like 80 or 75.50</p>}

      {plan.diff !== 0 && countedV !== null && (
        <section className="mx-4 mt-4 rounded-card bg-[color-mix(in_srgb,var(--warn)_12%,transparent)] p-4" role="status" data-testid="outing-diff">
          <div className="text-headline">
            <Money value={Math.abs(plan.diff)} /> {missing ? 'unaccounted' : 'extra'}
          </div>
          <p className="mt-0.5 text-footnote text-label-2">
            {missing ? 'Missing cash is almost always spending you didn’t log. It won’t be dropped.' : 'More than expected: maybe income you didn’t log, or a miscount.'}
          </p>
          <Segmented
            className="mt-3"
            value={as}
            onChange={setAs}
            options={[
              { value: 'record', label: missing ? 'Log as expense' : 'Log as income' },
              { value: 'adjust', label: 'Add as adjustment' },
            ]}
          />
          {as === 'record' ? (
            <label className="mt-3 flex items-center justify-between gap-3">
              <span className="text-subhead">Category</span>
              <select
                value={cat}
                onChange={(e) => setCat(e.target.value)}
                aria-label="Category"
                className="h-9 max-w-[60%] rounded-[9px] bg-surface px-2 text-[16px] text-label outline-none"
              >
                {missing ? (
                  <>
                    <option value="">{UNTRACKED}</option>
                    {expenseCats.filter((c) => c.id !== untracked?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </>
                ) : (
                  <>
                    <option value="">Other</option>
                    {incomeCats.filter((c) => c.name !== 'Other').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </>
                )}
              </select>
            </label>
          ) : (
            <p className="mt-3 text-footnote text-label-2">Recorded as a correction: not income or spending, like updating a balance.</p>
          )}
        </section>
      )}

      <Group header="Keep in wallet" className="mt-6" footer={plan.error && countedV !== null ? undefined : <><Money value={plan.returned} /> goes back home{plan.kept ? <>; <Money value={plan.kept} /> stays in your wallet for next time</> : ''}.</>}>
        <label className="row sep flex min-h-[44px] items-center bg-surface pl-4">
          <span className="row-body flex flex-1 items-center gap-2 pr-4">
            <span className="text-label-2">{symbol}</span>
            <input
              inputMode="decimal"
              value={keep}
              onChange={(e) => setKeep(e.target.value)}
              placeholder="0"
              aria-label="Keep in wallet"
              className="money h-11 min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-label-3"
            />
          </span>
        </label>
      </Group>
      {plan.error && countedV !== null && keepV !== null && <p className="mx-8 mt-2 text-footnote text-expense" role="alert">{plan.error}</p>}

      <div className="mx-4 mt-6 flex flex-col gap-2">
        <Button block onClick={done} disabled={invalid || busy}>
          <House size={19} /> I’m home
        </Button>
        {canDiscard && (
          <Button variant="plain" block onClick={discard} className="text-expense">
            Discard outing
          </Button>
        )}
      </div>
    </Sheet>
  );
}

/* ---------------- history ---------------- */

export function OutingsSheet({ open, onClose, z }: { open: boolean; onClose: () => void; z: number }) {
  const data = useData();
  const { openSheet } = useApp();
  const [filter, setFilter] = useState('all');
  const active = activeOuting(data?.outings ?? []);
  const byId = useMemo(() => new Map((data?.outing_purposes ?? []).map((p) => [p.id, p])), [data]);
  const all = useMemo(() => outingHistory(data?.outings ?? []), [data]);
  const totals = useMemo(() => purposeTotals(all, data?.transactions ?? [], byId), [all, data, byId]);
  const list = useMemo(() => filterByPurpose(all, filter), [all, filter]);
  const sum = useMemo(() => new Map(list.map((o) => [o.id, outingSummary(o, data?.transactions ?? [])])), [list, data]);
  const shownTotals = filter === 'all' ? totals : totals.filter((t) => t.key === filter);
  const activePurpose = active ? purposeOf(active, byId) : null;
  return (
    <Sheet open={open} onClose={onClose} z={z} title="Outings" label="Outings" right={<NavButton onClick={onClose}>Done</NavButton>}>
      {active && (
        <Group header="Outside now" className="mt-2">
          <Row
            icon={<OutingTile active p={activePurpose} />}
            title={activePurpose ? activePurpose.name : outingWhen(active)}
            subtitle={<>{activePurpose ? `${outingWhen(active)} · ` : ''}Carried <Money value={active.carried_minor} /></>}
            chevron
            onPress={() => openSheet({ kind: 'endOuting', id: active.id })}
          />
        </Group>
      )}
      {all.length > 0 && totals.length > 1 && (
        <div className="no-scrollbar mt-4 flex gap-2 overflow-x-auto px-4" role="radiogroup" aria-label="Filter by purpose" data-testid="purpose-filter">
          <Chip role="radio" aria-checked={filter === 'all'} active={filter === 'all'} onClick={() => setFilter('all')}>All</Chip>
          {totals.map((t) => (
            <Chip key={t.key} role="radio" aria-checked={filter === t.key} active={filter === t.key} onClick={() => setFilter(t.key)} icon={<Icon name={t.icon} size={15} style={filter === t.key ? undefined : { color: t.color }} />}>
              {t.name}
            </Chip>
          ))}
        </div>
      )}
      {shownTotals.length > 0 && (
        <Group header={filter === 'all' ? 'By purpose' : 'Totals'} className="mt-4" footer="Spent is what you logged while out. Untracked is cash that went missing.">
          {shownTotals.map((t) => (
            <Row
              key={t.key}
              icon={<IconTile name={t.icon} color={t.color} />}
              title={t.name}
              subtitle={
                <span data-testid="purpose-total">
                  {t.trips} trip{t.trips === 1 ? '' : 's'} · avg <Money value={t.avgPerTrip} />
                  {t.untracked > 0 ? <> · <span className="text-warn"><Money value={t.untracked} /> untracked</span></> : null}
                </span>
              }
              value={<Money value={t.spent} className="text-label" />}
            />
          ))}
        </Group>
      )}
      {list.length ? (
        <Group header="History" className="mt-6" footer="Spending while out already counts in your monthly totals; this is just where it happened.">
          {list.map((o) => {
            const s = sum.get(o.id)!;
            const p = purposeOf(o, byId);
            return (
              <Row
                key={o.id}
                icon={<OutingTile p={p} />}
                title={outingWhen(o)}
                subtitle={
                  <>
                    {s.unaccounted ? <><span className="text-warn"><Money value={Math.abs(s.unaccounted)} /> {s.unaccounted > 0 ? 'untracked' : 'extra'}</span> · </> : null}
                    {p ? `${p.name} · ` : ''}
                    {formatDuration(s.durationMs)}
                    {o.note ? ` · ${o.note}` : ''}
                  </>
                }
                value={<Money value={s.spent} className="text-label" />}
                chevron
                onPress={() => openSheet({ kind: 'outing', id: o.id })}
              />
            );
          })}
        </Group>
      ) : (
        !active && <EmptyState art={Art.coins} title="No outings yet" message="Tap “Going out” on Home when you take cash with you. Dreams keeps home and wallet cash apart and shows what you spent outside." />
      )}
    </Sheet>
  );
}

function OutingTile({ active, p }: { active?: boolean; p?: PurposeLabel | null }) {
  if (p) return <IconTile name={p.icon} color={p.color} />;
  return (
    <span className={`inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] text-white ${active ? 'bg-accent' : 'bg-[#34C759]'}`}>
      <Wallet size={17} />
    </span>
  );
}

/* ---------------- one outing ---------------- */

export function OutingDetailSheet({ open, onClose, id, justEnded, z }: { open: boolean; onClose: () => void; id: string; justEnded?: boolean; z: number }) {
  const data = useData();
  const { openSheet } = useApp();
  const byId = useMemo(() => new Map((data?.outing_purposes ?? []).map((p) => [p.id, p])), [data]);
  const o = data?.outings.find((x) => x.id === id);
  const accounts = useMemo(() => new Map((data?.accounts ?? []).map((a) => [a.id, a])), [data]);
  const categories = useMemo(() => new Map((data?.categories ?? []).map((c) => [c.id, c])), [data]);
  if (!o || !data) return <Sheet open={open} onClose={onClose} z={z}>{null}</Sheet>;
  const s = outingSummary(o, data.transactions);
  const purpose = purposeOf(o, byId);
  const txs = data.transactions.filter((t) => !t.deleted_at && t.outing_id === o.id && (t.type !== 'transfer'));
  return (
    <Sheet open={open} onClose={onClose} z={z} title={justEnded ? 'Welcome Home' : 'Outing'} label="Outing summary" right={<NavButton bold={justEnded} onClick={onClose}>Done</NavButton>}>
      <div className="px-4 pb-5 pt-2 text-center">
        <div className="text-subhead text-label-2">
          {outingWhen(o)}
          {o.ended_at ? ` – ${timeOf(o.ended_at)}` : ''} · {formatDuration(s.durationMs)}
        </div>
        <button
          type="button"
          onClick={() => openSheet({ kind: 'pickPurpose', outingId: o.id })}
          className="pressable mx-auto mt-2 flex min-h-[36px] max-w-full items-center gap-1.5 rounded-full bg-surface px-3 text-subhead font-medium shadow-card"
          aria-label="Change purpose"
          data-testid="outing-purpose"
        >
          {purpose ? <PurposeBadge p={purpose} /> : <span className="text-label-2">Add a purpose</span>}
          <ChevronDown size={15} className="shrink-0 text-label-2" />
        </button>
        {o.note && <div className="mt-1 text-subhead">{o.note}</div>}
        <div className="mt-2 text-footnote font-medium text-label-2">Spent outside</div>
        <Money value={s.spent} className="rounded-num block text-[40px] font-bold leading-[48px]" data-testid="outing-spent" />
      </div>
      <div className="mx-4 grid grid-cols-3 gap-2" data-testid="outing-summary">
        <Tile icon={<ArrowUpRight size={15} />} label="Carried" value={s.carried} />
        <Tile icon={<ArrowDownLeft size={15} />} label="Received" value={s.received} />
        <Tile icon={<House size={15} />} label="Returned" value={s.returned} />
        {s.walletStart > 0 && <Tile label="In wallet before" value={s.walletStart} />}
        {s.kept > 0 && <Tile label="Kept in wallet" value={s.kept} />}
        <Tile label={s.unaccounted < 0 ? 'Extra found' : 'Unaccounted'} value={Math.abs(s.unaccounted)} warn={s.unaccounted !== 0} />
      </div>
      {o.unaccounted_minor !== 0 && (
        <p className="mx-8 mt-2 text-footnote text-label-2">
          Recorded as {o.unaccounted_as === 'adjust' ? 'an adjustment (not spending)' : o.unaccounted_as === 'income' ? 'income' : 'an expense'}. Tap it below to change it.
        </p>
      )}
      <h3 className="chrome mx-8 mb-1.5 mt-7 text-footnote uppercase text-label-2">Logged while out</h3>
      {txs.length ? (
        <TxGroups txs={txs} accounts={accounts} categories={categories} />
      ) : (
        <p className="mx-8 text-subhead text-label-2">Nothing was logged.</p>
      )}
    </Sheet>
  );
}

function Tile({ icon, label, value, warn }: { icon?: React.ReactNode; label: string; value: Minor; warn?: boolean }) {
  return (
    <div className="min-w-0 rounded-ctl bg-surface px-3 py-2">
      <div className={`flex items-center gap-1 truncate text-caption font-medium ${warn ? 'text-warn' : 'text-label-2'}`}>{icon}{label}</div>
      <Money value={value} className="block truncate text-subhead font-semibold" />
    </div>
  );
}

