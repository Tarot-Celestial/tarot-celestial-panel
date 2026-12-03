begin;

create table public.welldone_incidents (
  id uuid primary key,
  worker_id uuid references public.workers(id) on delete set null,
  worker_name text not null,
  reported_by uuid references public.workers(id) on delete set null,
  reason text not null check (reason in (
    'silence', 'internet', 'power', 'unannounced_booking', 'quality', 'overtime', 'other'
  )),
  notes text not null default '' check (char_length(notes) <= 2000),
  call_reference text not null default '' check (char_length(call_reference) <= 120),
  -- These are the wall-clock times reported by Central in Europe/Madrid.
  starts_at timestamp(0) without time zone not null,
  ends_at timestamp(0) without time zone not null,
  consultation_minutes integer not null check (consultation_minutes >= 0),
  affected_minutes integer not null check (affected_minutes between 0 and consultation_minutes),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at or (ends_at = starts_at and affected_minutes = 0))
);

create index welldone_incidents_month_idx on public.welldone_incidents (starts_at desc, id desc);
create index welldone_incidents_worker_idx on public.welldone_incidents (worker_id);
create index welldone_incidents_reporter_idx on public.welldone_incidents (reported_by);

alter table public.welldone_incidents enable row level security;
revoke all on table public.welldone_incidents from public, anon, authenticated, service_role;
grant select, insert on table public.welldone_incidents to service_role;

commit;
