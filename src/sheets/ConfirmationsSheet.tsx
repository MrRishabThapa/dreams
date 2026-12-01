import { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { Sheet } from '../ui/Sheet';
import { NavButton } from '../ui/Button';
import { Group, Row } from '../ui/List';
import { Toggle } from '../ui/bits';
import { useToast } from '../ui/Toast';
import { useActionSheet } from '../ui/ActionSheet';
import { useReview } from '../ui/Review';
import { useApp } from '../lib/app';
import { setConfirmOn, setLargeLimit } from '../db/confirmPrefs';
import { CONFIRM_KINDS, GUARDED, type ConfirmKind } from '../domain/confirm';
import { formatMoney, parseMoney } from '../domain/money';

const bare = (v: number) => formatMoney(v, { bare: true }).replace(/,/g, '');

/** Settings → Confirmations: which money changes ask before saving, and what counts as a big amount. */
export function ConfirmationsSheet({ open, onClose, z }: { open: boolean; onClose: () => void; z: number }) {
  const { prefs } = useReview();
  const { symbol } = useApp();
  const ask = useActionSheet();
  const toast = useToast();
  const [limit, setLimit] = useState(bare(prefs.largeLimit));
  useEffect(() => setLimit(bare(prefs.largeLimit)), [prefs.largeLimit]);

  const toggle = async (kind: ConfirmKind, on: boolean) => {
    if (!on && GUARDED.includes(kind)) {
      const label = CONFIRM_KINDS.find((k) => k.kind === kind)!.label.toLowerCase();
      const a = await ask({
        title: `Stop confirming ${label}?`,
        message: kind === 'delete' ? 'Deletes will happen on the first tap. You can still Undo for a few seconds.' : 'These change balances in ways that are easy to miss. Without a review, a typo goes straight into your numbers.',
        options: [{ label: 'Turn Off', value: 'off', destructive: true }],
      });
      if (a !== 'off') return;
    }
    await setConfirmOn(kind, on);
  };

  const saveLimit = async () => {
    const v = parseMoney(limit);
    if (v === null || v <= 0) {
      setLimit(bare(prefs.largeLimit));
      return toast({ message: 'Enter an amount above 0', tone: 'error' });
    }
    if (v !== prefs.largeLimit) await setLargeLimit(v);
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      z={z}
      title="Confirmations"
      label="Confirmations"
      left={
        <NavButton onClick={onClose} className="-ml-2 flex items-center" aria-label="Back to Settings">
          <ChevronLeft size={26} strokeWidth={2.4} className="-mr-0.5" aria-hidden />
          Settings
        </NavButton>
      }
    >
      <Group header="Ask before saving" className="mt-2" footer="A review shows what will change before anything is saved: the amount, each balance before and after, and warnings. After saving you can Undo for 10 seconds.">
        {CONFIRM_KINDS.map((k) => (
          <Row key={k.kind} title={k.label} subtitle={k.hint}>
            <Toggle checked={prefs.on[k.kind]} onChange={(v) => void toggle(k.kind, v)} label={`Confirm ${k.label}`} />
          </Row>
        ))}
      </Group>
      <Group header="Big amounts" className="mt-6" footer={`Anything above this, or about ${prefs.largeMultiple}× your usual entry, gets a stronger warning in the review.`}>
        <label className="row sep flex min-h-[44px] items-center bg-surface pl-4">
          <span className="row-body flex flex-1 items-center gap-3 pr-4">
            <span className="flex-1 text-body">Warn above</span>
            <span className="text-label-2">{symbol}</span>
            <input
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              onBlur={() => void saveLimit()}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              inputMode="decimal"
              enterKeyHint="done"
              aria-label="Warn above"
              className="money h-11 w-32 bg-transparent text-right text-[17px] text-label-2 outline-none"
            />
          </span>
        </label>
      </Group>
    </Sheet>
  );
}
