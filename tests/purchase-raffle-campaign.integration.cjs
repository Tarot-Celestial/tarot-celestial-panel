const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let db;
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
const configure = (starts, ends, counts = [1,2,3], actor = id(2), revision = 0) => scalar(
  "select tc_raffle_purchase_manage($1,$2,'configure',$3,$4) value",
  [id(1),actor,revision,JSON.stringify({ starts_at: starts, ends_at: ends, tickets: counts })],
);
const activate = (revision = 1) => scalar(
  "select tc_raffle_purchase_manage($1,$2,'activate',$3,'{}') value", [id(1),id(2),revision],
);
const dates = async (start = '-1 day', end = '1 day') => scalar(
  'select jsonb_build_array(to_char((now()+$1::interval) at time zone \'Europe/Madrid\',\'YYYY-MM-DD"T"HH24:MI\'),to_char((now()+$2::interval) at time zone \'Europe/Madrid\',\'YYYY-MM-DD"T"HH24:MI\')) value',
  [start,end],
);
const numbers = (n) => scalar(
  "select coalesce(jsonb_agg(raffle_number order by raffle_number),'[]') value from raffle_entries where purchase_payment_id=$1",
  [id(n)],
);
const register = async (n, amount, {
  linked = true, role = 'central', pack = null, currency = 'EUR', status = 'completed', context = {},
} = {}) => {
  await db.query(
    'insert into crm_cliente_pagos(id,cliente_id,importe,moneda,estado,source_rendimiento_id,created_by_role,pack_id,benefits_context) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [id(n),id(3),amount,currency,status,linked ? id(n+500) : null,role,pack,JSON.stringify(context)],
  );
  await db.query('update crm_cliente_pagos set benefits_processed_at=clock_timestamp() where id=$1', [id(n)]);
  return numbers(n);
};

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table workers(id uuid primary key, role text, is_active boolean);
    create table crm_clientes(id uuid primary key, auth_user_id uuid);
    create table raffles(id uuid primary key, title text, status text, max_number integer, updated_at timestamptz);
    create table crm_cliente_pagos(
      id uuid primary key, cliente_id uuid references crm_clientes(id),
      importe numeric, moneda text, estado text, source_rendimiento_id uuid,
      created_by_role text, pack_id text, benefits_processed_at timestamptz, benefits_context jsonb default '{}'
    );
    create table raffle_entries(
      id uuid primary key default gen_random_uuid(), raffle_id uuid references raffles(id),
      raffle_number integer, client_id uuid, client_auth_user_id uuid, benefit_origin text,
      unique(raffle_id,raffle_number)
    );
    create table raffle_prizes(
      id uuid primary key default gen_random_uuid(), raffle_id uuid references raffles(id),
      selected_at timestamptz, confirmed_at timestamptz, simulation_only boolean default false
    );
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
  `);
  const migrations = path.join(__dirname, '../supabase/migrations');
  const filename = fs.readdirSync(migrations).find(name => name.endsWith('_purchase_raffle_campaign.sql'));
  await db.exec(fs.readFileSync(path.join(migrations, filename), 'utf8'));
});

beforeEach(async () => {
  await db.exec('reset role; truncate workers, crm_clientes, raffles, crm_cliente_pagos cascade');
  await db.query("insert into workers values($1,'central',true),($2,'tarotista',true)", [id(2),id(4)]);
  await db.query('insert into crm_clientes values($1,$2)', [id(3),id(5)]);
  await db.query("insert into raffles(id,title,status,max_number) values($1,'Sorteo de prueba','active',40)", [id(1)]);
  await db.query('insert into raffle_entries(raffle_id,raffle_number,client_id) values($1,1,$2)', [id(1),id(3)]);
});

after(async () => db?.close());

test('draft, scheduled and expired campaigns never receive automatic purchase numbers', async () => {
  assert.deepEqual(await register(10,22), []);
  await configure(...await dates('1 day', '2 days'));
  await activate();
  assert.deepEqual(await register(11,39), []);
  await db.query("update raffles set purchase_starts_at=now()-interval '2 hours',purchase_ends_at=now()-interval '1 hour' where id=$1", [id(1)]);
  assert.deepEqual(await register(12,49), []);
  assert.deepEqual(await scalar('select count(*)::int value from raffle_entries'), 1);
});

test('a registered transfer and a confirmed web purchase receive the configured numbers once', async () => {
  await configure(...await dates());
  await activate();
  assert.deepEqual(await register(20,22), [2]);
  assert.deepEqual(await register(21,35,{ linked:false, role:'cliente', pack:'pack_60' }), [3,4]);
  assert.deepEqual(await register(22,39), [5,6]);
  assert.deepEqual(await register(23,49), [7,8,9]);
  assert.deepEqual(await register(24,99), [10,11,12]);
  await db.query('update crm_cliente_pagos set source_rendimiento_id=$1, benefits_processed_at=clock_timestamp() where id=$2', [id(900),id(21)]);
  assert.deepEqual(await numbers(21), [3,4]);
  assert.equal(await scalar('select count(*)::int value from raffle_purchase_awards'), 5);
});

test('standalone collections, Oráculo, out-of-range amounts and foreign currency are excluded', async () => {
  await configure(...await dates());
  await activate();
  assert.deepEqual(await register(30,22,{ linked:false }), []);
  assert.deepEqual(await register(31,35,{ linked:false, role:'cliente', pack:'oracle10', context:{ purchase_kind:'oracle' } }), []);
  assert.deepEqual(await register(32,11.99), []);
  assert.deepEqual(await register(33,99.01), []);
  assert.deepEqual(await register(34,39,{ currency:'USD' }), []);
  assert.deepEqual(await register(35,39,{ status:'pending' }), []);
  assert.equal(await scalar('select count(*)::int value from raffle_purchase_awards'), 0);
});

test('number allocation extends the board and records an award that cannot fit without breaking the purchase', async () => {
  await configure(...await dates(), [40,2,10000]);
  await activate();
  const allocated = await register(40,12);
  assert.equal(allocated.length,40);
  assert.equal(allocated[0],2);
  assert.equal(allocated.at(-1),41);
  assert.equal(await scalar('select max_number value from raffles'),80);
  assert.deepEqual(await register(41,49), []);
  assert.equal(await scalar('select count(*)::int value from raffle_purchase_awards where allocated_at is null'),1);
  assert.equal(await scalar('select estado value from crm_cliente_pagos where id=$1',[id(41)]),'completed');
});

test('configuration is authorized, versioned and frozen on activation; winner selection waits for close', async () => {
  const [start,end] = await dates();
  await assert.rejects(configure(start,end,[1,2,3],id(4)), /Acceso reservado/);
  await assert.rejects(configure(end,start), /cierre debe ser posterior/);
  await assert.rejects(configure(start,end,[1,0,3]), /entre 1 y 10/);
  await db.exec('set role service_role');
  try {
    const config = await configure(start,end);
    assert.equal(config.purchase_config_revision,1);
    await assert.rejects(configure(start,end), /configuración ha cambiado/);
    const live = await activate();
    assert.equal((await activate()).purchase_activated_at,live.purchase_activated_at);
    await assert.rejects(configure(start,end,[1,2,3],id(2),2), /se fija al activar/);
    await assert.rejects(db.query('insert into raffle_prizes(raffle_id,selected_at) values($1,now())',[id(1)]), /al cerrar las inscripciones/);
    await db.query("update raffles set purchase_starts_at=now()-interval '2 hours',purchase_ends_at=now()-interval '1 hour' where id=$1",[id(1)]);
    await db.query('insert into raffle_prizes(raffle_id,selected_at) values($1,now())',[id(1)]);
  } finally { await db.exec('reset role'); }
  assert.equal(await scalar("select has_table_privilege('authenticated','public.raffle_purchase_awards','select') value"),false);
});

test('lowering level one to 1 EUR recovers only eligible purchases in the active raffle and preserves existing assignments', async () => {
  await configure(...await dates());
  assert.deepEqual(await register(50,1), []);
  await activate();
  assert.deepEqual(await register(51,1), []);
  assert.deepEqual(await register(52,11.99), []);
  assert.deepEqual(await register(53,0.99), []);
  assert.deepEqual(await register(54,1,{ linked:false }), []);
  assert.deepEqual(await register(55,1,{ currency:'USD' }), []);
  assert.deepEqual(await register(56,29), [2,3]);
  const registeredAt = await scalar('select benefits_processed_at::text value from crm_cliente_pagos where id=$1', [id(51)]);
  const migrations = path.join(__dirname, '../supabase/migrations');
  const filename = fs.readdirSync(migrations).find(name => name.endsWith('_purchase_raffle_level_one_from_one_euro.sql'));
  const sql = fs.readFileSync(path.join(migrations, filename), 'utf8');

  await db.exec(sql);
  assert.deepEqual(await numbers(51), [4]);
  assert.deepEqual(await numbers(52), [5]);
  for (const payment of [50,53,54,55]) assert.deepEqual(await numbers(payment), []);
  assert.deepEqual(await numbers(56), [2,3]);
  assert.equal(await scalar('select count(*)::int value from raffle_entries where raffle_number=1 and purchase_payment_id is null'), 1);
  assert.equal(await scalar('select benefits_processed_at::text value from crm_cliente_pagos where id=$1', [id(51)]), registeredAt);

  await db.exec(sql);
  assert.equal(await scalar('select count(*)::int value from raffle_purchase_awards'), 3);
  await db.exec('set role service_role');
  try {
    assert.deepEqual(await register(57,1), [6]);
    assert.deepEqual(await register(58,28.99), [7]);
    assert.deepEqual(await register(59,29), [8,9]);
    assert.deepEqual(await register(60,0.99), []);
    assert.equal(await scalar("select has_function_privilege('service_role','tc_allocate_purchase_raffle(crm_cliente_pagos)','execute') value"), false);
  } finally { await db.exec('reset role'); }
});
