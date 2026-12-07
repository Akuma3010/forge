-- Forge : préparation de la base Supabase pour la synchronisation.
-- À coller dans Supabase > SQL Editor > New query, puis "Run". Une seule fois.

-- 1. Une table unique qui stocke tous les enregistrements de l'app
--    (exercices, programmes, séances, aliments, repas, profil, objectifs).
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null,   -- type d'enregistrement : sessions, logs, kv...
  id         text        not null,   -- identifiant de l'enregistrement dans l'app
  data       jsonb       not null,   -- l'enregistrement complet
  updated_at timestamptz not null,   -- date de modification sur l'appareil
  server_at  timestamptz not null default clock_timestamp(), -- date de réception par le serveur
  primary key (user_id, kind, id)
);

create index if not exists records_user_server_at on public.records (user_id, server_at);

-- 2. Sécurité : chaque compte ne voit et ne modifie que ses propres données
alter table public.records enable row level security;

drop policy if exists "records_select_own" on public.records;
drop policy if exists "records_insert_own" on public.records;
drop policy if exists "records_update_own" on public.records;

create policy "records_select_own" on public.records
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "records_insert_own" on public.records
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "records_update_own" on public.records
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 3. Envoi des modifications : la version la plus récente gagne,
--    une ancienne version n'écrase jamais une plus récente.
create or replace function public.sync_push(rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
begin
  insert into public.records (user_id, kind, id, data, updated_at, server_at)
  select auth.uid(), r->>'kind', r->>'id', r->'data', (r->>'updated_at')::timestamptz, clock_timestamp()
  from jsonb_array_elements(rows) as r
  on conflict (user_id, kind, id) do update
    set data = excluded.data,
        updated_at = excluded.updated_at,
        server_at = clock_timestamp()
    where public.records.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.sync_push(jsonb) from public, anon;
grant execute on function public.sync_push(jsonb) to authenticated;
grant select, insert, update on public.records to authenticated;
