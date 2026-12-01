-- v1.3.1: outing purposes (School, Gym, …) and the purpose on each outing.
-- Run once in the Supabase SQL editor before deploying v1.3.1. Idempotent: safe to run again.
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

notify pgrst, 'reload schema';
