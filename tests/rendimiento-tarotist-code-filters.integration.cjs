const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const adminId = "00000000-0000-4000-8000-000000000001";
const zafiraId = "00000000-0000-4000-8000-000000000002";
const otherId = "00000000-0000-4000-8000-000000000003";

test("Rendimiento combines tarotist and code before aggregating and paginating", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    set time zone 'UTC';
    create role anon;
    create role authenticated;
    create role service_role;
    create table workers (id uuid, display_name text, role text, is_active boolean);
    create table crm_clientes (id uuid, origen text);
    create table rendimiento_llamadas (
      id uuid default gen_random_uuid(), fecha_hora timestamptz, cliente_id text,
      cliente_nombre text, telefonista_nombre text, telefonista_worker_id text,
      tarotista_worker_id text, tarotista_nombre text, tarotista_manual_call text,
      captado boolean, promo boolean, llamada_call boolean, importe numeric, tiempo numeric,
      resumen_codigo text, codigo_1 text, codigo_2 text, tipo_registro text, forma_pago text
    );
    create function tc_rendimiento_text(v text) returns text language sql immutable as $$
      select translate(lower(btrim(coalesce(v,''))), 'áéíóúüñ', 'aeiouun')
    $$;
    create function tc_rendimiento_edit_reason(rendimiento_llamadas, uuid) returns text language sql as $$select null::text$$;
    create function tc_worker_has_admin_access(uuid) returns boolean language sql as $$select false$$;
    insert into workers values
      ('${adminId}', 'Admin', 'admin', true),
      ('${zafiraId}', 'Zafira', 'tarotista', true),
      ('${otherId}', 'Zafira II', 'tarotista', false);
    insert into rendimiento_llamadas (fecha_hora,tarotista_worker_id,tarotista_nombre,codigo_1,codigo_2,tiempo,importe)
    select '2026-11-12', '${zafiraId}', 'Nombre anterior', 'FREE', 'REPITE', 20, 10 from generate_series(1,21);
    insert into rendimiento_llamadas (fecha_hora,tarotista_worker_id,tarotista_nombre,resumen_codigo,tiempo,importe)
    values
      ('2026-11-11', null, ' ZÁFIRA ', '10free - 10 repite', 20, 40),
      ('2026-11-11', '${otherId}', 'Zafira II', '20 repite', 20, 99),
      ('2026-11-11', null, 'Zafira II', '20 repite', 20, 99),
      ('2026-11-11', '${zafiraId}', 'Zafira', '20 rueda', 20, 50),
      ('2026-11-11', '${zafiraId}', 'Zafira', '20 cliente', 20, 60),
      ('2026-11-11', '${zafiraId}', 'Zafira', '20 clientela', 20, 99),
      ('2026-12-01', '${zafiraId}', 'Zafira', '20 repite', 20, 99);
  `);
  const migration = path.join(__dirname, "../supabase/migrations/20261216212152_rendimiento_tarotist_and_code_filters.sql");
  await db.exec(fs.readFileSync(migration, "utf8"));

  const range = { tarotista_id: zafiraId, from: "2026-11-01", to: "2026-11-30" };
  async function list(filters, page) {
    const result = await db.query("select tc_rendimiento_list($1, $2::jsonb, $3, 20) as value", [
      adminId, JSON.stringify(filters), page,
    ]);
    return result.rows[0].value;
  }
  const repite = { ...range, codigo_categoria: "repite" };
  const first = await list(repite, 1);
  const second = await list(repite, 2);
  assert.equal(first.data.length, 20);
  assert.equal(second.data.length, 2);
  assert.equal(first.totals.records, 22);
  assert.equal(first.totals.amount, 250);
  assert.deepEqual(second.totals, first.totals);
  assert.deepEqual(first.tarotists.map(({ name, active }) => [name, active]), [["Zafira", true], ["Zafira II", false]]);
  assert.equal((await list({ ...range, codigo_categoria: "free" }, 1)).totals.amount, 250);
  assert.equal((await list({ ...range, codigo_categoria: "rueda" }, 1)).totals.amount, 50);
  assert.equal((await list({ ...range, codigo_categoria: "cliente" }, 1)).totals.amount, 60);
  assert.equal((await list({ ...range, codigo_categoria: "otra" }, 1)).totals.amount, 0);
  assert.equal((await list({ tarotista: "Zafira", codigo: "clientela" }, 1)).totals.amount, 99);
  const acl = await db.query(`
    select has_function_privilege('authenticated', 'tc_rendimiento_list(uuid,jsonb,integer,integer)', 'execute') allowed
  `);
  assert.equal(acl.rows[0].allowed, false);
});
