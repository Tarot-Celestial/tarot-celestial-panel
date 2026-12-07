begin;

-- This table predates the migrations tracked in the repository.
do $migration$
begin
  if to_regclass('public.client_favorite_tarotists') is null then
    create table public.client_favorite_tarotists (
      id uuid primary key default gen_random_uuid(),
      client_id uuid not null references public.crm_clientes(id) on delete cascade,
      tarotist_worker_id uuid not null references public.workers(id) on delete restrict,
      created_by_worker_id uuid references public.workers(id) on delete set null,
      created_at timestamptz not null default now(),
      constraint client_favorite_tarotists_unique unique (client_id, tarotist_worker_id)
    );
    alter table public.client_favorite_tarotists enable row level security;
    create index client_favorite_tarotists_client_idx on public.client_favorite_tarotists (client_id, created_at desc);
    create index client_favorite_tarotists_tarotist_idx on public.client_favorite_tarotists (tarotist_worker_id);
    revoke all on public.client_favorite_tarotists from public, anon, authenticated;
    grant select, insert, delete on public.client_favorite_tarotists to authenticated, service_role;

    create policy central_admin_read_client_favorites on public.client_favorite_tarotists for select to authenticated
      using (exists (select 1 from public.workers w where w.user_id=(select auth.uid())
        and w.role in ('central','admin') and coalesce(w.is_active,true)));
    create policy central_admin_delete_client_favorites on public.client_favorite_tarotists for delete to authenticated
      using (exists (select 1 from public.workers w where w.user_id=(select auth.uid())
        and w.role in ('central','admin') and coalesce(w.is_active,true)));
    create policy central_admin_insert_client_favorites on public.client_favorite_tarotists for insert to authenticated
      with check (exists (select 1 from public.workers w where w.user_id=(select auth.uid())
        and w.role in ('central','admin') and coalesce(w.is_active,true))
        and exists (select 1 from public.workers t where t.id=client_favorite_tarotists.tarotist_worker_id
          and t.role='tarotista' and coalesce(t.is_active,true)));
  end if;
end
$migration$;

alter table public.client_favorite_tarotists
  add column if not exists manual_name text,
  alter column tarotist_worker_id drop not null;

alter table public.client_favorite_tarotists
  add constraint client_favorite_tarotists_worker_or_manual check (
    (tarotist_worker_id is not null and manual_name is null)
    or (tarotist_worker_id is null and manual_name is not null and manual_name=btrim(manual_name)
      and char_length(manual_name) between 1 and 80)
  );

create unique index client_favorite_tarotists_manual_unique
  on public.client_favorite_tarotists (client_id, lower(manual_name))
  where manual_name is not null;

commit;
