# Changelog

## v1.3.1 (2026-12-01)

**Outing purposes**
- **Going out** has a row of purpose chips (icon + colour, scrolls sideways): School, Gym, Shopping, Work, Friends,
  Family, Food, Errand, Travel, Other. The last one used is preselected. "Where to?" stays as a small optional note.
- **New purpose** (name, Lucide icon, colour) from the picker; **Settings → Outing purposes** to rename, recolour,
  reorder and archive. Archived purposes leave the picker; old outings keep their label.
- Defaults are seeded once per install with stable ids (`stableId('dreams:purpose:<name>')`) and an old timestamp,
  so two devices never make duplicates and his edits always win. Seeding never touches a row that exists (even
  renamed, archived or deleted) or a purpose with the same name or an alias.
- Each outing stores `purpose_id` and `purpose_name` (denormalised). It can be changed while out (tap it on the
  Outside card) or later (outing summary). Shown on the Outside card, history rows, Outside now and Welcome Home.
- **Insights**: Outings history has a purpose filter and per-purpose totals (spent, average per trip, trips,
  untracked); the monthly audit's Going out card lists each purpose ("School Rs X · 12 trips"), also in the text
  export. Display only: it sums to the Going out total and is never added again.

**Confirm before saving**
- A review sheet before **expenses, income, transfers** (new and edits), **rebalance** (Correct balance, Update
  value, eSewa Update balance), **debts** (new, edit, payment), **outings** (start and end), **eSewa imports** and
  **deleting a transaction** (edit sheet, swipe, debt payment). It shows the amount, category, each account's
  balance before → after, date, outing purpose and note; rebalance adds the difference, how it's recorded and net
  worth before → after; imports show count, money in / out and duplicates skipped.
- **Confirm**, **Edit** (back to the form, everything kept) or **Cancel** (nothing written). Nothing is written
  before Confirm. The keyboard is put away so a normal expense fits on an iPhone X without scrolling.
- A stronger warning when an amount is above a limit (default Rs 50,000) or about 10× his median entry, or when it
  would take an account below zero.
- After saving, a **receipt** (check mark, amount, new balance) with **Undo** for 10 s. Undo restores every row the
  save created or changed exactly (newer timestamp, marked for sync), so it syncs too.
- **Settings → Confirmations**: a toggle per type (all on by default); turning off rebalance, deletes or imports asks
  first. The big-amount limit is editable. Kept on the device, not synced.
- Hide balances blurs the numbers in the review and receipt, with **Show amounts**. The review sits under the lock
  screen, so nothing shows while locked.
- An email confirmation isn't possible: Dreams is offline-first with no mail server, so it's in-app only.

**Also**
- Patch notes can give a release a nickname: v1.3.0 is the **Outgoing update**.

## v1.3.0 (2026-11-29)

**Going out sessions**
- **Going out** on Home asks "How much are you taking?" (keypad, defaults to the last amount, quick chips Rs 100 /
  200 / 500 / All, never more than what's at home). It writes one **transfer** Cash at home → Cash in wallet tagged
  with the outing, so net worth doesn't move. Only one outing can be active.
- While out, an **Outside** card on Home shows the timer, what was carried, spent so far and the wallet now, with
  **Add expense** and **Received** (the normal Add sheet, Wallet preselected, tagged "While out"; any category,
  including custom ones). The + button also defaults to the Wallet while out.
- **I'm home** asks what's left in the wallet, prefilled with the expected amount (live wallet balance =
  before + carried + received − spent). Equal: the rest goes home. Different: the difference is shown
  ("Rs 20 unaccounted") and logged as an **expense** (category **Untracked cash**, or any other) by default, or as an
  **adjustment**; extra cash can be **income** or an adjustment. It is never dropped. **Keep Rs ___ in wallet**
  leaves some there; the next outing then offers a top-up from home (0 allowed).
- **Discard outing** reverses the top-up when nothing was logged. After 12 h, Home asks **"Still outside?"**.

**Home vs wallet cash**
- Cash is two accounts with `cash_role` home / wallet. On first start of v1.3.0 the existing cash account becomes
  **Cash at home** (a plain "Cash" name is renamed; a custom name is kept) and **Cash in wallet** is created at
  Rs 0 with a stable id (same on every device; never recreated if deleted). Net worth is unchanged.
- Home shows **Cash: Home Rs X · Wallet Rs Y** in a plain card; hide-balances and the app lock apply as everywhere.

**Outing history**
- **Money → Cash → Outings** (and Outings on either cash account): date, time, duration, spent, untracked; tap for
  carried, received, returned, kept, unaccounted and everything logged while out.
- The monthly audit adds a small **Going out** section ("Spent outside Rs X across N outings", received, untracked),
  also in the text export. It's display only: those are already normal expenses.

**Untracked cash**
- A missing difference becomes an "Untracked cash" expense (created on demand, stable id) so the month's spending
  stays honest; choosing adjustment records a correction instead (not income or spending).

**Safer deletes**
- Deleting an entry that would leave a Wallet below zero is blocked with a clear message, and an outing's own
  transfers can't be deleted on their own (discard the outing instead). Editing or deleting an outing expense
  updates the expected balance.

**Sync**
- New synced table `outings` plus `accounts.cash_role` and `transactions.outing_id` (run the SQL in DEPLOY.md
  first). Only rows that belong to an outing carry `outing_id`.
- A table the server doesn't have yet now only skips that table on **pull** too (before, only push was resilient);
  Settings → Sync shows the full SQL, which now comes straight from `supabase/migrations/`.

## v1.2.2.1 (package 1.2.3, 2026-11-26)

**Profit graph fix**
- Bug: the graph plotted the change in *net worth*, so a balance correction counted as profit. On the iPhone, the
  graph showed +Rs 1,623 while the month card said Saved −Rs 80: about Rs 1,703 of corrections (most likely an eSewa
  "Update balance" or a "Correct balance"), which change net worth but aren't income.
- Now: profit = income − spending + investment gain/loss over the range, by each transaction's own local date.
  Corrections, transfers, debt-linked transactions, opening balances, deleted rows and rows on deleted accounts are
  left out. A calendar month on the graph equals that month's Saved (+ investment gain/loss) in the audit.

**Header fix**
- The greeting showed twice while scrolling: Home's solid top bar let the large greeting show through under the
  compact one. The bar is blurred again, and the large title fades out as the compact "Good …, Name" fades in.

**Plain graph card**
- The Home graph card is back to the plain card style (no glass, sheen or glow). The graph itself is unchanged.

**Sync reliability**
- A server that lacks a column the app sends (e.g. `user_settings.display_name` before the v1.2.2 SQL) no longer
  stops the sync: only that table waits (its rows stay pending), everything else pushes and pulls.
- Sync checks the newer columns once per start; Settings → Sync shows **Server: Needs an update** with the exact SQL.
- `supabase/schema.sql` ends with an idempotent schema-changes block plus `notify pgrst, 'reload schema'`;
  DEPLOY.md has "Schema changes: run before deploying a client that uses new columns".
- Lock settings (PIN hash, Face ID credential id, auto-lock) are device-only and never in `user_settings` or the payload (tested).

**Version name:** shown as v1.2.2.1; package.json is 1.2.3 (npm needs semver, and 1.2.2-1 would sort before 1.2.2).

## v1.2.2 (2026-11-26)

**Profit graph**
- The main Home card switches between **Balance** and **Graph** (remembered on the device).
- Graph: profit or loss day by day for **1W · 1M · 3M · 1Y · All**. Profit is the change in net worth since the day
  before the range starts, the same figure as the monthly audit's net-worth change, so a whole month on the graph
  always equals that month in the audit. Own-account transfers change nothing; a debt opened with cash nets to zero.
  Quiet days carry the previous value. A range starts at the first recorded day if that's later.
- Stock-style: green above the dashed zero line, red below, split exactly where the line crosses zero, with a fading
  area fill. Headline with ▲/▼, +/− and the % change (en-IN grouping). Drag across to scrub: cursor, dot, and a
  tooltip with the date, profit and that day's income and spending; let go to return to today. Vertical swipes
  still scroll. Draw-in animation (none with Reduce Motion). Needs two days of data; until then a short note.
- One pass over the ledger per data change, then cheap per range.

**Personal greeting**
- "Good morning / afternoon / evening / night" by local hour (night is 21:00–05:00), with your name on its own line
  (long names truncate). Updates on resume.
- Settings → **Profile → Your name** (synced, `user_settings.display_name`). Home asks once if it's empty;
  "Not now" doesn't ask again.
- **Supabase:** run `supabase/migrations/20261126_user_settings_display_name.sql` before setting a name on a synced device.

**Frosted cards**
- The main Home card is frosted glass: translucent, blurred, inner highlight, violet-tinted shadow, a soft sheen
  behind it and a faint grain. Solid with Reduce Transparency or without `backdrop-filter`. Home's top bar is
  now solid instead of blurred, so the page keeps to two blurred surfaces (this card and the tab bar).

## v1.2.1 (2026-11-26)

**Categories**
- New category from the Add sheet: a **New** tile at the end of the category grid (expense or income) opens the
  editor (name, icon, colour). The new category is selected right away and the entry keeps its amount, date and note.
  Rename, recolour, reorder and delete (soft: past transactions keep the name) stay in Settings → Categories.
- More default categories: Repairs & Maintenance, Watch & Accessories, Hobbies, Gadgets & Electronics, Subscriptions,
  Groceries, Eating Out, Clothing, Personal Care, Internet & Mobile data, Gifts & Donations, Fees & Charges, Insurance, Taxes.
  Existing installs get only the ones they don't have (matched by name or a close alias such as Transport for
  Travel & Transport, deleted ones included). Existing categories are never changed. Default categories use the same id on every device,
  and their timestamp is older than any edit, so two devices never duplicate them and a rename on one wins.
- Picker: most-used first. Past 12 categories it folds to 10 tiles with **More**, and a search box appears when expanded.
- More icons (watch, cart, wrench, umbrella, sparkles…) and violet/purple colours.
- The audit, charts and statement import read categories from the table, so new and custom ones work there with no code change.

**Patch notes**
- Settings → About → **Patch notes**: the current version (from package.json at build time) and one card per release,
  newest first, with New / Improved / Fixed lists. Data in `src/data/patchNotes.ts`.
- The build fails if package.json's version and the newest patch-notes entry disagree.

## v1.2.0 (2026-11-26)

**eSewa and other e-wallets**
- Update balance (reconcile): type the balance from the eSewa app. The difference is saved as an
  `adjust` correction, so it's excluded from income and spending and shows under Corrections in the audit.
  Confirming an unchanged balance writes nothing. "Balance last confirmed N days ago" nudge after a week.
- Statement import: CSV file (delimiter and header detected, title lines skipped) or pasted text
  (one transaction per line). Manual column mapping (date, description, debit, credit or a signed
  amount, balance, reference, date order), remembered per layout. Preview with duplicates marked,
  rows that can't be read, a category per row, and a tie-out against the statement's closing balance.
  Dedupe by account, date, signed amount, and reference or description hash, so re-importing is safe.
  Description → category rules are learned. Everything is parsed on the device; Undo after import.
- Wallet audit on the account screen and as its own section in the monthly audit (and text export):
  opening, total in, total out, closing, transfers, corrections, fees, top categories and merchants,
  month-over-month. The net-worth identity is unchanged.
- No eSewa login or scraping; no eSewa password, MPIN, OTP or token is ever stored.

**Face ID app lock**
- Lock with Face ID via the WebAuthn platform authenticator (user verification required, rpId = host).
  The PIN is always the fallback; new PINs are 6 digits (existing 4-digit PINs keep working).
- Face ID is asked for automatically on the lock screen, with an "Unlock with Face ID" button.
- Forgot PIN: sign in with the sync account's email and password, then choose a new PIN. No local data is erased.
- Only the credential id is stored, device-local (never synced or backed up). The UI says plainly
  this is a screen lock, not encryption.
- Fix: the Forgot PIN choices appeared under the lock screen and couldn't be tapped.

## v1.1.0 (2026-11-25)
- Supabase sync (email + password, push/pull with cursors, auto-sync off by default), Cloudflare build env fix.

## v1.0.0 (2026-11-25)
- First release: accounts, transactions, debts, dreams, monthly audit, backup, app lock, PWA.
