begin;
set local lock_timeout = '3s';

-- Number existing and future CRM records without changing their internal UUIDs.
alter table public.crm_clientes
  add column numero_cliente integer generated always as identity unique;

commit;
