create extension if not exists pgcrypto;

-- ignore stale offline writes, stamp server time
create or replace function public.touch_row() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return old;
  end if;
  new.server_modified_at := now();
  return new;
end $$;

create table public.accounts (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  name text not null,
  kind text not null check (kind in ('cash','bank','wallet','savings','investment')),
  opening_minor bigint not null default 0,
  icon text, color text,
  sort int not null default 0,
  archived boolean not null default false,
  cash_role text check (cash_role in ('home','wallet')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  name text not null,
  type text not null check (type in ('income','expense')),
  icon text, color text,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.transactions (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  type text not null check (type in ('expense','income','transfer','adjust')),
  amount_minor bigint not null,
  account_id uuid not null,
  to_account_id uuid,
  category_id uuid,
  category_name text,
  occurred_on date not null,
  note text not null default '',
  debt_id uuid,
  debt_event text check (debt_event in ('open','pay')),
  outing_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.debts (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  person text not null,
  direction text not null check (direction in ('owe','owed')),
  amount_minor bigint not null check (amount_minor > 0),
  opened_on date not null,
  due_on date,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.dreams (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  title text not null,
  icon text, color text,
  target_minor bigint not null check (target_minor > 0),
  target_on date,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.dream_entries (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  dream_id uuid not null,
  amount_minor bigint not null,
  entered_on date not null,
  note text not null default '',
  transaction_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.audits (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  snapshot jsonb not null,
  reflection text not null default '',
  next_savings_target_minor bigint,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now(),
  unique (user_id, month)
);

create table public.user_settings (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  currency text not null default 'NPR',
  symbol text not null default 'Rs',
  monthly_savings_target_minor bigint,
  theme text not null default 'auto',
  auto_sync boolean not null default false,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.outings (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  started_at timestamptz not null,
  ended_at timestamptz,
  status text not null check (status in ('active','closed','discarded')),
  home_account_id uuid not null,
  wallet_account_id uuid not null,
  wallet_start_minor bigint not null default 0,
  carried_minor bigint not null default 0,
  returned_minor bigint not null default 0,
  kept_minor bigint not null default 0,
  unaccounted_minor bigint not null default 0,
  unaccounted_as text check (unaccounted_as in ('expense','income','adjust')),
  start_tx_id uuid,
  end_tx_id uuid,
  diff_tx_id uuid,
  note text not null default '',
  purpose_id uuid,
  purpose_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

create table public.outing_purposes (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  name text not null,
  icon text not null default 'circle-ellipsis',
  color text not null default '#8E8E93',
  sort_order integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['accounts','categories','transactions','debts','dreams','dream_entries','audits','user_settings','outings','outing_purposes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "own rows" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch_row()', t);
    execute format('create index on public.%I (user_id, server_modified_at)', t);
  end loop;
end $$;

-- ---------- Schema changes after the first release ----------
-- Safe to run again on an existing project (idempotent). Run before deploying a client
-- that uses new columns; see DEPLOY.md "Schema changes".

-- v1.2.2: the name in the Home greeting
alter table public.user_settings add column if not exists display_name text;

-- v1.3.0: going-out cash sessions (Home vs Wallet cash)
alter table public.accounts add column if not exists cash_role text check (cash_role in ('home','wallet'));
alter table public.transactions add column if not exists outing_id uuid;
create table if not exists public.outings (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  started_at timestamptz not null,
  ended_at timestamptz,
  status text not null check (status in ('active','closed','discarded')),
  home_account_id uuid not null,
  wallet_account_id uuid not null,
  wallet_start_minor bigint not null default 0,
  carried_minor bigint not null default 0,
  returned_minor bigint not null default 0,
  kept_minor bigint not null default 0,
  unaccounted_minor bigint not null default 0,
  unaccounted_as text check (unaccounted_as in ('expense','income','adjust')),
  start_tx_id uuid,
  end_tx_id uuid,
  diff_tx_id uuid,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);
alter table public.outings enable row level security;
drop policy if exists "own rows" on public.outings;
create policy "own rows" on public.outings for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop trigger if exists touch on public.outings;
create trigger touch before insert or update on public.outings for each row execute function public.touch_row();
create index if not exists outings_user_id_server_modified_at_idx on public.outings (user_id, server_modified_at);

-- v1.3.1: outing purposes (School, Gym, …) and the purpose on each outing
alter table public.outings add column if not exists purpose_id uuid;
alter table public.outings add column if not exists purpose_name text;
create table if not exists public.outing_purposes (
  id uuid primary key,
  user_id uuid not null default auth.uid(),
  name text not null,
  icon text not null default 'circle-ellipsis',
  color text not null default '#8E8E93',
  sort_order integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  server_modified_at timestamptz not null default now()
);
alter table public.outing_purposes enable row level security;
drop policy if exists "own rows" on public.outing_purposes;
create policy "own rows" on public.outing_purposes for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop trigger if exists touch on public.outing_purposes;
create trigger touch before insert or update on public.outing_purposes for each row execute function public.touch_row();
create index if not exists outing_purposes_user_id_server_modified_at_idx on public.outing_purposes (user_id, server_modified_at);

-- make PostgREST pick up new columns right away
notify pgrst, 'reload schema';
