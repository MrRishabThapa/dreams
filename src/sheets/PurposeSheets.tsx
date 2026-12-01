import { useState } from 'react';
import { Archive, Check, Plus } from 'lucide-react';
import { Sheet } from '../ui/Sheet';
import { Button, NavButton } from '../ui/Button';
import { Group, Row } from '../ui/List';
import { Icon, IconTile, PURPOSE_ICONS } from '../ui/Icon';
import { useToast } from '../ui/Toast';
import { useApp } from '../lib/app';
import { useData } from '../db/hooks';
import { createPurpose, movePurpose, PURPOSE_NAME_MAX, purposeNameProblem, setOutingPurpose, setPurposeArchived, updatePurpose } from '../db/purposes';
import { livePurposes, type PurposeLabel } from '../domain/purposes';
import { PALETTE } from '../lib/catalog';
import type { OutingPurpose } from '../domain/types';

const COLORS = Object.values(PALETTE);

/** Small inline purpose: icon tile + name. */
export function PurposeBadge({ p, size = 20 }: { p: PurposeLabel; size?: number }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" data-testid="purpose-badge">
      <IconTile name={p.icon} color={p.color} size={size} />
      <span className="truncate">{p.name}</span>
    </span>
  );
}

/**
 * The purpose picker on Going out: one row of chips that scrolls sideways, the selected one
 * filled, and "New" at the end.
 */
export function PurposeChips({ value, onChange, className = '' }: { value: string | null; onChange: (id: string) => void; className?: string }) {
  const data = useData();
  const { openSheet } = useApp();
  const list = livePurposes(data?.outing_purposes ?? []);
  return (
    <div className={`no-scrollbar flex shrink-0 gap-2 overflow-x-auto px-4 ${className}`} role="radiogroup" aria-label="Purpose" data-testid="purpose-chips">
      {list.map((p) => {
        const sel = value === p.id;
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={sel}
            onClick={() => onChange(p.id)}
            className={`pressable inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full pl-1.5 pr-3.5 text-[15px] font-medium ${sel ? 'text-on-accent' : 'bg-surface text-label shadow-card'}`}
            style={sel ? { background: p.color } : undefined}
          >
            <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full ${sel ? 'bg-white/25' : ''}`} style={sel ? undefined : { background: p.color, color: '#fff' }} aria-hidden>
              <Icon name={p.icon} size={14} />
            </span>
            {p.name}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => openSheet({ kind: 'purpose', onSaved: (p) => onChange(p.id) })}
        className="pressable inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] px-3.5 text-[15px] font-medium text-accent"
      >
        <Plus size={16} /> New purpose
      </button>
    </div>
  );
}

/* ---------------- pick for an outing ---------------- */

export function PickPurposeSheet({ open, onClose, outingId, z }: { open: boolean; onClose: () => void; outingId: string; z: number }) {
  const data = useData();
  const toast = useToast();
  const { openSheet } = useApp();
  const o = data?.outings.find((x) => x.id === outingId);
  const list = livePurposes(data?.outing_purposes ?? []);
  const pick = async (id: string) => {
    try {
      await setOutingPurpose(outingId, id);
      onClose();
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    }
  };
  return (
    <Sheet open={open} onClose={onClose} z={z} title="Purpose" label="Pick purpose" detents={['medium', 'large']} right={<NavButton onClick={onClose}>Done</NavButton>}>
      <Group className="mt-2" footer="Why you went out. Change it any time; the money doesn’t move.">
        {list.map((p) => (
          <Row key={p.id} icon={<IconTile name={p.icon} color={p.color} />} title={p.name} onPress={() => void pick(p.id)}>
            {o?.purpose_id === p.id && <Check size={20} className="text-accent" strokeWidth={2.6} />}
          </Row>
        ))}
        <Row
          icon={<span className="flex h-[30px] w-[30px] items-center justify-center text-accent"><Plus size={22} /></span>}
          title="New purpose"
          accent
          onPress={() => openSheet({ kind: 'purpose', onSaved: (p) => void pick(p.id) })}
        />
      </Group>
    </Sheet>
  );
}

/* ---------------- Settings → Outing purposes ---------------- */

export function PurposesSheet({ open, onClose, z }: { open: boolean; onClose: () => void; z: number }) {
  const data = useData();
  const { openSheet } = useApp();
  const toast = useToast();
  const all = data?.outing_purposes ?? [];
  const list = livePurposes(all);
  const archived = livePurposes(all, true).filter((p) => p.archived);
  const unarchive = async (p: OutingPurpose) => {
    await setPurposeArchived(p.id, false);
    toast({ message: `${p.name} is back in the picker` });
  };
  return (
    <Sheet open={open} onClose={onClose} z={z} title="Outing Purposes" label="Outing purposes" right={<NavButton bold onClick={onClose}>Done</NavButton>}>
      <Group className="mt-2" footer="Shown when you tap Going out, in this order. Tap one to rename it or change its icon and colour.">
        {list.map((p, i) => (
          <div key={p.id} className="row sep flex min-h-[44px] items-center bg-surface">
            <button type="button" onClick={() => openSheet({ kind: 'purpose', purpose: p })} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 pl-4 text-left active:bg-surface-3">
              <IconTile name={p.icon} color={p.color} />
              <span className="row-body flex min-h-[44px] flex-1 items-center truncate py-2.5 text-body">{p.name}</span>
            </button>
            <span className="row-body flex self-stretch pr-2">
              <button type="button" aria-label={`Move ${p.name} up`} disabled={i === 0} onClick={() => void movePurpose(p.id, -1)} className="flex h-11 w-10 items-center justify-center text-label-2 disabled:opacity-25">↑</button>
              <button type="button" aria-label={`Move ${p.name} down`} disabled={i === list.length - 1} onClick={() => void movePurpose(p.id, 1)} className="flex h-11 w-10 items-center justify-center text-label-2 disabled:opacity-25">↓</button>
            </span>
          </div>
        ))}
      </Group>
      <Group className="mt-6">
        <Row icon={<span className="flex h-[30px] w-[30px] items-center justify-center text-accent"><Plus size={22} /></span>} title="New Purpose" accent onPress={() => openSheet({ kind: 'purpose' })} />
      </Group>
      {archived.length > 0 && (
        <Group header="Archived" className="mt-6" footer="Not in the picker. Outings that used them keep their name.">
          {archived.map((p) => (
            <Row key={p.id} icon={<IconTile name={p.icon} color={p.color} />} title={p.name} value={<span className="text-accent">Unarchive</span>} onPress={() => void unarchive(p)} />
          ))}
        </Group>
      )}
    </Sheet>
  );
}

/* ---------------- new / edit ---------------- */

export function PurposeSheet({ open, onClose, purpose, onSaved, z }: { open: boolean; onClose: () => void; purpose?: OutingPurpose; onSaved?: (p: OutingPurpose) => void; z: number }) {
  const data = useData();
  const toast = useToast();
  const [name, setName] = useState(purpose?.name ?? '');
  const [icon, setIcon] = useState(purpose?.icon ?? 'map-pin');
  const [color, setColor] = useState(purpose?.color ?? PALETTE.violet);
  const problem = purposeNameProblem(name, data?.outing_purposes ?? [], purpose?.id);
  const clash = !!name.trim() && !!problem;

  const saveIt = async () => {
    if (problem) return;
    try {
      if (purpose) await updatePurpose(purpose.id, { name, icon, color });
      else onSaved?.(await createPurpose({ name, icon, color }));
      toast({ message: purpose ? 'Purpose saved' : `${name.trim()} added` });
      onClose();
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    }
  };

  const archive = async () => {
    if (!purpose) return;
    try {
      await setPurposeArchived(purpose.id, true);
      onClose();
      toast({ message: `${purpose.name} archived. Old outings keep it.`, action: { label: 'Undo', onPress: () => void setPurposeArchived(purpose.id, false) } });
    } catch (e) {
      toast({ message: (e as Error).message, tone: 'error' });
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      z={z}
      title={purpose ? 'Edit Purpose' : 'New Purpose'}
      label={purpose ? 'Edit purpose' : 'New purpose'}
      left={<NavButton onClick={onClose}>Cancel</NavButton>}
      right={<NavButton bold disabled={!!problem} onClick={saveIt}>{purpose ? 'Save' : 'Add'}</NavButton>}
    >
      <div className="flex justify-center pb-5 pt-2"><IconTile name={icon} color={color} size={64} /></div>
      <Group footer={clash ? problem : undefined}>
        <label className="row sep flex min-h-[44px] items-center bg-surface pl-4">
          <input autoFocus={!purpose} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. Tuition" aria-label="Purpose name" maxLength={PURPOSE_NAME_MAX} enterKeyHint="done" onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} className="row-body h-11 flex-1 bg-transparent pr-4 text-[17px] outline-none placeholder:text-label-3" />
        </label>
      </Group>
      <Group header="Color" className="mt-6">
        <div className="grid grid-cols-7 gap-2 p-3" role="radiogroup" aria-label="Color">
          {COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} onClick={() => setColor(c)}
              className={`mx-auto h-10 w-10 rounded-full ${color === c ? 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--surface)]' : ''}`} style={{ background: c }} />
          ))}
        </div>
      </Group>
      <Group header="Icon" className="mt-6">
        <div className="grid grid-cols-7 gap-1 p-2" role="radiogroup" aria-label="Icon">
          {PURPOSE_ICONS.map((i) => (
            <button key={i} type="button" role="radio" aria-checked={icon === i} aria-label={i} onClick={() => setIcon(i)}
              className={`flex h-11 items-center justify-center rounded-ctl ${icon === i ? 'bg-accent text-on-accent' : 'text-label-2 active:bg-fill'}`}>
              <Icon name={i} size={21} />
            </button>
          ))}
        </div>
      </Group>
      {purpose && (
        <div className="mx-4 mt-8">
          <Button variant="gray" size="md" block onClick={archive}><Archive size={18} /> Archive Purpose</Button>
        </div>
      )}
    </Sheet>
  );
}
