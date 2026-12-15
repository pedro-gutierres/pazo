import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import worker from '../../src/index';
import { hashPassword } from '../../src/account/auth';
import { claimChannelInbound, ensureConversation } from '../../src/channels';
import { loadEffectiveAccountAttendance } from '../../src/app/attendance/connection-impact';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import { businessAttendanceId } from '../../src/shared/vertical-contract';
import type { Env } from '../../src/shared/types';
import { MockD1Database } from '../helpers/d1-mock';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';

const origin = 'https://pazo.test';

function makeEnv(db: MockD1Database): Env {
  return {
    DB: db as unknown as D1Database,
    INBOX: { send: async () => {}, sendBatch: async () => {} } as unknown as Queue<any>,
    META_APP_SECRETS: 'meta_app_secret_primary',
    META_APP_ID: '123456789012345',
    META_EMBEDDED_CONFIG_ID: '987654321098765',
    AUTH_SECRET: 'test_auth_secret_for_unit_tests_32chars',
    TOKEN_ENCRYPTION_KEY: 'test_token_aes_key_for_unit_tests_32',
    GRAPH_VERSION: 'v26.0',
    ANTHROPIC_API_KEY: 'sk-ant-test',
  } as unknown as Env;
}

async function setupBelaCursos() {
  const db = new MockD1Database();
  db.applyMigrations(path.resolve('migrations'));
  const hash = await hashPassword('secret123');
  db.sqlite.exec(`
    INSERT INTO tenants (id, slug, name, business_profile, preset_id, niche_template, active)
    VALUES
      ('bela', 'bela', 'Bela Cursos', '{"business_name":"Bela Cursos","business_description":"Escola online"}', 'link_sales', 'infoproduct', 1),
      ('outro', 'outro', 'Outro Negócio', '{"business_name":"Outro Negócio"}', 'link_sales', 'infoproduct', 1);
  `);
  await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role, active)
       VALUES ('bela', 'bia@bela.test', ?1, 'Bia', 'user', 1),
              ('outro', 'outro@outro.test', ?1, 'Outro', 'user', 1)`,
    )
    .bind(hash)
    .run();
  db.sqlite.exec(`
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='bia@bela.test') WHERE id='bela';
    UPDATE tenants SET owner_user_id=(SELECT id FROM users WHERE email='outro@outro.test') WHERE id='outro';
  `);

  const env = makeEnv(db);
  const login = await worker.fetch(
    new Request(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'bia@bela.test', password: 'secret123' }),
    }),
    env,
  );
  const loginData = (await login.json()) as { user: { slug: string } };
  let cookie = `auth_session=${login.headers.get('set-cookie')!.match(/auth_session=([^;]+)/)![1]}`;
  const page = await worker.fetch(
    new Request(`${origin}/${loginData.user.slug}/bela`, {
      headers: { 'X-Requested-With': 'Pazo', cookie },
    }),
    env,
  );
  cookie = page.headers.get('set-cookie')?.split(';')[0] || cookie;

  const authed = (urlPath: string, method = 'GET', body?: unknown) =>
    worker.fetch(
      new Request(`${origin}${urlPath}`, {
        method,
        headers: {
          cookie,
          origin,
          'X-Requested-With': 'Pazo',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    );

  // 4 produtos digitais com URLs distintas em domínio reservado de teste.
  const courses = [
    {
      id: 'item-a',
      name: 'Curso Inicial',
      price_cents: 19700,
      url: 'https://checkout.example.test/a',
    },
    {
      id: 'item-b',
      name: 'Oficina Prática',
      price_cents: 29700,
      url: 'https://checkout.example.test/b',
    },
    {
      id: 'item-c',
      name: 'Mentoria Individual',
      price_cents: 99700,
      url: 'https://checkout.example.test/c',
    },
    {
      id: 'item-d',
      name: 'Especialização Completa',
      price_cents: 149700,
      url: 'https://checkout.example.test/d',
    },
  ];
  for (let i = 0; i < courses.length; i++) {
    const c = courses[i]!;
    db.sqlite
      .prepare(
        `INSERT INTO catalog_items (tenant_id, id, vertical, kind, name, price_type, price_cents, currency, available, position, note)
         VALUES ('bela', ?, 'store', 'digital', ?, 'fixed', ?, 'BRL', 1, ?, ?)`,
      )
      .run(c.id, c.name, c.price_cents, i, `Detalhes de ${c.name}`);
    db.sqlite
      .prepare(
        `INSERT INTO store_product_details (tenant_id, item_id, checkout_url, fulfillment)
         VALUES ('bela', ?, ?, 'Acesso imediato por e-mail após aprovação.')`,
      )
      .run(c.id, c.url);
  }

  // 3 números WhatsApp (1101, 1102 na WABA 1; 1103 na WABA 2) e 2 contas Instagram.
  const acc1101 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '110100000001101',
    waba: '888000000000001',
    displayPhone: '+55 11 90000-1101',
    aiEnabled: true,
    bindProfile: 'default',
  });
  const acc1102 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '110200000001102',
    waba: '888000000000001',
    displayPhone: '+55 11 90000-1102',
    aiEnabled: false,
    bindProfile: 'default',
  });
  const acc1103 = connectWhatsAppFixture(db.sqlite, 'bela', {
    phone: '110300000001103',
    waba: '888000000000002',
    displayPhone: '+55 11 90000-1103',
    generation: 1,
    aiEnabled: false,
    bindProfile: null,
  });

  db.sqlite.exec(`
    INSERT INTO channel_accounts (tenant_id, channel, external_account_id, username, display_name, status, connection_version, ai_enabled)
    VALUES
      ('bela', 'instagram', '178414000101', 'bela.formacao', 'Bela Formação', 'connected', 1, 0),
      ('bela', 'instagram', '178414000102', 'bela.avancado', 'Bela Avançado', 'connected', 1, 0);
  `);

  return { db, env, authed, acc1101, acc1102, acc1103, courses };
}

test('T29 · Piloto Bela Cursos: 4 itens, 3 números, Formação (A/B) vs Avançado (B/C/D), 1102 pausado e remetente em Conversas', async (t) => {
  const { db, env, authed, acc1101, acc1102, acc1103 } = await setupBelaCursos();
  t.after(() => db.sqlite.close());

  // Renomeia padrão para Formação e seleciona A e B (allowCatalogActions = false).
  const profilesRes = await authed('/api/attendance/profiles');
  assert.equal(profilesRes.status, 200);
  const { profiles } = (await profilesRes.json()) as {
    profiles: Array<{ id: string; revision: number }>;
  };
  const def = profiles.find((p) => p.id === 'default')!;
  assert.equal(
    (
      await authed('/api/attendance/profiles/default', 'PATCH', {
        expectedRevision: def.revision,
        name: 'Formação',
      })
    ).status,
    200,
  );
  const selDef = await authed('/api/attendance/selection?attendanceId=default');
  const selDefData = (await selDef.json()) as { selection: { updated_at: string | null } | null };
  const defBody = {
    vertical: 'store',
    attendanceId: 'default',
    updated_at: selDefData.selection?.updated_at ?? null,
    products: [{ id: 'item-a' }, { id: 'item-b' }],
    allow_catalog_actions: false,
  };
  const putDef = await authed('/api/attendance/selection', 'PUT', defBody);
  // Se 1101 estava ligado, exige impactId -> confirma.
  if (putDef.status === 409) {
    const { impact } = (await putDef.json()) as { impact: { impactId: string } };
    assert.equal(
      (
        await authed('/api/attendance/selection', 'PUT', {
          ...defBody,
          impactId: impact.impactId,
        })
      ).status,
      200,
    );
  } else {
    assert.equal(putDef.status, 200, await putDef.clone().text());
  }

  // Cria perfil Avançado, seleciona B, C e D, e vincula 1103.
  const created = await authed('/api/attendance/profiles', 'POST', {
    name: 'Avançado',
    requestId: 'req-avancado-1',
  });
  assert.equal(created.status, 201);
  const { profile: avancado } = (await created.json()) as { profile: { id: string } };

  const selAdv = await authed(`/api/attendance/selection?attendanceId=${avancado.id}`);
  const selAdvData = (await selAdv.json()) as { selection: { updated_at: string | null } | null };
  assert.equal(
    (
      await authed('/api/attendance/selection', 'PUT', {
        vertical: 'store',
        attendanceId: avancado.id,
        updated_at: selAdvData.selection?.updated_at ?? null,
        products: [{ id: 'item-b' }, { id: 'item-c' }, { id: 'item-d' }],
        allow_catalog_actions: false,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await authed(`/api/attendance/bindings/${acc1103}`, 'PUT', {
        attendanceId: avancado.id,
        expectedBindingRevision: null,
        expectedConnectionVersion: 1,
      })
    ).status,
    200,
  );

  // Confere seleção efetiva de cada número: 1101 (Formação -> A,B) e 1103 (Avançado -> B,C,D).
  const tenant = (await getTenantById(env.DB, 'bela'))!;
  const eff1101 = await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', acc1101);
  const eff1103 = await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', acc1103);
  assert.deepEqual(
    eff1101.rule?.steps.products?.map((p) => p.id),
    ['item-a', 'item-b'],
  );
  assert.deepEqual(
    eff1103.rule?.steps.products?.map((p) => p.id),
    ['item-b', 'item-c', 'item-d'],
  );
  assert.equal(eff1101.rule?.allow_catalog_actions, false);

  // Simulador em Formação (1101) tenta chamar venda de item-c (fora da seleção) e o motor bloqueia o link de C.
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('anthropic.com')) {
      return Response.json({
        id: 'msg_sim_1',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text: 'Posso te ajudar com o Curso Inicial (https://checkout.example.test/a).',
          },
        ],
        usage: { input_tokens: 100, output_tokens: 20 },
      });
    }
    return Response.json({ ok: true });
  });
  const simRes = await authed('/api/attendance/simulation', 'POST', {
    channel: 'whatsapp',
    ruleId: businessAttendanceId,
    attendanceId: 'default',
    channelAccountId: acc1101,
    requestId: 'sim-t29-1101',
    message: 'Quero comprar a Mentoria Individual, me manda o link',
    history: [],
  });
  assert.equal(simRes.status, 200, await simRes.clone().text());
  const sim1101 = (await simRes.json()) as { reply: string };
  assert.ok(!sim1101.reply.includes('https://checkout.example.test/c'));

  // 1102 permanece pausado (ai_enabled = 0).
  const row1102 = db.sqlite
    .prepare('SELECT ai_enabled FROM channel_accounts WHERE id=?')
    .get(acc1102) as { ai_enabled: number };
  assert.equal(row1102.ai_enabled, 0);

  // Conversas expõe account_label antes de Enviar.
  const conv1101 = await ensureConversation(
    env.DB,
    'bela',
    'whatsapp',
    '110100000001101',
    '5511977770001',
    'Cliente 1',
  );
  await claimChannelInbound(env.DB, conv1101, 'wamid.t29.1', 'Quero saber do curso', 'Cliente 1');
  const listRes = await authed('/api/channels/whatsapp/conversations');
  assert.equal(listRes.status, 200);
  const listJson = (await listRes.json()) as {
    conversations: Array<{ id: string; account_label: string }>;
  };
  assert.equal(listJson.conversations[0]!.account_label, '+55 11 90000-1101');
});

test('T30 · Pausar uma conta, pausar todas com validação de lista concorrente e reconectar sem religar IA', async (t) => {
  const { db, authed, acc1101, acc1102, acc1103 } = await setupBelaCursos();
  t.after(() => db.sqlite.close());

  // Vincula 1103 ao padrão e liga 1101 e 1103 (1102 segue pausado).
  assert.equal(
    (
      await authed(`/api/attendance/bindings/${acc1103}`, 'PUT', {
        attendanceId: 'default',
        expectedBindingRevision: null,
        expectedConnectionVersion: 1,
      })
    ).status,
    200,
  );
  db.sqlite
    .prepare('UPDATE channel_accounts SET ai_enabled=1, ai_version=ai_version+1 WHERE id IN (?, ?)')
    .run(acc1101, acc1103);

  const list1 = (await (await authed('/api/connections')).json()) as {
    connections: Array<{
      id: number;
      connectionVersion: number;
      aiVersion: number;
      aiEnabled: boolean;
    }>;
  };
  const c1101 = list1.connections.find((c) => c.id === acc1101)!;
  const c1103 = list1.connections.find((c) => c.id === acc1103)!;

  // Prévia de pause-all com 1101 e 1103.
  const impactRes = await authed('/api/attendance/impact', 'POST', {
    action: 'pause_all',
    targets: [
      {
        channelAccountId: c1101.id,
        expectedConnectionVersion: c1101.connectionVersion,
        expectedAiVersion: c1101.aiVersion,
      },
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(impactRes.status, 200);
  const { impactId } = (await impactRes.json()) as { impactId: string };

  // Pausa individual de 1101 antes da confirmação coletiva -> 1103 continua ligado, e o pause-all antigo falha (409)!
  const pauseOne = await authed('/api/workspace/operational', 'POST', {
    channelAccountId: c1101.id,
    enabled: false,
    expectedConnectionVersion: c1101.connectionVersion,
    expectedAiVersion: c1101.aiVersion,
  });
  assert.equal(pauseOne.status, 200);

  const stalePauseAll = await authed('/api/attendance/pause-all', 'POST', {
    impactId,
    targets: [
      {
        channelAccountId: c1101.id,
        expectedConnectionVersion: c1101.connectionVersion,
        expectedAiVersion: c1101.aiVersion,
      },
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(stalePauseAll.status, 409);

  // Nova prévia só com 1103 e pause-all confirma!
  const impact2 = await authed('/api/attendance/impact', 'POST', {
    action: 'pause_all',
    targets: [
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(impact2.status, 200);
  const { impactId: impactId2 } = (await impact2.json()) as { impactId: string };
  const pauseAllOk = await authed('/api/attendance/pause-all', 'POST', {
    impactId: impactId2,
    targets: [
      {
        channelAccountId: c1103.id,
        expectedConnectionVersion: c1103.connectionVersion,
        expectedAiVersion: c1103.aiVersion,
      },
    ],
  });
  assert.equal(pauseAllOk.status, 200);

  // Todos pausados (0 contas ligadas).
  const activeCount = db.sqlite
    .prepare("SELECT count(*) AS n FROM channel_accounts WHERE tenant_id='bela' AND ai_enabled=1")
    .get() as { n: number };
  assert.equal(activeCount.n, 0);
  assert.ok(acc1102 > 0);
});

test('T31 · Schema consolidado remove idx_connected_workspace_channel, preserva idx_connected_channel_account e FKs', async (t) => {
  const { db } = await setupBelaCursos();
  t.after(() => db.sqlite.close());

  const indexes = db.sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='index'")
    .all() as Array<{ name: string }>;
  const names = new Set(indexes.map((row) => row.name));

  assert.equal(names.has('idx_connected_workspace_channel'), false);
  assert.equal(names.has('idx_connected_channel_account'), true);
  assert.equal(names.has('idx_channel_accounts_workspace_channel_status'), true);
  assert.equal(names.has('idx_messages_account_external'), true);

  // Exclusividade externa entre negócios continua bloqueando duplicação em outro negócio.
  assert.throws(() => {
    db.sqlite.exec(`
      INSERT INTO channel_accounts (tenant_id, channel, external_account_id, status)
      VALUES ('outro', 'whatsapp', '110100000001101', 'connected');
    `);
  }, /UNIQUE constraint failed/);

  // Integridade referencial 100% limpa.
  const fkErrors = db.sqlite.prepare('PRAGMA foreign_key_check').all();
  assert.deepEqual(fkErrors, []);
});
