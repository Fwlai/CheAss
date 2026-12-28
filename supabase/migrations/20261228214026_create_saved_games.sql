create table public.saved_games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  pgn text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.saved_games enable row level security;
revoke all on table public.saved_games from anon, authenticated;
grant select, insert, update, delete on table public.saved_games to authenticated;

create policy "Users can read their own saved games"
on public.saved_games for select to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own saved games"
on public.saved_games for insert to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own saved games"
on public.saved_games for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own saved games"
on public.saved_games for delete to authenticated
using ((select auth.uid()) = user_id);
