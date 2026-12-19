import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { HomeChart, HomeDay } from '../../src/app/workspace/workspace-home-contract';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { loadWorkspaceHome } from '../../src/app/workspace/workspace-home';
import type { HomeChartId, PresetId } from '../../src/shared/business-presets';
import type { Env } from '../../src/shared/types';
import { seedBusiness, testDb } from './fixtures';
import { aiAnswered } from './usage-fixtures';
import { connectWhatsAppFixture } from './whatsapp-fixtures';

/** O negócio dos testes do Início. */
export const T = 'negocio';
/** Sexta, 18/12/2026, 22h em Brasília: em UTC já é sábado. */
export const NOW = Date.parse('2026-12-19T01:00:00Z');
/** Um horário de Brasília como o banco guarda (UTC). */
export const utc = (local: string) =>
  new Date(Date.parse(local.replace(' ', 'T') + ':00-03:00'))
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');

let clientNumber = 0;

export function business(t: TestContext, preset: PresetId, niche: string) {
  const db = testDb(t);
  const env = { DB: db as unknown as D1Database, AUTH_SECRET: 'a'.repeat(32) } as Env;
  const ownerId = seedBusiness(db.sqlite, { id: T, preset, niche });
  const account = connectWhatsAppFixture(db.sqlite, T, { phone: '5511900000000', token: 'enc' });
  aiAnswered(db, T, 'antiga', '2026-01-01T12:00:00.000Z');
  const run = (sql: string, ...values: (string | number | null)[]) =>
    Number(db.sqlite.prepare(sql).run(...values).lastInsertRowid);
  return {
    db,
    run,
    /** Cliente com uma conversa; `last` é a última mensagem dele e `answered`, a nossa. */
    client: (
      id: string,
      options: { last?: string; answered?: string; messages?: number; optOut?: boolean } = {},
    ) => {
      const last = options.last ?? '2026-06-01 10:00';
      run(
        'INSERT INTO contacts(id,tenant_id,name,phone) VALUES(?,?,?,?)',
        `c-${id}`,
        T,
        id,
        `5511${String(900000000 + ++clientNumber)}`,
      );
      run(
        `INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,contact_id,
           crm_entered_at,last_inbound_at,last_outbound_at,followup_opt_out,crm_ai_replied)
         VALUES(?,?,'whatsapp',?,?,?,?,?,?,?,1)`,
        id,
        T,
        account,
        `5511${900000000 + clientNumber}`,
        `c-${id}`,
        utc(last),
        utc(last),
        utc(options.answered ?? last),
        options.optOut ? 1 : 0,
      );
      for (let index = 0; index < (options.messages ?? 2); index++)
        run(
          `INSERT INTO messages(tenant_id,channel,channel_account_id,conversation_id,direction,body,created_at)
           VALUES(?,'whatsapp',?,?,'in','Oi',?)`,
          T,
          account,
          id,
          utc(last),
        );
      // As mensagens de teste não mudam a data da última conversa.
      run(
        'UPDATE conversations SET last_inbound_at=?,last_outbound_at=?,crm_ai_replied=1 WHERE id=?',
        utc(last),
        utc(options.answered ?? last),
        id,
      );
    },
    conversation: (id: string, entered: string) =>
      run(
        `INSERT INTO conversations(id,tenant_id,channel,channel_account_id,external_contact_id,crm_entered_at)
         VALUES(?,?,'whatsapp',?,?,?)`,
        id,
        T,
        account,
        `55${id}`,
        utc(entered),
      ),
    appointment: (
      person: number,
      from: string,
      to: string,
      status = 'confirmed',
      contact = 'Marina',
    ) =>
      run(
        `INSERT INTO appointments(tenant_id,professional_id,contact_name,service_name,scheduled_at,ends_at,status)
         VALUES(?,?,?,'Limpeza',?,?,?)`,
        T,
        person,
        contact,
        from,
        to,
        status,
      ),
    load: async (at = NOW, canManage = true) => {
      const loaded = await loadWorkspaceHome(
        env,
        (await getTenantById(env.DB, T))!,
        ownerId,
        canManage,
        at,
      );
      // Como o painel recebe: passado para JSON.
      const home = JSON.parse(JSON.stringify(loaded)) as typeof loaded;
      return {
        opportunity: home.opportunity,
        needs: home.needs,
        day: <K extends HomeDay['kind']>(kind: K) => {
          assert.equal(home.day?.kind, kind);
          return home.day as Extract<HomeDay, { kind: K }>;
        },
        chart: (id: HomeChartId): HomeChart | undefined =>
          home.charts.find((chart) => chart.id === id),
      };
    },
  };
}

let orderNumber = 0;
export function order(
  run: ReturnType<typeof business>['run'],
  at: string,
  cents: number,
  options: {
    status?: string;
    items?: [string, number][];
    conversation?: string;
    client?: string;
  } = {},
) {
  const number = ++orderNumber;
  run(
    `INSERT INTO orders(id,tenant_id,order_number,status,total_cents,conversation_id,contact_id,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
    `o${number}`,
    T,
    number,
    options.status ?? 'done',
    cents,
    options.conversation ?? null,
    options.client ? `c-${options.client}` : null,
    utc(at),
  );
  for (const [name, quantity] of options.items ?? [])
    run(
      'INSERT INTO order_items(id,tenant_id,order_id,name,quantity,unit_price_cents,total_cents) VALUES(?,?,?,?,?,100,100)',
      `i${number}${name}`,
      T,
      `o${number}`,
      name,
      quantity,
    );
}
