import { motion } from 'framer-motion';
import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AppProvider, useApp, type SheetEntry } from './lib/app';
import { ToastProvider } from './ui/Toast';
import { ActionSheetProvider } from './ui/ActionSheet';
import { ReviewProvider } from './ui/Review';
import { TabBar, type Tab } from './ui/TabBar';
import { UpdateBanner } from './ui/UpdateBanner';
import { AppLockGate } from './ui/AppLock';
import { SyncBanner } from './ui/SyncBanner';
import { SyncSheet } from './sheets/SyncSheet';
import { initSync } from './sync/controller';
import { AppLockSheet } from './sheets/AppLockSheet';
import { CategoriesSheet, CategorySheet } from './sheets/CategorySheets';
import { PatchNotesSheet } from './sheets/PatchNotesSheet';
import { Home } from './screens/Home';
import { MoneyScreen } from './screens/Money';
import { DreamsScreen } from './screens/Dreams';

// The audit (charts, exports) is loaded on first use to keep the first load small.
const AuditScreen = lazy(() => import('./screens/Audit').then((m) => ({ default: m.AuditScreen })));
// The statement importer is only needed when importing.
const ImportSheet = lazy(() => import('./sheets/ImportSheet').then((m) => ({ default: m.ImportSheet })));
const CategoryTxsSheet = lazy(() => import('./screens/Audit').then((m) => ({ default: m.CategoryTxsSheet })));
import { Onboarding } from './screens/Onboarding';
import { AddSheet } from './sheets/AddSheet';
import { AccountDetailSheet, AccountSheet, CorrectSheet, PickAccountSheet } from './sheets/AccountSheets';
import { SettingsSheet } from './sheets/SettingsSheet';
import { DebtDetailSheet, DebtSheet, PaymentSheet } from './sheets/DebtSheets';
import { DreamDetailSheet, DreamMoneySheet, DreamSheet } from './sheets/DreamSheets';
import { getMeta, migrateCategories } from './db/repo';
import { migrateCashPlaces } from './db/outings';
import { seedPurposes } from './db/purposes';
import { ConfirmationsSheet } from './sheets/ConfirmationsSheet';
import { PickPurposeSheet, PurposeSheet, PurposesSheet } from './sheets/PurposeSheets';
import { EndOutingSheet, GoOutSheet, OutingDetailSheet, OutingsSheet } from './sheets/OutingSheets';
import { db } from './db/db';

export function App() {
  return (
    <AppProvider>
      <ToastProvider>
        <ActionSheetProvider>
          <ReviewProvider>
            <AppLockGate>
              <Root />
            </AppLockGate>
          </ReviewProvider>
          <UpdateBanner />
        </ActionSheetProvider>
      </ToastProvider>
    </AppProvider>
  );
}

function Root() {
  const onboarded = useLiveQuery(async () => {
    const flag = await getMeta('onboarded', false);
    return flag && (await db.accounts.count()) > 0;
  }, []);
  if (onboarded === undefined) return null;
  if (!onboarded) return <Onboarding onDone={() => undefined} />;
  return <Shell />;
}

const TABS: Tab[] = ['home', 'money', 'dreams', 'audit'];

function readTab(): Tab {
  try {
    const t = sessionStorage.getItem('dreams.tab') as Tab | null;
    return t && TABS.includes(t) ? t : 'home';
  } catch {
    return 'home';
  }
}

function Shell() {
  const [tab, setTab] = useState<Tab>(readTab);
  const { openSheet, sheets } = useApp();

  const go = (t: Tab) => {
    if (t === tab) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setTab(t);
    window.scrollTo(0, 0);
    try {
      sessionStorage.setItem('dreams.tab', t);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    // new default categories first (stable ids, so a sync right after never duplicates them)
    // and Home / Wallet cash places (stable Wallet id, same reason)
    void migrateCategories()
      .catch(() => undefined)
      .then(() => migrateCashPlaces().catch(() => undefined))
      // default outing purposes (stable ids too)
      .then(() => seedPurposes().catch(() => undefined))
      .then(() => initSync());
  }, []);

  useEffect(() => {
    const h = (e: Event) => go((e as CustomEvent<Tab>).detail);
    window.addEventListener('dreams:tab', h);
    return () => window.removeEventListener('dreams:tab', h);
  });

  return (
    <>
      {/* Keyed fade-in only. No exit/wait: AnimatePresence mode="wait" could stall on rapid
          tab switches and leave the content blank. */}
      <motion.main key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
        {tab === 'home' && <Home />}
        {tab === 'money' && <MoneyScreen />}
        {tab === 'dreams' && <DreamsScreen />}
        {tab === 'audit' && (
          <Suspense fallback={null}>
            <AuditScreen />
          </Suspense>
        )}
      </motion.main>
      <TabBar tab={tab} onTab={go} onAdd={() => openSheet({ kind: 'add' })} />
      <SyncBanner />
      {sheets.map((s, i) => (
        <SheetFor key={s.key} entry={s} z={i} />
      ))}
    </>
  );
}

function SheetFor({ entry, z }: { entry: SheetEntry; z: number }) {
  const { closeSheet } = useApp();
  const close = () => closeSheet(entry.key);
  const { req, open } = entry;
  switch (req.kind) {
    case 'add':
      return <AddSheet open={open} onClose={close} z={z} tx={req.tx} type={req.type} accountId={req.accountId} outingId={req.outingId} />;
    case 'goOut':
      return <GoOutSheet open={open} onClose={close} z={z} />;
    case 'endOuting':
      return <EndOutingSheet open={open} onClose={close} z={z} id={req.id} />;
    case 'outings':
      return <OutingsSheet open={open} onClose={close} z={z} />;
    case 'outing':
      return <OutingDetailSheet open={open} onClose={close} z={z} id={req.id} justEnded={req.justEnded} />;
    case 'account':
      return <AccountSheet open={open} onClose={close} z={z} account={req.account} />;
    case 'accountDetail':
      return <AccountDetailSheet open={open} onClose={close} z={z} id={req.id} />;
    case 'correct':
      return <CorrectSheet open={open} onClose={close} z={z} account={req.account} />;
    case 'import':
      return (
        <Suspense fallback={null}>
          <ImportSheet open={open} onClose={close} z={z} accountId={req.accountId} />
        </Suspense>
      );
    case 'pickAccount':
      return <PickAccountSheet open={open} onClose={close} z={z} title={req.title} exclude={req.exclude} onPick={req.onPick} />;
    case 'settings':
      return <SettingsSheet open={open} onClose={close} z={z} />;
    case 'debt':
      return <DebtSheet open={open} onClose={close} z={z} debt={req.debt} direction={req.direction} />;
    case 'debtDetail':
      return <DebtDetailSheet open={open} onClose={close} z={z} id={req.id} />;
    case 'payment':
      return <PaymentSheet open={open} onClose={close} z={z} debtId={req.debtId} />;
    case 'dream':
      return <DreamSheet open={open} onClose={close} z={z} dream={req.dream} />;
    case 'dreamDetail':
      return <DreamDetailSheet open={open} onClose={close} z={z} id={req.id} />;
    case 'dreamMoney':
      return <DreamMoneySheet open={open} onClose={close} z={z} dreamId={req.dreamId} mode={req.mode} />;
    case 'categories':
      return <CategoriesSheet open={open} onClose={close} z={z} />;
    case 'confirmations':
      return <ConfirmationsSheet open={open} onClose={close} z={z} />;
    case 'purposes':
      return <PurposesSheet open={open} onClose={close} z={z} />;
    case 'purpose':
      return <PurposeSheet open={open} onClose={close} z={z} purpose={req.purpose} onSaved={req.onSaved} />;
    case 'pickPurpose':
      return <PickPurposeSheet open={open} onClose={close} z={z} outingId={req.outingId} />;
    case 'category':
      return <CategorySheet open={open} onClose={close} z={z} category={req.category} type={req.type} onSaved={req.onSaved} />;
    case 'patchNotes':
      return <PatchNotesSheet open={open} onClose={close} z={z} />;
    case 'sync':
      return <SyncSheet open={open} onClose={close} z={z} />;
    case 'appLock':
      return <AppLockSheet open={open} onClose={close} z={z} />;
    case 'categoryTxs':
      return (
        <Suspense fallback={null}>
          <CategoryTxsSheet open={open} onClose={close} z={z} month={req.month} keyId={req.key} name={req.name} />
        </Suspense>
      );
  }
}
