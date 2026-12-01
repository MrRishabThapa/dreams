# Contributing

## Every change
- Work on `main`. One file per commit, with a message that says what changed in that file.
- Money is integer paisa, deletes are soft (`deleted_at`), and every write goes through `src/db/repo.ts`
  so `updated_at` and the sync `dirty` flag are set.
- `npm run typecheck`, `npm test` and `npm run e2e` pass before a release.

## Every release
1. Add an entry at the **top** of `src/data/patchNotes.ts`: the version, the date, and short
   New / Improved / Fixed items (`keyword` in a few words, then a plain sentence). This is what
   people see in Settings → Patch notes.
2. Bump `version` in `package.json` (`npm version X.Y.Z --no-git-tag-version`) to the same version.
   For a release named outside semver (e.g. "v1.2.2.1"), use the next semver in package.json (1.2.3) and set
   `label: '1.2.2.1'` on the entry: the app shows the label, ordering uses the semver.
3. Add the same release to `CHANGELOG.md`.
4. Tag it: `git tag -a vX.Y.Z -m "Dreams vX.Y.Z"` (or `vX.Y.Z.W` for a labelled release).
5. If a synced table gets a new column: add it to its `create table` in `supabase/schema.sql`, to the
   idempotent "Schema changes" block at the end, to `NEWER_COLUMNS` in `src/sync/schema.ts`, and to the
   DEPLOY.md table. Rishab runs the SQL **before** the release is deployed.
6. A new synced table: add its `create table` (and its name to the RLS/trigger/index loop) in `schema.sql`;
   in the "Schema changes" block use `create table if not exists`, `drop policy/trigger if exists` before
   creating them, and `create index if not exists` (a test checks the block is rerunnable). Put the same SQL in
   a new `supabase/migrations/` file and add it to `SCHEMA_CHANGES` in `src/sync/schema.ts` (the app shows that
   SQL in Settings → Sync), add `{ table, column: 'id' }` to `NEWER_COLUMNS`, add it to `SYNCED_TABLES` and a
   new Dexie version in `src/db/db.ts`, and to `REQUIRED` in `src/db/backup.ts`.

If `package.json` and the newest patch-notes entry disagree, both `npm test` (`src/data/patchNotes.test.ts`)
and `npm run build` fail, so a release can't ship without its notes.

## A new screen that changes money (v1.3.1)

- Ask first, write second: build the review with `useReview().review({ kind, title, amount, lines, warnings })`
  (or `useTxReview().ask` for one transaction) and write only when it answers `'confirm'`. `'edit'` returns to the
  form as it is; `'cancel'` closes it. Show balances with `txPreview` / `rebalancePlan`, the same math the write uses.
- Wrap the write in `recordChanges(() => …)` and pass the token to `receipt({ …, undo })`. Undo then restores every
  row the write touched and marks them for sync; nothing else is needed.
- A new kind of change gets an entry in `CONFIRM_KINDS` (and `GUARDED` if turning it off should warn).
- In e2e, flows that aren't about confirmations call `autoConfirm(page)` in `beforeEach`; `e2e/confirm.spec.ts`
  answers reviews by hand.
