import type { SyncedTable } from '../db/db';
// the migration files are the single source of the SQL (bundled as text)
import displayNameSQL from '../../supabase/migrations/20261126_user_settings_display_name.sql?raw';
import outingsSQL from '../../supabase/migrations/20261129_outings.sql?raw';
import purposesSQL from '../../supabase/migrations/20261201_outing_purposes.sql?raw';

/**
 * Columns and tables added after the first release. The server must have them before a client
 * that writes them is used (see supabase/schema.sql "Schema changes" and DEPLOY.md). Sync checks
 * them once per app start so a missing one shows as a clear status, not a generic failure.
 * A new table is checked through its `id` column.
 */
export const NEWER_COLUMNS: { table: SyncedTable; column: string; since: string }[] = [
  { table: 'user_settings', column: 'display_name', since: '1.2.2' },
  { table: 'accounts', column: 'cash_role', since: '1.3.0' },
  { table: 'transactions', column: 'outing_id', since: '1.3.0' },
  { table: 'outings', column: 'id', since: '1.3.0' },
  { table: 'outings', column: 'purpose_id', since: '1.3.1' },
  { table: 'outings', column: 'purpose_name', since: '1.3.1' },
  { table: 'outing_purposes', column: 'id', since: '1.3.1' },
];

/** Every schema change, in order (each file is idempotent and ends with the PostgREST reload). */
export const SCHEMA_CHANGES = [displayNameSQL, outingsSQL, purposesSQL];

const statements = (sql: string) =>
  sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--') && !/^notify pgrst/.test(l.trim()))
    .join('\n')
    .trim();

/** The SQL that brings any older server up to date (idempotent, one block), for messages and docs. */
export function schemaFixSQL(): string {
  return [...SCHEMA_CHANGES.map(statements), "notify pgrst, 'reload schema';"].join('\n');
}
