import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CREATION_OUTPUT_SCHEMA,
  creationDecisionFrom,
  decideCreationStep,
  runCreationStep,
  verifyCreationDecision,
} from '../../src/app/business-creation';
import type { CreationModelOutput } from '../../src/app/business-creation-contract';
import { emptyBusinessSheet, type BusinessSheet } from '../../src/shared/business-sheet';
import { AppError } from '../../src/shared/errors';
import type { Env } from '../../src/shared/types';
import { tenantAccessFixture } from '../helpers/tenant-access';
import { signTestDecision } from '../helpers/workspace-create';

// Perguntas de criação (Marco 3.5.2): o Sonnet é simulado; o que se confere aqui é o que o código
// faz com a ficha que ele devolve, a decisão assinada e a gravação do negócio.

type Sheet = BusinessSheet;
const high = <T>(value: T) => ({ value, certainty: 'high' as const });

function output(
  fields: Partial<Sheet>,
  questions: Partial<CreationModelOutput['questions']> = {},
): CreationModelOutput {
  return {
    sheet: {
      ...emptyBusinessSheet(),
      ...fields,
    } as CreationModelOutput['sheet'],
    label: 'Negócio de teste',
    questions: {
      closes_by: null,
      offer: null,
      fixed_price: null,
      sells_products: null,
      name: null,
      team: null,
      ...questions,
    },
  };
}

const env = {
  AUTH_SECRET: 'segredo-das-perguntas-de-criacao-32',
  ANTHROPIC_API_KEY: 'sk-test',
  CLAUDE_ONBOARDING_MODEL: 'claude-sonnet-5-5',
} as Env;

/** O modelo devolve as perguntas em lista (um item por campo em aberto). */
function asModelReply(reply: unknown): unknown {
  const value = reply as { questions?: unknown };
  if (!value || typeof value !== 'object' || Array.isArray(value.questions) || !value.questions)
    return reply;
  const questions = Object.entries(value.questions as Record<string, unknown>)
    .filter(([, question]) => question)
    .map(([field, question]) => ({ field, ...(question as object) }));
  return { ...value, questions };
}

function fakeClaude(reply: unknown, seen: { body?: any; headers?: Headers } = {}) {
  return async (_url: string, init: RequestInit) => {
    seen.body = JSON.parse(String(init.body));
    seen.headers = new Headers(init.headers);
    return Response.json({
      content: [{ type: 'text', text: JSON.stringify(asModelReply(reply)) }],
      stop_reason: 'end_turn',
    });
  };
}

test('Passo: pede ao Sonnet a ficha em JSON com esquema e devolve a pergunta do campo decisivo', async () => {
  const seen: { body?: any; headers?: Headers } = {};
  const result = await runCreationStep(
    env,
    [
      {
        question: 'Com o que você trabalha?',
        answer: 'Barbearia, eu e mais 2 barbeiros',
      },
    ],
    {
      request: fakeClaude(
        output(
          {
            segment: high('barbearia'),
            closes_by: high('appointment'),
            fixed_price: high(true),
          },
          {
            sells_products: {
              text: 'Você vende pomada ou outro produto?',
              options: ['Sim', 'Não'],
            },
          },
        ),
        seen,
      ),
    },
  );
  assert.deepEqual(result, {
    kind: 'ask',
    question: {
      text: 'Você vende pomada ou outro produto?',
      options: ['Sim', 'Não'],
      field: 'sells_products',
    },
    asked: 1,
    max: 6,
  });
  assert.equal(seen.body.model, 'claude-sonnet-5-5');
  assert.deepEqual(seen.body.output_config.format, {
    type: 'json_schema',
    schema: CREATION_OUTPUT_SCHEMA,
  });
  assert.equal(seen.body.fallbacks, 'default');
  assert.equal(seen.headers?.get('anthropic-beta'), 'server-side-fallback-2026-07-01');
  assert.equal(seen.body.tool_choice, undefined);
  assert.match(seen.body.messages[0].content, /Barbearia, eu e mais 2 barbeiros/);
  // A instrução é fixa (cacheável) e lista os vocabulários permitidos por modelo.
  assert.match(seen.body.system[0].text, /orders_menu: pizzeria \(Pizzaria\)/);
});

test('Esquema da ficha cabe nos limites da API: sem união de tipos e perguntas em lista', async () => {
  const schema = JSON.stringify(CREATION_OUTPUT_SCHEMA);
  assert.equal(schema.includes('anyOf'), false);
  assert.equal(schema.includes('"null"'), false);
  assert.equal((CREATION_OUTPUT_SCHEMA as any).properties.questions.type, 'array');

  // Texto vazio e certeza `unknown` viram "sem valor"; campo fora da lista fica sem pergunta.
  const result = await runCreationStep(
    env,
    [{ question: 'Com o que você trabalha?', answer: 'Vendo curso online' }],
    {
      request: fakeClaude({
        ...output({}),
        sheet: {
          ...output({}).sheet,
          segment: { value: '', certainty: 'unknown' },
          closes_by: { value: 'order', certainty: 'unknown' },
        },
        questions: [{ field: 'closes_by', text: 'Como o cliente compra de você?', options: [''] }],
      }),
    },
  );
  assert.deepEqual(result, {
    kind: 'ask',
    question: { text: 'Como o cliente compra de você?', options: [], field: 'closes_by' },
    asked: 1,
    max: 6,
  });
});

test('Passo: sem a pergunta do modelo, usa a pergunta de reserva do campo', () => {
  const step = decideCreationStep(output({}), 0);
  assert.equal(step.kind, 'ask');
  assert.equal(step.kind === 'ask' && step.question.field, 'closes_by');
  assert.ok(step.kind === 'ask' && step.question.options.length > 0);
  // Nome em branco volta para a pergunta do nome, sem opções.
  const blank = decideCreationStep(output({ closes_by: high('link'), name: high('  ') }), 2);
  assert.deepEqual(blank.kind === 'ask' && blank.question.field, 'name');
  assert.deepEqual(blank.kind === 'ask' && blank.question.options, []);
});

test('Passo: fora do alvo não cria e orçamento cria o modelo de Orçamentos', () => {
  assert.deepEqual(decideCreationStep(output({ closes_by: high('elsewhere') }), 1), {
    kind: 'out',
    reason: 'closes_elsewhere',
  });
  assert.deepEqual(decideCreationStep(output({ closes_by: high('unsupported') }), 0), {
    kind: 'out',
    reason: 'unsupported',
  });
  assert.deepEqual(
    decideCreationStep(
      output({
        closes_by: high('quote'),
        name: high('Tattoo Ink'),
        team: high('solo'),
      }),
      1,
    ),
    { kind: 'create', preset: 'quotes_services' },
  );
});

test('Passo: resposta que não segue o esquema vira erro humano, sem criar nada', async () => {
  await assert.rejects(
    runCreationStep(env, [{ question: 'x', answer: 'oi' }], {
      request: fakeClaude({ sheet: {} }),
    }),
    (error: unknown) => error instanceof AppError && error.code === 'CREATION_UNREADABLE',
  );
});

test('Decisão: só o vocabulário permitido pelo modelo entra, e o que o dono contou vai para o perfil', async () => {
  const pizzeria = output({
    segment: high('pizzaria delivery'),
    niche: high('pizzeria'),
    closes_by: high('order'),
    offer: high('food'),
    delivery: high(true),
    pickup: high(false),
    name: high('Bella Massa'),
    city: high('Niterói'),
    hours: high('18h às 23h'),
  });
  const step = decideCreationStep(pizzeria, 1);
  assert.deepEqual(step, { kind: 'create', preset: 'orders_menu' });
  const decision = creationDecisionFrom(pizzeria, 'orders_menu', 1000);
  assert.equal(decision.niche_template, 'pizzeria');
  assert.deepEqual(decision.profile, {
    business_description: 'pizzaria delivery',
    address: 'Niterói',
    hours: '18h às 23h',
  });
  assert.deepEqual(decision.options, {
    delivery: true,
    pickup: false,
    preorder: null,
  });

  // Vocabulário de outro modelo é descartado; saúde vira o vocabulário de consultório.
  const dentist = creationDecisionFrom(
    output({
      niche: high('pizzeria'),
      health: high(true),
      name: high('Odonto'),
    }),
    'agenda_services',
  );
  assert.equal(dentist.niche_template, 'health_clinic');

  const token = await (await import('../../src/app/business-creation')).signCreationDecision(
    env.AUTH_SECRET!,
    decision,
  );
  assert.deepEqual(await verifyCreationDecision(env.AUTH_SECRET!, token, 500), decision);
  await assert.rejects(
    verifyCreationDecision(env.AUTH_SECRET!, token, 1000 + 3 * 60 * 60 * 1000),
    /expirou/,
  );
  await assert.rejects(verifyCreationDecision('outro-segredo', token, 500), /expirou/);
});

test('Passo completo: decisão volta assinada e cria o negócio com as opções contadas', async (t) => {
  const { db, env: fixtureEnv, owner } = await tenantAccessFixture(t);
  const stepEnv = { ...fixtureEnv, ANTHROPIC_API_KEY: 'sk-test' } as Env;
  const result = await runCreationStep(
    stepEnv,
    [
      {
        question: 'Com o que você trabalha?',
        answer: 'Açaí, só retirada no balcão',
      },
      { question: 'Qual é o nome do seu negócio?', answer: 'Açaí da Praia' },
    ],
    {
      request: fakeClaude(
        output({
          niche: high('acai_shop'),
          closes_by: high('order'),
          offer: high('food'),
          delivery: high(false),
          pickup: high(true),
          name: high('Açaí da Praia'),
        }),
      ),
    },
  );
  assert.equal(result.kind, 'ready');
  if (result.kind !== 'ready') return;
  assert.equal(result.name, 'Açaí da Praia');

  // O plano Free permite um negócio ativo: o da fixture sai da conta para abrir espaço.
  db.sqlite.prepare('UPDATE tenants SET active=0 WHERE id=?').run(owner.id);
  const created = await owner.call('POST', '/api/workspaces', {
    decision: result.decision,
  });
  assert.equal(created.status, 201, await created.clone().text());
  const body = (await created.json()) as {
    workspace: { id: string; preset_id: string };
  };
  assert.equal(body.workspace.preset_id, 'orders_menu');
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare('SELECT accepts_delivery, accepts_pickup FROM orders_attendance WHERE tenant_id=?')
        .get(body.workspace.id),
    },
    { accepts_delivery: 0, accepts_pickup: 1 },
  );
  const tenant = db.sqlite
    .prepare('SELECT niche_template, business_profile FROM tenants WHERE id=?')
    .get(body.workspace.id) as {
    niche_template: string;
    business_profile: string;
  };
  assert.equal(tenant.niche_template, 'acai_shop');
  assert.equal(JSON.parse(tenant.business_profile).business_name, 'Açaí da Praia');
});

test('Remontar: só o titular, só com o negócio vazio, e no mesmo endereço', async (t) => {
  const { db, env: fixtureEnv, owner, other } = await tenantAccessFixture(t);
  const decision = (overrides: Partial<Parameters<typeof signTestDecision>[1]> = {}) => ({
    decision: signTestDecision(fixtureEnv.AUTH_SECRET!, {
      preset_id: 'orders_menu',
      niche_template: 'pizzeria',
      name: 'Pizzaria Nova',
      team_structure: 'solo',
      profile: { hours: '18h às 23h' },
      options: { delivery: true, pickup: true, preorder: false },
      ...overrides,
    }),
  });

  // Com item na oferta, o negócio já começou: não troca.
  const busy = await owner.call('POST', '/api/workspace/rebuild', decision());
  assert.equal(busy.status, 409);
  assert.equal(((await busy.json()) as { code: string }).code, 'WORKSPACE_NOT_EMPTY');
  assert.equal(
    (db.sqlite.prepare('SELECT preset_id FROM tenants WHERE id=?').get(owner.id) as any).preset_id,
    'agenda_services_products',
  );

  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(owner.id);
  const rebuilt = await owner.call('POST', '/api/workspace/rebuild', decision());
  assert.equal(rebuilt.status, 200, await rebuilt.clone().text());
  const row = db.sqlite
    .prepare(
      'SELECT preset_id, vertical, niche_template, name, business_profile FROM tenants WHERE id=?',
    )
    .get(owner.id) as Record<string, string>;
  assert.equal(row.preset_id, 'orders_menu');
  assert.equal(row.vertical, 'orders');
  assert.equal(row.niche_template, 'pizzeria');
  assert.equal(row.name, 'Pizzaria Nova');
  assert.equal(JSON.parse(row.business_profile).hours, '18h às 23h');
  assert.ok(db.sqlite.prepare('SELECT 1 FROM orders_attendance WHERE tenant_id=?').get(owner.id));
  // Ferramentas de crescimento voltam para as padrão do modelo novo.
  const addons = (
    db.sqlite.prepare('SELECT addon FROM business_addons WHERE tenant_id=?').all(owner.id) as {
      addon: string;
    }[]
  ).map((entry) => entry.addon);
  assert.ok(!addons.includes('crm'));

  // Com canal conectado, também não troca.
  db.sqlite
    .prepare(
      "INSERT INTO channel_accounts(tenant_id,channel,external_account_id) VALUES(?,'instagram','ig-1')",
    )
    .run(owner.id);
  const connected = await owner.call('POST', '/api/workspace/rebuild', decision());
  assert.equal(connected.status, 409);

  // Quem não é titular do negócio não remonta.
  db.sqlite.prepare('DELETE FROM catalog_items WHERE tenant_id=?').run(other.id);
  db.sqlite.prepare('UPDATE tenants SET owner_user_id=NULL WHERE id=?').run(other.id);
  const notOwner = await other.call('POST', '/api/workspace/rebuild', decision());
  assert.ok([403, 404].includes(notOwner.status), String(notOwner.status));
});
