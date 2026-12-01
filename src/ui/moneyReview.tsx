import { useCallback } from 'react';
import { ArrowRight } from 'lucide-react';
import { Money } from './Money';
import { useReview, type ReviewAnswer, type ReviewLine } from './Review';
import { useApp } from '../lib/app';
import type { Data } from '../db/hooks';
import { entryAmounts, largeAmount, negativeWarnings, txPreview, type BalanceChange, type ConfirmKind, type TxShape } from '../domain/confirm';
import { formatMoney } from '../domain/money';
import { dayLabel } from '../domain/dates';
import type { Minor, Transaction } from '../domain/types';

/** "Rs 1,000 → Rs 750" */
export function BalanceMove({ c }: { c: Pick<BalanceChange, 'before' | 'after'> }) {
  return (
    <span className="inline-flex items-center gap-1">
      <Money value={c.before} className="text-label-2" />
      <ArrowRight size={13} className="shrink-0 text-label-2" aria-label="to" />
      <Money value={c.after} className={c.after < 0 ? 'text-expense' : ''} />
    </span>
  );
}

export const balanceLines = (changes: BalanceChange[]): ReviewLine[] => changes.map((c) => ({ label: c.account.name, value: <BalanceMove c={c} /> }));

export interface TxReviewInput {
  data: Data;
  /** the row being edited or deleted */
  before?: Transaction;
  /** what will be saved; undefined = delete */
  after?: TxShape & { occurred_on: string; category_name?: string | null; note?: string };
  purposeName?: string | null;
  title?: string;
}

const KIND: Record<Transaction['type'], ConfirmKind> = { expense: 'expense', income: 'income', transfer: 'transfer', adjust: 'rebalance' };

/** Review for adding, editing or deleting one transaction. Same numbers as the write will produce. */
export function useTxReview() {
  const { review, receipt, prefs } = useReview();
  const { symbol } = useApp();
  const fmt = useCallback((v: Minor) => formatMoney(v, { symbol }), [symbol]);

  const ask = useCallback(
    (x: TxReviewInput): Promise<ReviewAnswer> => {
      const shape = x.after ?? x.before!;
      const p = txPreview(x.data.accounts, x.data.transactions, x.before, x.after);
      const del = !x.after;
      const lines: ReviewLine[] = [];
      if (shape.type !== 'transfer' && shape.type !== 'adjust' && 'category_name' in shape && shape.category_name) lines.push({ label: 'Category', value: shape.category_name });
      lines.push(...balanceLines(p.changes));
      lines.push({ label: 'Date', value: dayLabel(shape.occurred_on) });
      if (x.purposeName) lines.push({ label: 'Outing', value: x.purposeName });
      const note = (x.after?.note ?? x.before?.note ?? '').trim();
      if (note) lines.push({ label: 'Note', value: note });
      if (p.netWorthDelta !== 0 && shape.type === 'transfer') lines.push({ label: 'Net worth', value: <Money value={p.netWorthDelta} signed /> });
      const warnings = [...negativeWarnings(p.changes, fmt)];
      if (!del && shape.type !== 'adjust') {
        const big = largeAmount(shape.amount_minor, entryAmounts(x.data.transactions.filter((t) => t.id !== x.before?.id)), prefs, fmt);
        if (big) warnings.unshift(big);
      }
      const verb = shape.type === 'income' ? 'income' : shape.type === 'transfer' ? 'transfer' : shape.type === 'adjust' ? 'adjustment' : 'expense';
      return review({
        kind: del ? 'delete' : KIND[shape.type],
        title: x.title ?? (del ? `Delete this ${verb}?` : x.before ? `Save changes to this ${verb}?` : `Add ${verb}?`),
        amount: {
          value: shape.amount_minor,
          signed: shape.type === 'adjust',
          tone: shape.type === 'income' ? 'income' : 'none',
          caption: del ? 'Balances go back as if it never happened.' : undefined,
        },
        lines,
        warnings,
        destructive: del,
        edit: !del,
        confirmLabel: del ? 'Delete' : 'Confirm',
      });
    },
    [review, prefs, fmt],
  );

  /** Receipt after a confirmed write: the new balance of every account it touched, and Undo. */
  const done = useCallback(
    (title: string, shape: TxShape, changes: BalanceChange[], undo: import('../db/undo').UndoToken | null) =>
      receipt({
        title,
        amount: { value: shape.amount_minor, signed: shape.type === 'adjust', tone: shape.type === 'income' ? 'income' : 'none' },
        lines: changes.map((c) => ({ label: c.account.name, value: <Money value={c.after} className={c.after < 0 ? 'text-expense' : ''} /> })),
        undo,
      }),
    [receipt],
  );

  return { ask, done, receipt, fmt };
}
