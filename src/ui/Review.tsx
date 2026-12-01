import { AnimatePresence, motion } from 'framer-motion';
import { Eye, TriangleAlert } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSpring, SNAPPY } from '../lib/motion';
import { useApp } from '../lib/app';
import { Button } from './Button';
import { Money } from './Money';
import { useToast } from './Toast';
import { getConfirmPrefs } from '../db/confirmPrefs';
import { undoChanges, type UndoToken } from '../db/undo';
import { DEFAULT_CONFIRM_PREFS, type ConfirmKind, type ConfirmPrefs } from '../domain/confirm';
import type { Minor } from '../domain/types';

/**
 * Confirm before saving (v1.3.1): a review sheet that shows what a money change will do, then a
 * short receipt with Undo. Nothing is written until Confirm: callers await `review()` and only
 * write on 'confirm'. 'edit' goes back to the form with everything kept; 'cancel' drops it.
 */

export interface ReviewLine {
  label: ReactNode;
  value: ReactNode;
}

export interface ReviewSpec {
  kind: ConfirmKind;
  title: string;
  amount?: { value: Minor; tone?: 'income' | 'expense' | 'none' | 'auto'; signed?: boolean; caption?: string };
  lines: ReviewLine[];
  /** the stronger warning lines (large amount, going negative) */
  warnings?: string[];
  confirmLabel?: string;
  destructive?: boolean;
  /** offer Edit (back to the form); off for deletes */
  edit?: boolean;
}

export type ReviewAnswer = 'confirm' | 'edit' | 'cancel';

export interface ReceiptSpec {
  title: string;
  amount?: { value: Minor; tone?: 'income' | 'expense' | 'none' | 'auto'; signed?: boolean };
  lines?: ReviewLine[];
  /** what Undo reverses; no token, no Undo */
  undo?: UndoToken | null;
  undoneMessage?: string;
}

interface Ctx {
  review: (spec: ReviewSpec) => Promise<ReviewAnswer>;
  receipt: (spec: ReceiptSpec) => void;
  prefs: ConfirmPrefs;
}

const ReviewCtx = createContext<Ctx>({ review: async () => 'confirm', receipt: () => undefined, prefs: DEFAULT_CONFIRM_PREFS });
export const useReview = () => useContext(ReviewCtx);

export const RECEIPT_MS = 10_000;

export function ReviewProvider({ children }: { children: ReactNode }) {
  const prefs = useLiveQuery(() => getConfirmPrefs(), []) ?? DEFAULT_CONFIRM_PREFS;
  const [req, setReq] = useState<ReviewSpec | null>(null);
  const [rcpt, setRcpt] = useState<(ReceiptSpec & { id: number }) | null>(null);
  const resolver = useRef<(v: ReviewAnswer) => void>();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const seq = useRef(0);
  const timer = useRef<number>();

  const review = useCallback((spec: ReviewSpec) => {
    if (!prefsRef.current.on[spec.kind]) return Promise.resolve<ReviewAnswer>('confirm');
    // hide the keyboard so the whole review fits without scrolling
    (document.activeElement as HTMLElement | null)?.blur?.();
    resolver.current?.('edit');
    setReq(spec);
    return new Promise<ReviewAnswer>((res) => (resolver.current = res));
  }, []);

  const answer = (v: ReviewAnswer) => {
    resolver.current?.(v);
    resolver.current = undefined;
    setReq(null);
  };

  const receipt = useCallback((spec: ReceiptSpec) => {
    window.clearTimeout(timer.current);
    const id = ++seq.current;
    setRcpt({ ...spec, id });
    timer.current = window.setTimeout(() => setRcpt((cur) => (cur?.id === id ? null : cur)), RECEIPT_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  // a toast (an error, another undo) takes the top of the screen: the receipt steps aside
  useEffect(() => {
    const h = () => setRcpt(null);
    window.addEventListener('dreams:toast', h);
    return () => window.removeEventListener('dreams:toast', h);
  }, []);

  return (
    <ReviewCtx.Provider value={{ review, receipt, prefs }}>
      {children}
      {createPortal(
        <>
          <AnimatePresence>{req && <ReviewPanel key="review" spec={req} onAnswer={answer} />}</AnimatePresence>
          {/* one receipt at a time: a new one replaces the text in place */}
          <AnimatePresence>{rcpt && <Receipt key="receipt" spec={rcpt} onClose={() => setRcpt(null)} />}</AnimatePresence>
        </>,
        document.body,
      )}
    </ReviewCtx.Provider>
  );
}

/** Amounts blur with Hide balances; tapping "Show amounts" reveals them in this sheet only. */
function useReveal() {
  const { hide } = useApp();
  const [reveal, setReveal] = useState(false);
  return { hide, reveal, toggle: () => setReveal((r) => !r) };
}

function RevealButton({ hide, reveal, toggle }: ReturnType<typeof useReveal>) {
  if (!hide) return null;
  return (
    <button type="button" onClick={toggle} className="ml-auto flex min-h-[32px] items-center gap-1 text-footnote font-medium text-accent" aria-pressed={reveal}>
      <Eye size={15} /> {reveal ? 'Hide amounts' : 'Show amounts'}
    </button>
  );
}

function ReviewPanel({ spec, onAnswer }: { spec: ReviewSpec; onAnswer: (v: ReviewAnswer) => void }) {
  const t = useSpring();
  const r = useReveal();
  const edit = spec.edit ?? true;
  return (
    // z-300: over sheets (and the keyboard's toolbar), under the lock screen (z-400) so nothing shows while locked
    <div className="fixed inset-0 z-[300]" role="alertdialog" aria-modal="true" aria-label={spec.title}>
      <motion.div className="absolute inset-0" style={{ background: 'var(--dim)' }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => onAnswer(edit ? 'edit' : 'cancel')} />
      <motion.div
        className="absolute inset-x-0 bottom-0 rounded-t-[14px] bg-[var(--sheet-bg,var(--bg))] px-4 pt-3"
        style={{ paddingBottom: 'calc(var(--safe-bottom) + 12px)' }}
        initial={{ y: 420 }}
        animate={{ y: 0 }}
        exit={{ y: 420 }}
        transition={t}
        data-reveal={r.reveal}
        data-testid="review-sheet"
      >
        <div className="mx-auto mb-2 h-[5px] w-9 rounded-full bg-fill" aria-hidden />
        <div className="flex items-center">
          <h2 className="text-headline">{spec.title}</h2>
          <RevealButton {...r} />
        </div>
        {spec.amount && (
          <div className="mt-1">
            <Money value={spec.amount.value} signed={spec.amount.signed} tone={spec.amount.tone ?? 'none'} className="rounded-num block text-[34px] font-bold leading-[40px]" data-testid="review-amount" />
            {spec.amount.caption && <div className="text-footnote text-label-2">{spec.amount.caption}</div>}
          </div>
        )}
        <dl className="mt-2 rounded-card bg-surface px-4">
          {spec.lines.map((l, i) => (
            <div key={i} className="sep flex min-h-[38px] items-center justify-between gap-3 py-1.5" data-testid="review-line">
              <dt className="shrink-0 text-subhead text-label-2">{l.label}</dt>
              <dd className="min-w-0 truncate text-right text-subhead font-medium">{l.value}</dd>
            </div>
          ))}
        </dl>
        {spec.warnings && spec.warnings.length > 0 && (
          <div className="mt-2 flex gap-2 rounded-card bg-[color-mix(in_srgb,var(--warn)_16%,transparent)] px-3 py-2" role="alert" data-testid="review-warning">
            <TriangleAlert size={18} className="mt-0.5 shrink-0 text-warn" />
            <div className="text-footnote font-medium">{spec.warnings.map((w) => <p key={w}>{w}</p>)}</div>
          </div>
        )}
        <Button block className="mt-3" variant={spec.destructive ? 'destructive' : 'filled'} onClick={() => onAnswer('confirm')} autoFocus data-testid="review-confirm">
          {spec.confirmLabel ?? 'Confirm'}
        </Button>
        <div className="mt-2 flex gap-2">
          {edit && (
            <Button variant="gray" size="md" className="flex-1" onClick={() => onAnswer('edit')}>
              Edit
            </Button>
          )}
          <Button variant="plain" size="md" className="flex-1" onClick={() => onAnswer('cancel')}>
            Cancel
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

function Receipt({ spec, onClose }: { spec: ReceiptSpec & { id: number }; onClose: () => void }) {
  const t = useSpring(SNAPPY);
  const toast = useToast();
  const r = useReveal();
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    if (!spec.undo || busy) return;
    setBusy(true);
    try {
      await undoChanges(spec.undo);
      onClose();
      toast({ message: spec.undoneMessage ?? 'Undone' });
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  const first = spec.lines?.[0];
  return (
    // side gutters keep the top corners free: Settings on Home, Cancel / Save on sheets stay tappable
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[210] flex justify-center px-16" style={{ paddingTop: 'calc(var(--safe-top) + 6px)' }}>
      <motion.div
        role="status"
        aria-live="polite"
        initial={{ y: -100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: -100, opacity: 0 }}
        transition={t}
        drag="y"
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.6, bottom: 0.1 }}
        onDragEnd={(_, i) => i.offset.y < -20 && onClose()}
        data-reveal={r.reveal}
        className="pointer-events-auto flex w-full max-w-[420px] items-center gap-2 rounded-[18px] bg-[var(--toast-bg)] py-1.5 pl-2 pr-1 text-[var(--toast-fg)] shadow-float"
        data-testid="receipt"
      >
        <svg width="26" height="26" viewBox="0 0 34 34" aria-hidden className="shrink-0">
          <circle cx="17" cy="17" r="17" fill="var(--income, #34C759)" />
          <path d="M10 17.5l4.5 4.5L24 12.5" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="draw-check" />
        </svg>
        {/* tapping the receipt (not Undo) puts it away; Show amounts reveals it under Hide balances */}
        <button type="button" onClick={r.hide && !r.reveal ? r.toggle : onClose} className="min-w-0 flex-1 text-left" aria-label={`${spec.title}. ${r.hide && !r.reveal ? 'Show amounts' : 'Dismiss'}`} data-testid="receipt-body">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-subhead font-semibold">{spec.title}</span>
            {spec.amount && <Money value={spec.amount.value} signed={spec.amount.signed} tone={spec.amount.tone ?? 'none'} className="shrink-0 text-subhead font-semibold" />}
          </span>
          {first && (
            <span className="flex gap-1.5 text-footnote opacity-70" data-testid="receipt-line">
              <span className="truncate">{first.label}</span>
              <span className="shrink-0 font-medium">{first.value}</span>
            </span>
          )}
        </button>
        {spec.undo && spec.undo.changes.length > 0 && (
          <button type="button" onClick={undo} disabled={busy} className="min-h-[40px] shrink-0 rounded-full px-2 text-[15px] font-semibold text-accent active:opacity-60">
            Undo
          </button>
        )}
      </motion.div>
    </div>
  );
}
