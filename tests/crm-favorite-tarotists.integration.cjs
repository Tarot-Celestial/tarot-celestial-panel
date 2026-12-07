const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const id = n => '40000000-0000-4000-8000-' + String(n).padStart(12, '0');
const migrations = path.resolve(__dirname, '../supabase/migrations');
const migration = fs.readdirSync(migrations).find(file => file.endsWith('_crm_manual_favorite_tarotists.sql'));
const sql = fs.readFileSync(path.join(migrations, migration), 'utf8');

test('manual names coexist with existing staff favorites and remain private per role and profile', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec([
    'create role anon; create role authenticated; create role service_role bypassrls;',
    'create schema auth; grant usage on schema auth to authenticated;',
    "create function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.uid',true),'')::uuid$$;",
    'create table workers(id uuid primary key, user_id uuid, role text, is_active boolean);',
    'grant select on workers to authenticated;',
    'create table crm_clientes(id uuid primary key);',
  ].join('\n'));

  // Simulate an existing roster favorite before the schema is extended.
  await db.exec(sql.slice(0, sql.indexOf('\nalter table public.client_favorite_tarotists\n  add column')) + '\ncommit;');
  await db.query("insert into workers values ($1,$2,'central',true),($3,$4,'tarotista',true)", [id(1), id(2), id(3), id(4)]);
  await db.query('insert into crm_clientes values ($1),($2)', [id(10), id(11)]);
  await db.query('insert into client_favorite_tarotists(id, client_id, tarotist_worker_id, created_by_worker_id) values ($1,$2,$3,$4)', [id(20), id(10), id(3), id(1)]);
  await db.exec(sql);

  const manual = (clientId, name) => db.query(
    'insert into client_favorite_tarotists(client_id, manual_name, created_by_worker_id) values ($1,$2,$3) returning id',
    [clientId, name, id(1)],
  );
  await db.exec('set role service_role');
  const added = await manual(id(10), 'María Luz');
  await assert.rejects(manual(id(10), 'maría luz'), { code: '23505' });
  await assert.rejects(manual(id(10), '   '), { code: '23514' });
  await manual(id(11), 'María Luz');
  const remove = await db.query('delete from client_favorite_tarotists where client_id=$1 and id=$2', [id(11), added.rows[0].id]);
  assert.equal(remove.affectedRows, 0);
  const saved = await db.query('select tarotist_worker_id, manual_name from client_favorite_tarotists where client_id=$1 order by manual_name nulls first', [id(10)]);
  assert.deepEqual(saved.rows, [{ tarotist_worker_id: id(3), manual_name: null }, { tarotist_worker_id: null, manual_name: 'María Luz' }]);
  await db.exec('reset role; set role authenticated;');
  await db.query("select set_config('fixture.uid',$1,false)", [id(2)]);
  assert.equal((await db.query('select id from client_favorite_tarotists')).rows.length, 3);
  await db.query("select set_config('fixture.uid',$1,false)", [id(4)]);
  assert.equal((await db.query('select id from client_favorite_tarotists')).rows.length, 0);
  await db.exec('reset role;');
});
