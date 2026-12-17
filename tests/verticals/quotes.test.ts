import assert from 'node:assert/strict';
import test from 'node:test';
import { tenantConfig } from '../../src/account';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import { registeredAttendance } from '../../src/app/attendance/attendance-registration';
import {
  applyQuoteAction,
  listWorkspaceQuotes,
  runQuoteFollowUps,
  getQuotesAttendanceState,
  saveQuotesAttendanceConfig,
  saveQuotesPix,
  seedQuotesAttendanceStatement,
  settleQuoteCharge,
} from '../../src/app/workspace/quotes';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { loadBusinessAttendance } from '../../src/attendance';
import { resolveInformedCharge } from '../../src/payments';
import {
  defaultQuotesAttendance,
  quoteDepositCents,
  quoteFollowUpDueMs,
  quoteMessageText,
  QUOTE_FOLLOW_UP_AFTER_MS,
} from '../../src/shared/quotes-contract';
import { formatBrlCents } from '../../src/shared/orders-contract';
import type { Env } from '../../src/shared/types';
import type { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { seedBusiness, testDb } from '../helpers/fixtures';
import { ensureConversation } from '../helpers/conversation-fixtures';

const HOUR = 60 * 60 * 1000;
const TENANT = 'tattoo-1';

async function createStudio(niche: 'tattoo' | 'service_provider' = 'tattoo') {
  const db = testDb();
  const env = {
    DB: db as unknown as D1Database,
    AUTH_SECRET: 'auth-for-quote-tests-32-characters',
    TOKEN_ENCRYPTION_KEY: 'token-key-for-quote-tests-32-chr',
    GRAPH_VERSION: 'v26.0',
  } as Env;
  const userId = seedBusiness(db.sqlite, {
    id: TENANT,
    name: 'Tattoo Ink',
    preset: 'quotes_services',
    niche,
    owner: { email: 'dona@tattoo.test', name: 'Lia' },
  });
  connectWhatsAppFixture(db.sqlite, TENANT, {
    phone: '551199004455',
    diagnosedAt: new Date().toISOString(),
    token: await encryptTenantTokenForEnv('dev-token', env),
  });
  await seedQuotesAttendanceStatement(env.DB, TENANT).run();
  await saveQuotesPix(env.DB, TENANT, {
    pix_key: 'pix@tattooink.com.br',
    pix_recipient_name: 'Tattoo Ink Ltda',
  });
  await saveQuotesAttendanceConfig(env.DB, TENANT, {
    ...defaultQuotesAttendance(),
    deposit_percent: 30,
    conditions: 'Parcelo em até 3x.',
  });
  db.sqlite
    .prepare(
      `INSERT INTO catalog_items(id,tenant_id,vertical,kind,name,available,price_cents,currency,price_type)
       VALUES('tattoo','${TENANT}','quotes','service','Tatuagem',1,NULL,'BRL','quote'),
             ('fine-line','${TENANT}','quotes','service','Fine line',1,30000,'BRL','from')`,
    )
    .run();
  db.sqlite
    .prepare(
      `INSERT INTO quote_service_details(tenant_id,item_id,questions_json) VALUES(?,'tattoo',?)`,
    )
    .run(TENANT, JSON.stringify(['Em que parte do corpo?', 'Qual o tamanho?']));
  return { db, env, userId };
}

async function customerConversation(env: Env, db: MockD1Database) {
  const conv = await ensureConversation(
    env.DB,
    TENANT,
    'whatsapp',
    '551199004455',
    '5511988887777',
    'Marina Souza',
  );
  db.sqlite
    .prepare(`UPDATE conversations SET last_inbound_at=? WHERE id=?`)
    .run(new Date().toISOString(), conv.id);
  return conv;
}

/** Intercepta o envio ao WhatsApp e guarda os textos que sairiam para o cliente. */
function captureWhatsApp(status = 200) {
  const sent: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    assert.match(url, /graph\.facebook\.com/);
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      text?: { body?: string };
    };
    if (body.text?.body) sent.push(body.text.body);
    return status === 200
      ? Response.json({ messages: [{ id: `wamid.${crypto.randomUUID()}` }] })
      : new Response('erro', { status });
  };
  return { sent, restore: () => (globalThis.fetch = original) };
}

async function toolsFor(env: Env) {
  const tenant = (await getTenantById(env.DB, TENANT))!;
  const rule = await loadBusinessAttendance(env.DB, tenant);
  assert.ok(rule, 'o atendimento de Orçamentos carrega');
  const reg = registeredAttendance(tenant, rule, tenantConfig(tenant), true);
  assert.ok(reg?.executeTool);
  return { tenant, reg, execute: reg.executeTool };
}

test('Orçamentos: contrato calcula sinal, retomada antes da janela e a mensagem do valor', () => {
  assert.equal(quoteDepositCents(80000, 30), 24000);
  assert.equal(quoteDepositCents(80000, 0), null);
  const sent = Date.parse('2026-12-08T12:00:00Z');
  // Cliente escreveu agora: retoma 20h depois do envio.
  assert.equal(quoteFollowUpDueMs(sent, sent), sent + QUOTE_FOLLOW_UP_AFTER_MS);
  // Cliente escreveu 10h antes: a janela fecha antes das 20h, então retoma 23h depois da mensagem dele.
  assert.equal(quoteFollowUpDueMs(sent, sent - 10 * HOUR), sent + 13 * HOUR);
  // Janela quase fechada: sem tempo útil, não retoma.
  assert.equal(quoteFollowUpDueMs(sent, sent - 21 * HOUR), null);
  assert.equal(quoteFollowUpDueMs(sent, null), null);

  const text = quoteMessageText(
    {
      customer_name: 'Marina Souza',
      service_name: 'Tatuagem',
      options: [
        { id: 'a', label: 'Preta e cinza', price_cents: 60000 },
        { id: 'b', label: 'Colorida', price_cents: 80000 },
      ],
      note: 'Duas sessões.',
      valid_until: '2026-12-15',
    },
    { conditions: 'Parcelo em até 3x.', deposit_percent: 30 },
  );
  assert.match(text, /^Oi, Marina!/);
  assert.match(text, /Preta e cinza: \*R\$\s?600,00\*/);
  assert.match(text, /Vale até 15\/12\. Parcelo em até 3x\. Para reservar, o sinal é de 30%/);
  assert.match(text, /qual opção prefere/);
});

test('Orçamentos (produção): a IA coleta, o dono manda o valor, o cliente aprova e manda o sinal', async () => {
  const { db, env, userId } = await createStudio();
  const { tenant, reg, execute } = await toolsFor(env);
  for (const name of [
    'ver_servicos_orcamento',
    'registrar_pedido_orcamento',
    'anexar_ao_orcamento',
    'responder_orcamento',
    'registrar_comprovante_pagamento',
  ]) {
    assert.ok(reg.toolNames.includes(name), name);
  }
  const conv = await customerConversation(env, db);
  db.sqlite
    .prepare(
      `INSERT INTO messages(tenant_id,channel,conversation_id,external_contact_id,direction,body,media_key,media_type)
       VALUES(?,'whatsapp',?,'5511988887777','in','','media/ref.jpg','image')`,
    )
    .run(TENANT, conv.id);
  const ctx = {
    db: env.DB,
    tenantId: TENANT,
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conv.id,
    contactId: conv.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: false,
  };

  const services = await execute('ver_servicos_orcamento', {}, ctx);
  const list = services?.payload.services as Array<{
    id: string;
    price: string | null;
    questions: string[];
  }>;
  assert.deepEqual(list.map((item) => item.id).sort(), ['fine-line', 'tattoo']);
  assert.match(String(list.find((item) => item.id === 'fine-line')?.price), /A partir de/);
  assert.deepEqual(list.find((item) => item.id === 'tattoo')?.questions, [
    'Em que parte do corpo?',
    'Qual o tamanho?',
  ]);
  assert.equal((services!.payload.rules as { deposit_percent: number }).deposit_percent, 30);

  const registered = await execute(
    'registrar_pedido_orcamento',
    {
      service_id: 'tattoo',
      customer_name: 'Marina',
      answers: [
        { question: 'Em que parte do corpo?', answer: 'Antebraço' },
        { question: 'Qual o tamanho?', answer: '15 cm' },
      ],
      summary: 'Leão realista no antebraço, 15 cm.',
    },
    ctx,
  );
  assert.equal(registered?.isError, undefined);
  assert.equal(registered?.payload.attached_media, 1);
  assert.match(String(registered?.payload.message), /NUNCA informe preço/);
  const quoteId = String(registered?.payload.quote_id);

  // Mesmo serviço ainda esperando preço: a IA atualiza o pedido em vez de abrir outro.
  const again = await execute(
    'registrar_pedido_orcamento',
    { service_id: 'tattoo', answers: [], summary: 'Leão realista, agora com juba colorida.' },
    ctx,
  );
  assert.equal(again?.payload.quote_id, quoteId);

  let { quotes, total } = await listWorkspaceQuotes(env.DB, TENANT);
  assert.equal(total, 1);
  assert.equal(quotes[0]?.status, 'waiting');
  assert.equal(quotes[0]?.media.length, 1);

  // O cliente não pode aprovar antes de o valor chegar.
  const early = await execute('responder_orcamento', { decision: 'accept' }, ctx);
  assert.equal(early?.payload.error, 'no_sent_quote');

  // O dono responde com duas opções: o orçamento sai pelo WhatsApp e a retomada fica marcada.
  const whatsapp = captureWhatsApp();
  const now = Date.now();
  let priced: Awaited<ReturnType<typeof applyQuoteAction>>;
  try {
    priced = await applyQuoteAction(
      env,
      TENANT,
      quoteId,
      {
        action: 'price',
        options: [
          { label: 'Preta e cinza', price_cents: 60000 },
          { label: 'Colorida', price_cents: 80000 },
        ],
        note: 'Duas sessões.',
      },
      now,
    );
  } finally {
    whatsapp.restore();
  }
  assert.equal(priced.delivery, 'sent');
  assert.equal(priced.quote.status, 'sent');
  assert.equal(whatsapp.sent.length, 1);
  assert.match(whatsapp.sent[0]!, /Seu orçamento de \*Tatuagem\*/);
  const due = db.sqlite.prepare(`SELECT follow_up_due_at FROM quotes WHERE id=?`).get(quoteId) as {
    follow_up_due_at: string;
  };
  assert.equal(Date.parse(due.follow_up_due_at), now + QUOTE_FOLLOW_UP_AFTER_MS);
  const outbound = db.sqlite
    .prepare(`SELECT count(*) AS n FROM messages WHERE conversation_id=? AND direction='out'`)
    .get(conv.id) as { n: number };
  assert.equal(outbound.n, 1, 'o orçamento fica no histórico da conversa');

  // Com duas opções, a IA precisa saber qual o cliente quer.
  const ambiguous = await execute('responder_orcamento', { decision: 'accept' }, ctx);
  assert.equal(ambiguous?.payload.error, 'choose_option');
  const colorida = priced.quote.options.find((option) => option.label === 'Colorida')!;
  const accepted = await execute(
    'responder_orcamento',
    { decision: 'accept', option_id: colorida.id },
    ctx,
  );
  assert.equal(accepted?.payload.status, 'approved');
  assert.deepEqual(accepted?.payload.payment, {
    deposit: formatBrlCents(24000),
    pix_key: 'pix@tattooink.com.br',
    pix_recipient_name: 'Tattoo Ink Ltda',
  });

  const proof = await execute(
    'registrar_comprovante_pagamento',
    {
      is_receipt: true,
      amount_cents: 24000,
      recipient_name: 'Tattoo Ink Ltda',
      paid_at: new Date().toISOString(),
      reference_code: 'E12345678202612081200QTE',
    },
    ctx,
  );
  assert.equal(proof?.isError, undefined);
  assert.match(String(proof?.payload.message), /NUNCA diga que o pagamento foi confirmado/);
  ({ quotes } = await listWorkspaceQuotes(env.DB, TENANT));
  const approved = quotes[0]!;
  assert.equal(approved.approved_cents, 80000);
  assert.equal(approved.deposit_cents, 24000);
  assert.equal(approved.payment_status, 'informed');
  assert.ok(approved.proof?.charge_id);

  // O dono confere o Pix: o orçamento acompanha a cobrança.
  const resolved = await resolveInformedCharge(env.DB, {
    tenantId: TENANT,
    id: approved.proof!.charge_id,
    confirm: true,
    actor: { id: userId, name: 'Lia' },
  });
  assert.ok(resolved);
  await settleQuoteCharge(env.DB, TENANT, quoteId, 'paid');
  await applyQuoteAction(env, TENANT, quoteId, {
    action: 'agreed_date',
    agreed_date: '2026-12-20 14:00',
  });
  const done = await applyQuoteAction(env, TENANT, quoteId, { action: 'done' });
  assert.equal(done.quote.status, 'done');
  assert.equal(done.quote.payment_status, 'paid');
  assert.equal(done.quote.agreed_date, '2026-12-20 14:00');
});

test('Prestador registra o orçamento com foto e só oferece valor depois da análise', async (t) => {
  const { db, env } = await createStudio('service_provider');
  t.after(() => db.sqlite.close());
  db.sqlite.exec(`UPDATE catalog_items SET name='Instalação de luminária' WHERE id='tattoo';
    UPDATE quote_service_details SET questions_json='["Qual é o local da instalação?"]' WHERE item_id='tattoo';`);
  const { tenant, execute } = await toolsFor(env);
  const conversation = await customerConversation(env, db);
  const ctx = {
    db: env.DB,
    tenantId: TENANT,
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conversation.id,
    contactId: conversation.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: false,
  };
  db.sqlite
    .prepare(`INSERT INTO messages(tenant_id,channel,conversation_id,external_contact_id,direction,body,media_key,media_type)
    VALUES(?,'whatsapp',?,'5511988887777','in','','media/luminaria.jpg','image')`)
    .run(TENANT, conversation.id);
  const opened = await execute(
    'registrar_pedido_orcamento',
    {
      service_id: 'tattoo',
      summary: 'Instalar luminária na cozinha.',
      answers: [{ question: 'Qual é o local da instalação?', answer: 'Cozinha' }],
    },
    ctx,
  );
  assert.equal(opened?.isError, undefined);
  assert.equal(opened?.payload.attached_media, 1);
  const { quotes } = await listWorkspaceQuotes(env.DB, TENANT);
  assert.equal(quotes[0]?.status, 'waiting');
  assert.equal(quotes[0]?.media.length, 1);
  const premature = await execute('responder_orcamento', { decision: 'accept' }, ctx);
  assert.equal(premature?.payload.error, 'no_sent_quote');
  assert.equal(
    db.sqlite.prepare('SELECT COUNT(*) AS n FROM charges WHERE tenant_id=?').get(TENANT)?.n,
    0,
  );
});

test('Orçamentos: sem envio possível, o dono recebe o texto para mandar do celular', async () => {
  const { db, env } = await createStudio();
  const { tenant, execute } = await toolsFor(env);
  const conv = await customerConversation(env, db);
  const ctx = {
    db: env.DB,
    tenantId: TENANT,
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conv.id,
    contactId: conv.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: false,
  };
  const registered = await execute(
    'registrar_pedido_orcamento',
    { service_id: 'tattoo', answers: [{ question: 'Tamanho?', answer: '5 cm' }], summary: 'x' },
    ctx,
  );
  const quoteId = String(registered?.payload.quote_id);
  // Última mensagem do cliente há 2 dias: a janela de 24h já fechou.
  db.sqlite
    .prepare(`UPDATE conversations SET last_inbound_at=? WHERE id=?`)
    .run(new Date(Date.now() - 48 * HOUR).toISOString(), conv.id);
  const whatsapp = captureWhatsApp();
  try {
    const result = await applyQuoteAction(env, TENANT, quoteId, {
      action: 'price',
      options: [{ label: '', price_cents: 25000 }],
      note: '',
    });
    assert.equal(result.delivery, 'window_closed');
    assert.equal(result.quote.status, 'sent');
    assert.match(String(result.message), /Valor: \*R\$\s?250,00\*/);
    assert.equal(whatsapp.sent.length, 0);
  } finally {
    whatsapp.restore();
  }
  const due = db.sqlite.prepare(`SELECT follow_up_due_at FROM quotes WHERE id=?`).get(quoteId) as {
    follow_up_due_at: string | null;
  };
  assert.equal(due.follow_up_due_at, null, 'sem envio, não há retomada');
});

test('Orçamentos: a retomada sai uma vez e é dispensada quando o cliente já respondeu', async () => {
  const { db, env } = await createStudio();
  const { tenant, execute } = await toolsFor(env);
  const conv = await customerConversation(env, db);
  const ctx = {
    db: env.DB,
    tenantId: TENANT,
    channel: 'whatsapp',
    mode: 'production' as const,
    conversationId: conv.id,
    contactId: conv.contact_id,
    catalog: tenant.catalog,
    allowCatalogActions: false,
  };
  const quoteIds: string[] = [];
  for (const service of ['tattoo', 'fine-line']) {
    const registered = await execute(
      'registrar_pedido_orcamento',
      { service_id: service, answers: [{ question: 'Tamanho?', answer: '5 cm' }], summary: 'x' },
      ctx,
    );
    quoteIds.push(String(registered?.payload.quote_id));
  }
  const now = Date.now();
  const whatsapp = captureWhatsApp();
  try {
    for (const id of quoteIds) {
      await applyQuoteAction(
        env,
        TENANT,
        id,
        { action: 'price', options: [{ label: '', price_cents: 40000 }], note: '' },
        now,
      );
    }
    assert.equal(whatsapp.sent.length, 2);
    // Antes da hora, nada sai.
    assert.deepEqual(await runQuoteFollowUps(env, now + HOUR), { total: 0, sent: 0, skipped: 0 });
    const later = now + QUOTE_FOLLOW_UP_AFTER_MS + HOUR;
    const first = await runQuoteFollowUps(env, later);
    assert.deepEqual(first, { total: 2, sent: 2, skipped: 0 });
    assert.match(whatsapp.sent[2]!, /Conseguiu ver o orçamento/);
    // Nunca duas vezes.
    assert.deepEqual(await runQuoteFollowUps(env, later + HOUR), {
      total: 0,
      sent: 0,
      skipped: 0,
    });
  } finally {
    whatsapp.restore();
  }

  // Outro orçamento, e o cliente responde antes da retomada: ela é dispensada.
  const third = await execute(
    'registrar_pedido_orcamento',
    { service_name: 'Cobertura', answers: [{ question: 'O quê?', answer: 'Nome' }], summary: 'y' },
    ctx,
  );
  const thirdId = String(third?.payload.quote_id);
  const sentAt = Date.now();
  const whatsapp2 = captureWhatsApp();
  try {
    await applyQuoteAction(
      env,
      TENANT,
      thirdId,
      { action: 'price', options: [{ label: '', price_cents: 30000 }], note: '' },
      sentAt,
    );
    db.sqlite
      .prepare(`UPDATE conversations SET last_inbound_at=? WHERE id=?`)
      .run(new Date(Date.now() + 60_000).toISOString(), conv.id);
    const result = await runQuoteFollowUps(env, sentAt + QUOTE_FOLLOW_UP_AFTER_MS + HOUR);
    assert.deepEqual(result, { total: 1, sent: 0, skipped: 1 });
    assert.equal(whatsapp2.sent.length, 1, 'só o orçamento saiu');
  } finally {
    whatsapp2.restore();
  }
});

test('Orçamentos no simulador: a IA conversa igual, sem gravar nada', async () => {
  const { db, env } = await createStudio();
  const { tenant, execute } = await toolsFor(env);
  const ctx = {
    db: env.DB,
    tenantId: TENANT,
    channel: 'whatsapp',
    mode: 'simulation' as const,
    catalog: tenant.catalog,
    allowCatalogActions: false,
  };
  const services = await execute('ver_servicos_orcamento', { query: 'tatuagem' }, ctx);
  assert.deepEqual(
    (services!.payload.services as Array<{ id: string }>).map((item) => item.id),
    ['tattoo'],
  );
  const registered = await execute(
    'registrar_pedido_orcamento',
    { service_id: 'tattoo', answers: [{ question: 'Tamanho?', answer: '5 cm' }], summary: 'x' },
    ctx,
  );
  assert.equal(registered?.payload.simulation, true);
  assert.equal(
    (await execute('responder_orcamento', { decision: 'accept' }, ctx))?.payload.ok,
    true,
  );
  const count = db.sqlite.prepare(`SELECT count(*) AS n FROM quotes`).get() as {
    n: number;
  };
  assert.equal(count.n, 0);
});

test('Orçamentos: pedir sinal exige a chave Pix, e salvar um não mexe no outro', async () => {
  const { env } = await createStudio();
  const noPix = { pix_key: '', pix_recipient_name: '' };
  const state = async () => (await getQuotesAttendanceState(env.DB, TENANT)).attendance;

  await assert.rejects(saveQuotesPix(env.DB, TENANT, noPix), /tire o sinal/);
  assert.equal((await state()).pix_key, 'pix@tattooink.com.br');

  await saveQuotesAttendanceConfig(env.DB, TENANT, {
    ...defaultQuotesAttendance(),
    deposit_percent: 0,
  });
  assert.equal((await state()).pix_key, 'pix@tattooink.com.br');

  await saveQuotesPix(env.DB, TENANT, noPix);
  assert.equal((await state()).pix_key, '');
  await assert.rejects(
    saveQuotesAttendanceConfig(env.DB, TENANT, {
      ...defaultQuotesAttendance(),
      deposit_percent: 20,
    }),
    /chave Pix em Configurações/,
  );
});
