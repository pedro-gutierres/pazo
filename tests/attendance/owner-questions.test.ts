import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { answerOwnerQuestion } from '../../src/app/workspace/owner-answers';
import { runAttendanceEngine } from '../../src/attendance/engine/engine';
import { notifyGraveCase, recordOwnerQuestion } from '../../src/attendance/owner/owner-questions';
import { countOpenOwnerQuestions } from '../../src/attendance/owner/owner-questions-repo';
import { ensureConversation } from '../../src/channels';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

// Perguntas ao dono: a IA não sabe algo, pergunta ao dono sem pausar e repassa a resposta. Só caso
// grave pausa e avisa o dono por e-mail.

const TENANT = 'sorriso';
const HOUR = 60 * 60 * 1000;
const modules = { agenda: true, crm: false, followup: false, tracking: false, health: true };

async function createClinic() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-owner-tests-32-characters',
    TOKEN_ENCRYPTION_KEY: 'token-key-for-owner-tests-32-chr',
    GRAPH_VERSION: 'v26.0',
    RESEND_API_KEY: 're_test',
  } as Env;
  const userId = Number(
    db.sqlite
      .prepare(
        `INSERT INTO users(tenant_id,email,password_hash,name,role,slug) VALUES(?,'ana@sorriso.test','h','Ana','user','ana')`,
      )
      .run(TENANT).lastInsertRowid,
  );
  db.sqlite
    .prepare(
      `INSERT INTO tenants(id,name,slug,preset_id,niche_template,business_profile,owner_user_id)
       VALUES(?,'Sorriso Claro','sorriso-claro','agenda_services','dentist',?,?)`,
    )
    .run(TENANT, JSON.stringify({ business_name: 'Sorriso Claro' }), userId);
  connectWhatsAppFixture(db.sqlite, TENANT, {
    phone: '551199004455',
    diagnosedAt: new Date().toISOString(),
    token: await encryptTenantTokenForEnv('dev-token', env),
  });
  const conv = await ensureConversation(
    env.DB,
    TENANT,
    'whatsapp',
    '551199004455',
    '5511988887777',
    'Marina',
  );
  return { db, env, conv };
}

function inboundAt(db: MockD1Database, conversationId: string, ms: number) {
  db.sqlite
    .prepare('UPDATE conversations SET last_inbound_at=? WHERE id=?')
    .run(new Date(ms).toISOString(), conversationId);
}

function questionRow(db: MockD1Database) {
  return db.sqlite
    .prepare('SELECT status, answer FROM attendance_owner_questions WHERE tenant_id=?')
    .get(TENANT) as { status: string; answer: string | null };
}

/** Intercepta a rede: guarda textos do WhatsApp e e-mails do Resend. */
function captureNetwork() {
  const whatsapp: string[] = [];
  const emails: Array<{ to: string[]; subject: string; html: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (url.includes('resend.com')) {
      emails.push(body);
      return Response.json({ id: 'email-1' });
    }
    if (body.text?.body) whatsapp.push(body.text.body);
    return Response.json({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] });
  }) as typeof fetch;
  return { whatsapp, emails, restore: () => (globalThis.fetch = original) };
}

/** Motor com uma chamada de ferramenta e depois uma resposta em texto. */
async function engineWithTool(
  name: string,
  input: Record<string, unknown>,
  runtime: Record<string, unknown>,
) {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) {
      return Response.json({
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 't1', name, input }],
      });
    }
    return Response.json({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Vou confirmar e já te falo.' }],
    });
  }) as typeof fetch;
  try {
    return await runAttendanceEngine({
      env: { ANTHROPIC_API_KEY: 'test-key', CLAUDE_MODEL: 'mock', DB: {} as D1Database } as Env,
      tenantId: TENANT,
      conversationId: 'conv-1',
      mode: 'production',
      channel: 'whatsapp',
      config: { business_name: 'Sorriso Claro' },
      catalog: [],
      rule: null,
      modules,
      allowCatalogActions: false,
      canBookCatalog: false,
      history: [{ role: 'user', content: 'Vocês aceitam Unimed?' }],
      runtime: {
        proposeMeeting: async () => ({ ok: false, message: '' }),
        bookAppointment: async () => ({ ok: false, message: '' }),
        confirmAppointment: async () => ({ ok: false, message: '' }),
        ...runtime,
      },
    });
  } finally {
    globalThis.fetch = original;
  }
}

test('perguntar_ao_dono grava a pergunta e não pausa a conversa', async () => {
  const asked: string[] = [];
  const result = await engineWithTool(
    'perguntar_ao_dono',
    { question: 'Aceita Unimed?' },
    { askOwner: async (question: string) => void asked.push(question) },
  );
  assert.deepEqual(asked, ['Aceita Unimed?']);
  assert.equal(result?.handoff, undefined);
  assert.equal(result?.reply, 'Vou confirmar e já te falo.');

  const { db, env, conv } = await createClinic();
  await recordOwnerQuestion(env.DB, TENANT, conv.id, 'Aceita Unimed?');
  await recordOwnerQuestion(env.DB, TENANT, conv.id, 'Aceita Unimed?');
  assert.equal(await countOpenOwnerQuestions(env.DB, TENANT), 1, 'a mesma pergunta não repete');
  assert.equal(questionRow(db).status, 'open');
});

test('resposta dentro da janela chega ao cliente com o texto do dono', async () => {
  const { db, env, conv } = await createClinic();
  inboundAt(db, conv.id, Date.now() - HOUR);
  const id = await recordOwnerQuestion(env.DB, TENANT, conv.id, 'Aceita Unimed?');
  const network = captureNetwork();
  try {
    const result = await answerOwnerQuestion(env, TENANT, id!, 'Sim, aceitamos Unimed.');
    assert.deepEqual(result, { delivered: true });
  } finally {
    network.restore();
  }
  assert.equal(network.whatsapp.length, 1);
  assert.match(network.whatsapp[0]!, /Sim, aceitamos Unimed\./);
  assert.deepEqual(
    { ...questionRow(db) },
    { status: 'answered', answer: 'Sim, aceitamos Unimed.' },
  );
  assert.equal(await countOpenOwnerQuestions(env.DB, TENANT), 0);
});

test('resposta fora da janela marca expirada e devolve delivered=false', async () => {
  const { db, env, conv } = await createClinic();
  inboundAt(db, conv.id, Date.now() - 30 * HOUR);
  const id = await recordOwnerQuestion(env.DB, TENANT, conv.id, 'Aceita Unimed?');
  const network = captureNetwork();
  try {
    assert.deepEqual(await answerOwnerQuestion(env, TENANT, id!, 'Sim.'), {
      delivered: false,
    });
  } finally {
    network.restore();
  }
  assert.equal(network.whatsapp.length, 0);
  assert.equal(questionRow(db).status, 'expired');
});

test('caso grave pausa e manda e-mail ao dono', async () => {
  const graves: string[] = [];
  const result = await engineWithTool(
    'transferir_para_equipe',
    { reason: 'Sangramento que não para', grave: true },
    { notifyGrave: async (reason: string) => void graves.push(reason) },
  );
  assert.equal(result?.handoff, 'Sangramento que não para');
  assert.deepEqual(graves, ['Sangramento que não para']);

  const { env, conv } = await createClinic();
  const network = captureNetwork();
  try {
    await notifyGraveCase(env, TENANT, conv.id, 'Sangramento que não para', 'key-1');
  } finally {
    network.restore();
  }
  assert.equal(network.emails.length, 1);
  assert.deepEqual(network.emails[0]!.to, ['ana@sorriso.test']);
  assert.equal(network.emails[0]!.subject, 'Um cliente precisa de você agora');
  assert.match(network.emails[0]!.html, /\/ana\/sorriso-claro#conversas/);
  assert.match(network.emails[0]!.html, /Sangramento que não para/);
});

test('pedido de uma pessoa pausa sem e-mail', async () => {
  const graves: string[] = [];
  const result = await engineWithTool(
    'transferir_para_equipe',
    { reason: 'Quer falar com a dentista', support: true },
    { notifyGrave: async (reason: string) => void graves.push(reason) },
  );
  assert.equal(result?.handoff, 'Quer falar com a dentista');
  assert.deepEqual(graves, []);
});
