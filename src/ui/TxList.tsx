import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeftRight, HandCoins, SlidersHorizontal } from 'lucide-react';
import type { Account, Category, Debt, Transaction } from '../domain/types';
import { dayLabel } from '../domain/dates';
import { Money } from './Money';
import { IconTile } from './Icon';
import { SwipeRow } from './SwipeRow';
import { useApp } from '../lib/app';
import { useToast } from './Toast';
import { useData } from '../db/hooks';
import { recordChanges } from '../db/undo';
import { txPreview } from '../domain/confirm';
import { useTxReview } from './moneyReview';
import { deleteProblem, deleteTransactions } from '../db/outings';

export function txTitle(t: Transaction, accounts: Map<string, Account>, debts?: Map<string, Debt>, categories?: Map<string, Category>): string {
  if (t.debt_id) {
    const d = debts?.get(t.debt_id);
    const who = d?.person ?? 'someone';
    if (t.debt_event === 'open') return d?.direction === 'owed' ? `Lent to ${who}` : `Borrowed from ${who}`;
    return d?.direction === 'owed' ? `Collected from ${who}` : `Repaid ${who}`;
  }
  if (t.type === 'transfer') return `${accounts.get(t.account_id)?.name ?? '—'} → ${accounts.get(t.to_account_id ?? '')?.name ?? '—'}`;
  if (t.type === 'adjust') return accounts.get(t.account_id)?.kind === 'investment' ? 'Value update' : 'Balance correction';
  // the live category name wins, so renaming a category renames its history too
  return (t.category_id && categories?.get(t.category_id)?.name) || t.category_name || (t.type === 'income' ? 'Income' : 'Expense');
}

/** Amount as seen from `perspective` account (for account detail), else global. */
export function txSigned(t: Transaction, perspective?: string): number {
  if (t.type === 'income') return t.amount_minor;
  if (t.type === 'expense') return -t.amount_minor;
  if (t.type === 'adjust') return t.amount_minor;
  if (perspective) return t.to_account_id === perspective ? t.amount_minor : -t.amount_minor;
  return t.amount_minor;
}

export function TxRow({ t, accounts, categories, debts, perspective }: { t: Transaction; accounts: Map<string, Account>; categories: Map<string, Category>; debts?: Map<string, Debt>; perspective?: string }) {
  const cat = t.category_id ? categories.get(t.category_id) : undefined;
  const acc = accounts.get(t.account_id);
  const signed = txSigned(t, perspective);
  const tile = t.debt_id ? (
      <span className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-warn text-white"><HandCoins size={19} /></span>
    ) : t.type === 'transfer' ? (
      <span className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-[#8E8E93] text-white"><ArrowLeftRight size={19} /></span>
    ) : t.type === 'adjust' ? (
      <span className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-[#8E8E93] text-white"><SlidersHorizontal size={18} /></span>
    ) : (
      <IconTile name={cat?.icon ?? (t.type === 'income' ? 'briefcase' : 'circle-ellipsis')} color={cat?.color} size={34} />
    );
  const sub = [t.type === 'transfer' ? 'Transfer' : perspective ? null : acc?.name, t.note].filter(Boolean).join(' · ');
  return (
    <div className="row flex min-h-[56px] items-center gap-3 pl-4">
      {tile}
      <div className="row-body flex min-h-[56px] min-w-0 flex-1 items-center gap-2 py-2 pr-4">
        <div className="min-w-0 flex-1">
          <div className="truncate text-body">{txTitle(t, accounts, debts, categories)}</div>
          {sub && <div className="truncate text-footnote text-label-2">{sub}</div>}
        </div>
        <Money
          value={signed}
          signed={t.type !== 'transfer' || !!perspective}
          className={`text-body ${t.debt_id ? 'text-label-2' : t.type === 'income' || (t.type !== 'expense' && signed > 0 && t.type !== 'transfer') || (perspective && signed > 0) ? 'text-income' : t.type === 'transfer' && !perspective ? 'text-label-2' : ''}`}
        />
      </div>
    </div>
  );
}

/** Day-grouped transaction list with swipe to edit/delete and undo. */
export function TxGroups({ txs, accounts, categories, debts, perspective }: { txs: Transaction[]; accounts: Map<string, Account>; categories: Map<string, Category>; debts?: Map<string, Debt>; perspective?: string }) {
  const { openSheet } = useApp();
  const toast = useToast();
  const groups: { day: string; items: Transaction[] }[] = [];
  const sorted = [...txs].sort((a, b) => (a.occurred_on === b.occurred_on ? b.created_at.localeCompare(a.created_at) : b.occurred_on.localeCompare(a.occurred_on)));
  for (const t of sorted) {
    const g = groups[groups.length - 1];
    if (g && g.day === t.occurred_on) g.items.push(t);
    else groups.push({ day: t.occurred_on, items: [t] });
  }
  const data = useData();
  const review = useTxReview();
  const del = async (t: Transaction) => {
    if (!data) return;
    const problem = await deleteProblem([t.id]);
    if (problem) return toast({ message: problem, tone: 'error' });
    if ((await review.ask({ data, before: t })) !== 'confirm') return;
    const changes = txPreview(data.accounts, data.transactions, t, undefined).changes;
    let undo;
    try {
      ({ undo } = await recordChanges(() => deleteTransactions([t.id])));
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
      return;
    }
    review.done('Deleted', t, changes, undo);
  };
  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => {
        const dayNet = g.items.reduce((s, t) => s + (t.type === 'income' && !t.debt_id ? t.amount_minor : t.type === 'expense' && !t.debt_id ? -t.amount_minor : 0), 0);
        return (
          <section key={g.day} className="mx-4">
            <h3 className="chrome mb-1.5 flex justify-between px-4 text-footnote uppercase text-label-2">
              <span>{dayLabel(g.day)}</span>
              {dayNet !== 0 && <Money value={dayNet} signed className="normal-case" />}
            </h3>
            <div className="card overflow-hidden">
              <AnimatePresence initial={false}>
                {g.items.map((t) => {
                  // Debt movements are managed from the debt itself, so the debt and its cash never drift apart.
                  const open = () => (t.debt_id ? openSheet({ kind: 'debtDetail', id: t.debt_id }) : openSheet({ kind: 'add', tx: t }));
                  const title = txTitle(t, accounts, debts, categories);
                  return (
                    <motion.div key={t.id} layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="sep">
                      <SwipeRow onDelete={t.debt_id ? undefined : () => void del(t)} onEdit={t.debt_id ? undefined : open}>
                        <button type="button" className="block w-full text-left active:bg-surface-3" onClick={open} aria-label={t.debt_id ? `Open ${title}` : `Edit ${title}`}>
                          <TxRow t={t} accounts={accounts} categories={categories} debts={debts} perspective={perspective} />
                        </button>
                      </SwipeRow>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </section>
        );
      })}
    </div>
  );
}
