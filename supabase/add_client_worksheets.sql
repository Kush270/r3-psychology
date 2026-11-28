-- Client records for the in-session worksheets (worksheets/*.html, worksheets/clients.html).
-- Idempotent: safe to run more than once in the Supabase SQL Editor.
--
-- Clients never sign in. Each row belongs to the psychologist account that created it,
-- and Row Level Security limits every read and write to that account.

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 80),
  notes text not null default '' check (char_length(notes) <= 20000),
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

create table if not exists public.worksheet_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id uuid not null,
  worksheet text not null check (worksheet in ('cbt', 'beliefs', 'lifetraps')),
  session_date date not null default current_date,
  data jsonb not null default '{}'::jsonb,
  summary text not null default '' check (char_length(summary) <= 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A session can only be attached to a client owned by the same account.
  foreign key (client_id, user_id) references public.clients (id, user_id) on delete cascade
);

create index if not exists clients_user_idx on public.clients (user_id, archived, label);
create index if not exists worksheet_sessions_client_idx on public.worksheet_sessions (client_id, session_date desc, updated_at desc);

alter table public.clients enable row level security;
alter table public.worksheet_sessions enable row level security;

revoke all on table public.clients, public.worksheet_sessions from anon;
revoke all on table public.clients, public.worksheet_sessions from authenticated;
grant select, insert, update, delete on table public.clients, public.worksheet_sessions to authenticated;

drop policy if exists "select own clients" on public.clients;
drop policy if exists "insert own clients" on public.clients;
drop policy if exists "update own clients" on public.clients;
drop policy if exists "delete own clients" on public.clients;
drop policy if exists "select own worksheet sessions" on public.worksheet_sessions;
drop policy if exists "insert own worksheet sessions" on public.worksheet_sessions;
drop policy if exists "update own worksheet sessions" on public.worksheet_sessions;
drop policy if exists "delete own worksheet sessions" on public.worksheet_sessions;

create policy "select own clients" on public.clients for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "insert own clients" on public.clients for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "update own clients" on public.clients for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "delete own clients" on public.clients for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "select own worksheet sessions" on public.worksheet_sessions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "insert own worksheet sessions" on public.worksheet_sessions for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "update own worksheet sessions" on public.worksheet_sessions for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "delete own worksheet sessions" on public.worksheet_sessions for delete to authenticated
  using ((select auth.uid()) = user_id);
