-- v1.3.0: going-out cash sessions (Cash at home vs Cash in wallet).
-- Run once in the Supabase SQL editor before deploying v1.3.0. Idempotent: safe to run again.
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

notify pgrst, 'reload schema';
