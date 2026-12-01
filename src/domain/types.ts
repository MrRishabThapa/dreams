/** All money values are integer minor units (paisa). Never floats. */
export type Minor = number;
/** Calendar date as `YYYY-MM-DD` (local, no time zone). */
export type ISODate = string;
/** Month as `YYYY-MM`. */
export type Month = string;

export interface Base {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** local only: 1 = has changes not yet pushed */
  dirty?: 0 | 1;
}

export type AccountKind = 'cash' | 'bank' | 'wallet' | 'savings' | 'investment';

export interface Account extends Base {
  name: string;
  kind: AccountKind;
  opening_minor: Minor;
  icon: string | null;
  color: string | null;
  sort: number;
  archived: boolean;
  /** cash accounts only: which of the two cash places this is (v1.3.0). Missing on older rows. */
  cash_role?: CashRole | null;
}

/** "Cash at home" and "Cash in wallet": going-out sessions move cash between them. */
export type CashRole = 'home' | 'wallet';

export type CategoryType = 'income' | 'expense';

export interface Category extends Base {
  name: string;
  type: CategoryType;
  icon: string | null;
  color: string | null;
  sort: number;
}

export type TxType = 'expense' | 'income' | 'transfer' | 'adjust';

export interface Transaction extends Base {
  type: TxType;
  /** positive, except `adjust` which is signed */
  amount_minor: Minor;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  category_name: string | null;
  occurred_on: ISODate;
  note: string;
  debt_id: string | null;
  debt_event: 'open' | 'pay' | null;
  /** the going-out session this belongs to (v1.3.0). Missing on older rows. */
  outing_id?: string | null;
}

export type OutingStatus = 'active' | 'closed' | 'discarded';

/**
 * One "Going out" session: cash moves Home → Wallet at the start and back at the end.
 * Everything that changes a balance is a normal transaction tagged with `outing_id`;
 * the amounts here are the session's own record (what was carried, kept, returned).
 */
export interface Outing extends Base {
  started_at: string;
  ended_at: string | null;
  status: OutingStatus;
  home_account_id: string;
  wallet_account_id: string;
  /** what was already in the wallet before the top-up */
  wallet_start_minor: Minor;
  /** moved Home → Wallet at the start */
  carried_minor: Minor;
  /** moved Wallet → Home at the end */
  returned_minor: Minor;
  /** left in the wallet at the end */
  kept_minor: Minor;
  /** expected − counted at the end: positive = missing, negative = extra found */
  unaccounted_minor: Minor;
  /** how the difference was recorded */
  unaccounted_as: 'expense' | 'income' | 'adjust' | null;
  start_tx_id: string | null;
  end_tx_id: string | null;
  diff_tx_id: string | null;
  /** the optional free-text "Where to?" */
  note: string;
  /** why he went out (v1.3.1). Missing on older rows. */
  purpose_id?: string | null;
  /** the purpose's name when it was set, so old outings keep their label after a rename or archive */
  purpose_name?: string | null;
}

/** A reason for going out (School, Gym, …), shown as a chip when starting an outing (v1.3.1). */
export interface OutingPurpose extends Base {
  name: string;
  /** a Lucide icon key from ui/Icon */
  icon: string;
  color: string;
  sort_order: number;
  /** hidden from the picker; old outings keep showing it */
  archived: boolean;
}

export interface Debt extends Base {
  person: string;
  /** owe = I owe them, owed = they owe me */
  direction: 'owe' | 'owed';
  amount_minor: Minor;
  opened_on: ISODate;
  due_on: ISODate | null;
  note: string;
}

export interface Dream extends Base {
  title: string;
  icon: string | null;
  color: string | null;
  target_minor: Minor;
  target_on: ISODate | null;
  completed_at: string | null;
}

export interface DreamEntry extends Base {
  dream_id: string;
  amount_minor: Minor;
  entered_on: ISODate;
  note: string;
  transaction_id: string | null;
}

export interface Audit extends Base {
  month: Month;
  snapshot: unknown;
  reflection: string;
  next_savings_target_minor: Minor | null;
  closed_at: string | null;
}

export interface UserSettings extends Base {
  currency: string;
  symbol: string;
  monthly_savings_target_minor: Minor | null;
  theme: 'auto' | 'light' | 'dark';
  auto_sync: boolean;
  /** shown in the Home greeting; synced. Missing on rows from before v1.2.2. */
  display_name?: string | null;
}

export interface Ledger {
  accounts: Account[];
  transactions: Transaction[];
  debts: Debt[];
}
