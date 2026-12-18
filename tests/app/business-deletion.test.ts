import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { businessErasure } from '../../src/app/workspace/business-deletion-repo';
import { account, api, setup } from '../helpers/account-fixtures';
import { createTestBusinessFor } from '../helpers/workspace-create';

/** O histórico de cobrança do plano fica depois da exclusão; o resto do negócio sai. */
const KEPT = new Set([
  'users',
  'tenants',
  'plan_usage',
  'plan_changes',
  'plan_offer_migrations',
  'checkout_intents',
  'billing_events',
  'billing_payments',
  'billing_reviews',
  'stripe_webhook_inbox',
]);

function schema() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('migrations/0001_schema.sql', 'utf8'));
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'")
    .all()
    .map((row) => String(row.name));
  const columns = (table: string) =>
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => String(row.name));
  const keys = (table: string) =>
    db.prepare(`PRAGMA foreign_key_list(${table})`).all() as {
      table: string;
      from: string;
      on_delete: string;
    }[];
  return { tables, columns, keys };
}

/** As frases na ordem em que rodam, sem banco: só o texto de cada uma. */
function erasureSql() {
  const fake = { prepare: (sql: string) => ({ bind: () => sql }) } as unknown as D1Database;
  return businessErasure(fake, 't') as unknown as string[];
}

test('Excluir um negócio alcança toda tabela com dados dele, menos o histórico de cobrança', () => {
  const { tables, columns, keys } = schema();
  const deleted = new Set(
    erasureSql().flatMap((sql) => [...sql.matchAll(/DELETE FROM (\w+)/g)].map((m) => m[1]!)),
  );
  const scoped = tables.filter(
    (table) =>
      !KEPT.has(table) &&
      (columns(table).includes('tenant_id') || keys(table).some((key) => key.table === 'tenants')),
  );
  assert.deepEqual(
    scoped.filter((table) => !deleted.has(table)),
    [],
    'tabela nova com dados do negócio: apague-a em businessErasure',
  );
});

test('Excluir um negócio apaga quem aponta para uma tabela antes dela', () => {
  const { keys } = schema();
  const sql = erasureSql();
  const position = new Map<string, number>();
  sql.forEach((text, index) => {
    const table = /DELETE FROM (\w+)/.exec(text)?.[1];
    if (table && !position.has(table)) position.set(table, index);
  });
  const nulled = (table: string, column: string, before: number) =>
    sql
      .slice(0, before)
      .some((text) => new RegExp(`UPDATE ${table} SET ${column}=NULL`).test(text));
  const blocked: string[] = [];
  for (const [parent, at] of position) {
    for (const [child, childAt] of position) {
      if (child === parent || childAt < at) continue;
      for (const key of keys(child)) {
        if (key.table !== parent || key.on_delete === 'CASCADE' || key.on_delete === 'SET NULL')
          continue;
        if (!nulled(child, key.from, at)) blocked.push(`${child}.${key.from} → ${parent}`);
      }
    }
  }
  assert.deepEqual(blocked, []);
});

async function populated() {
  const { db, env } = setup();
  const owner = await account(env, { modules: { crm: true, followup: true, tracking: true } });
  db.sqlite.exec("UPDATE plan_offers SET workspaces=NULL WHERE id='free-v1'");
  const kept = await createTestBusinessFor(env, owner.cookie, 'Fica', 'agenda');
  db.sqlite.exec(`
    INSERT INTO channel_accounts(id,tenant_id,channel,external_account_id,status)
      VALUES (901,'${owner.id}','whatsapp','5511900000001','disconnected');
    INSERT INTO contacts(id,tenant_id,name) VALUES('c-1','${owner.id}','Lia');
    INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,crm_stage_id)
      VALUES('conv-1','${owner.id}','whatsapp',901,'5511988887777','c-1',
        (SELECT id FROM crm_stages WHERE tenant_id='${owner.id}' LIMIT 1));
    INSERT INTO messages(id,tenant_id,channel,channel_account_id,conversation_id,direction,external_message_id,body)
      VALUES(7001,'${owner.id}','whatsapp',901,'conv-1','in','m-1','Oi');
    INSERT INTO message_attachments VALUES(7001,1,'tenants/${owner.id}/foto','image/jpeg','image');
    INSERT INTO appointments(tenant_id,contact_id,contact_name,scheduled_at,ends_at,professional_id,origin_conversation_id)
      VALUES('${owner.id}','c-1','Lia','2031-01-01 10:00','2031-01-01 10:30',
        (SELECT id FROM business_people WHERE tenant_id='${owner.id}' LIMIT 1),'conv-1');
    UPDATE tenants SET active=0, cnpj='12345678000199' WHERE id='${owner.id}';
  `);
  return { db, env, owner, kept };
}

const remove = (env: Parameters<typeof api>[0], cookie: string, slug: string, name: string) =>
  api(env, `/api/overview/workspaces/${slug}/delete`, cookie, { name });

test('Excluir de vez apaga os dados do negócio arquivado e deixa os outros como estavam', async () => {
  const { db, env, owner, kept } = await populated();
  const { tables, columns } = schema();
  const scoped = tables.filter((table) => !KEPT.has(table) && columns(table).includes('tenant_id'));
  const rows = (tenantId: string) =>
    Object.fromEntries(
      scoped
        .map((table) => [
          table,
          Number(
            db.sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE tenant_id=?`).get(tenantId)
              ?.n,
          ),
        ])
        .filter(([, count]) => count),
    );
  assert.ok(Object.keys(rows(owner.id)).length > 10, 'o negócio de teste tem dados de verdade');
  const keptBefore = rows(kept.id);

  const response = await remove(
    env,
    owner.cookie,
    owner.slug,
    `  ${'Negócio real'.toUpperCase()} `,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(rows(owner.id), {});
  assert.deepEqual(rows(kept.id), keptBefore);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS n FROM message_attachments').get()?.n, 0);
  assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  const tenant = db.sqlite
    .prepare('SELECT active, deleted_at, cnpj, business_profile FROM tenants WHERE id=?')
    .get(owner.id)!;
  assert.equal(tenant.active, 0);
  assert.ok(tenant.deleted_at);
  assert.equal(tenant.cnpj, null);
  assert.equal(tenant.business_profile, '{}');

  const overview = (await (await api(env, '/api/overview', owner.cookie)).json()) as {
    archived: unknown[];
  };
  assert.deepEqual(overview.archived, []);
  const restore = await api(
    env,
    `/api/overview/workspaces/${owner.slug}/restore`,
    owner.cookie,
    {},
  );
  assert.equal(restore.status, 404, 'excluído não volta');
  assert.equal((await remove(env, owner.cookie, owner.slug, 'Negócio real')).status, 404);
});

test('Excluir pede o nome certo, só vale para arquivado e só para quem é dono', async () => {
  const { db, env, owner, kept } = await populated();
  const wrong = await remove(env, owner.cookie, owner.slug, 'Outro nome');
  assert.equal(wrong.status, 400);
  assert.match(((await wrong.json()) as { error: string }).error, /nome do negócio/);
  assert.equal((await remove(env, owner.cookie, kept.slug, 'Fica')).status, 404, 'ativo');
  const stranger = await account(env);
  assert.equal((await remove(env, stranger.cookie, owner.slug, 'Negócio real')).status, 404);
  assert.equal(
    db.sqlite.prepare('SELECT count(*) AS n FROM messages WHERE tenant_id=?').get(owner.id)?.n,
    1,
  );
  assert.equal(
    db.sqlite.prepare('SELECT deleted_at FROM tenants WHERE id=?').get(owner.id)?.deleted_at,
    null,
  );
});
