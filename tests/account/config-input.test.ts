import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import { patchTenantConfig } from '../../src/account';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';

const business = '/api/business/config';
const whatsapp = '/api/channels/whatsapp/config';
const instagram = '/api/channels/instagram/config';

async function configFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t, 'consultive');
  const user = db.sqlite
    .prepare('SELECT id, email, name FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: user.id, tenantId: owner.id, email: user.email, name: user.name, role: 'user' },
    env.AUTH_SECRET,
  );
  const rawCall = (route: string, body: string) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method: 'PATCH',
        body,
        headers: {
          'X-Requested-With': 'Pazo',
          cookie: 'auth_session=' + token,
          'Content-Type': 'application/json',
          'X-Workspace-Id': owner.id,
        },
      }),
      env,
    );
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const totalChanges = () => changes.get()?.total;
  const savedConfig = () =>
    JSON.parse(
      (
        db.sqlite.prepare('SELECT business_profile FROM tenants WHERE id=?').get(owner.id) as {
          business_profile: string;
        }
      ).business_profile,
    ) as Record<string, unknown>;
  return { owner, rawCall, totalChanges, savedConfig };
}

const validDays = Array.from({ length: 7 }, (_, day) => ({
  day,
  enabled: day > 0 && day < 6,
  startHour: '08',
  startMinute: '00',
  endHour: '18',
  endMinute: '00',
}));

test('Configurações indicam o campo com tipo inválido ou desconhecido sem alterar o banco', async (t) => {
  const { owner, totalChanges } = await configFixture(t);
  const before = totalChanges();

  for (const [route, body, field] of [
    [business, { business_name: 123 }, 'business_name'],
    [business, { offerings: 'in_person_services' }, 'offerings'],
    [business, { solo_break_enabled: 'true' }, 'solo_break_enabled'],
    [
      business,
      { schedule_days: validDays.map((d) => ({ ...d, day: String(d.day) })) },
      'schedule_days.0.day',
    ],
    [business, { workspace_name: null }, 'workspace_name'],
    [business, { health: 'sim' }, 'health'],
    [business, { tone: 'tecnico' }, 'tone'],
    [
      whatsapp,
      { channelAccountId: 'abc', expectedRevision: null, typing_indicator: true },
      'channelAccountId',
    ],
    [
      whatsapp,
      { channelAccountId: 1, expectedRevision: '1', typing_indicator: true },
      'expectedRevision',
    ],
    [
      whatsapp,
      { channelAccountId: 1, expectedRevision: null, typing_indicator: 'sim' },
      'typing_indicator',
    ],
    [
      whatsapp,
      { channelAccountId: 1, expectedRevision: null, typing_indicator: true, rule_id: 'r1' },
      'rule_id',
    ],
    [
      instagram,
      {
        channelAccountId: 1,
        expectedRevision: null,
        typing_indicator: true,
        allow_catalog_actions: true,
      },
      'allow_catalog_actions',
    ],
  ] as const) {
    const response = await owner.call('PATCH', route, body);
    assert.equal(response.status, 400, `${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${route} (${field})`);
  }
});

test('Configurações recusam JSON malformado, corpo nulo e corpo acima de 32 KiB', async (t) => {
  const { owner, rawCall, totalChanges } = await configFixture(t);
  const before = totalChanges();

  for (const route of [business, whatsapp, instagram]) {
    const malformed = await rawCall(route, '{"business_name":');
    assert.equal(malformed.status, 400, `${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    for (const body of ['null', '[]']) {
      const invalid = await rawCall(route, body);
      assert.equal(invalid.status, 400, `${route} ${body}`);
      assert.deepEqual(await invalid.json(), {
        error: 'O corpo da requisição tem formato inválido.',
        code: 'INVALID_BODY',
      });
    }

    const tooLarge = await owner.call('PATCH', route, { address: 'é'.repeat(16_384) });
    assert.equal(tooLarge.status, 413, `${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, route);
  }
});

test('Configurações mantêm as regras de negócio, a limpeza com null e o vínculo do canal', async (t) => {
  const { owner, totalChanges, savedConfig } = await configFixture(t);

  const before = totalChanges();
  const tooLong = await owner.call('PATCH', business, { business_name: 'x'.repeat(121) });
  assert.equal(tooLong.status, 400);
  assert.deepEqual(await tooLong.json(), {
    error: 'Revise o campo "Nome do negócio": use até 120 caracteres.',
  });
  const badDays = await owner.call('PATCH', business, {
    schedule_days: validDays.map((d) => ({ ...d, endHour: '07' })),
  });
  assert.equal(badDays.status, 400);
  assert.deepEqual(await badDays.json(), { error: 'Dias ou horários inválidos.' });
  const typing = await owner.call('PATCH', instagram, {
    channelAccountId: 1,
    expectedRevision: null,
    typing_indicator: true,
  });
  assert.equal(typing.status, 400);
  assert.deepEqual(await typing.json(), {
    error: 'O indicador de digitação está disponível no WhatsApp.',
  });
  assert.equal(totalChanges(), before);

  const saved = await owner.call('PATCH', business, {
    address: 'Rua Nova, 10',
    parking: 'Estacionamento na rua',
    schedule_days: validDays.map((d) => ({ ...d, label: 'ignorado' })),
  });
  assert.equal(saved.status, 200);
  assert.equal(savedConfig().address, 'Rua Nova, 10');
  assert.deepEqual(savedConfig().schedule_days, validDays);
  assert.match(String(savedConfig().hours), /Segunda-feira: 08:00 às 18:00/);

  const cleared = await owner.call('PATCH', business, { parking: null });
  assert.equal(cleared.status, 200);
  assert.equal(Object.hasOwn(savedConfig(), 'parking'), false);
  assert.equal(savedConfig().address, 'Rua Nova, 10');

  const missingConn = await owner.call('PATCH', whatsapp, {
    channelAccountId: 999,
    expectedRevision: null,
    typing_indicator: true,
  });
  assert.equal(missingConn.status, 404);
});

test('O domínio das Configurações confere o formato com o mesmo esquema da rota', async (t) => {
  const { db, env, owner } = await tenantAccessFixture(t, 'consultive');
  const changes = db.sqlite.prepare('SELECT total_changes() AS total');
  const before = changes.get()?.total;

  for (const patch of [
    { business_name: 5 },
    { schedule_days: 'segunda a sexta' },
    { offerings: ['online_services'] },
    { team_structure: 'solo' },
    { in_person_location: 'own_place' },
    { product_delivery: ['pickup'] },
    { holiday_service: 'sim' },
    { campo_novo: 'x' },
  ]) {
    await assert.rejects(patchTenantConfig(env.DB, owner.id, patch), {
      message: 'Campos de configuração inválidos.',
    });
  }
  for (const [patch, message] of [
    [{ solo_break_start: '25:00' }, 'Informe um horário válido de início do almoço.'],
    [
      { solo_break_enabled: true, solo_break_start: '13:00', solo_break_end: '12:00' },
      'Informe o início e o término da pausa para almoço corretamente.',
    ],
  ] as const) {
    await assert.rejects(patchTenantConfig(env.DB, owner.id, patch), { message });
  }
  assert.equal(changes.get()?.total, before);

  const saved = await owner.call('PATCH', business, {
    workspace_name: 'Estúdio Novo',
    hours_mode: 'always',
    schedule_days: validDays,
  });
  assert.equal(saved.status, 200);
  const row = db.sqlite
    .prepare('SELECT name, business_profile FROM tenants WHERE id=?')
    .get(owner.id) as {
    name: string;
    business_profile: string;
  };
  assert.equal(row.name, 'Estúdio Novo');
  const config = JSON.parse(row.business_profile) as Record<string, unknown>;
  assert.equal(config.hours, 'Todos os dias, 24 horas');
  assert.equal(Object.hasOwn(config, 'workspace_name'), false);
  assert.equal(Object.hasOwn(config, 'schedule_days'), false);
});
