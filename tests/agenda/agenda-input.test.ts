import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createSessionToken } from '../../src/account/auth';
import worker from '../../src/index';
import { tenantAccessFixture } from '../helpers/tenant-access';

const blocks = '/api/agenda/blocks';
const agendaMode = '/api/onboarding/agenda';

async function agendaFixture(t: TestContext) {
  const { db, env, owner } = await tenantAccessFixture(t);
  const user = db.sqlite
    .prepare('SELECT id, email, name FROM users WHERE tenant_id=?')
    .get(owner.id) as { id: number; email: string; name: string };
  const token = await createSessionToken(
    { userId: user.id, tenantId: owner.id, email: user.email, name: user.name, role: 'user' },
    env.AUTH_SECRET,
  );
  const raw = (method: string, route: string, body: string) =>
    worker.fetch(
      new Request('https://pazo.test' + route, {
        method,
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
  return { db, owner, raw, totalChanges: () => changes.get()?.total };
}

test('Bloqueios e modo da agenda indicam o campo com tipo inválido sem alterar o banco', async (t) => {
  const { owner, totalChanges } = await agendaFixture(t);
  const before = totalChanges();

  for (const [method, route, body, field] of [
    ['POST', blocks, { professionalId: true, startsAt: '2030-01-07T10:00' }, 'professionalId'],
    ['POST', blocks, { professionalId: 1, startsAt: 20300107 }, 'startsAt'],
    ['POST', blocks, { professionalId: 1, endsAt: ['2030-01-07T11:00'] }, 'endsAt'],
    ['DELETE', blocks, { id: '1' }, 'id'],
    ['DELETE', blocks, { id: 1.5 }, 'id'],
    ['POST', agendaMode, { mode: 1 }, 'mode'],
    [
      'POST',
      agendaMode,
      { mode: 'dedicated', maintenanceAcknowledged: 'sim' },
      'maintenanceAcknowledged',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route} (${field})`);
    assert.deepEqual(await response.json(), {
      error: `Confira o campo “${field}”.`,
      code: 'INVALID_BODY',
    });
    assert.equal(totalChanges(), before, `${method} ${route} (${field})`);
  }
});

test('Bloqueios e modo da agenda recusam JSON malformado, lista e corpo acima de 32 KiB', async (t) => {
  const { owner, raw, totalChanges } = await agendaFixture(t);
  const before = totalChanges();

  for (const [method, route] of [
    ['POST', blocks],
    ['DELETE', blocks],
    ['POST', agendaMode],
  ] as const) {
    const malformed = await raw(method, route, '{"id":');
    assert.equal(malformed.status, 400, `${method} ${route} malformed`);
    assert.deepEqual(await malformed.json(), {
      error: 'Envie um corpo com JSON válido.',
      code: 'INVALID_JSON',
    });

    const list = await raw(method, route, '[]');
    assert.equal(list.status, 400, `${method} ${route} list`);
    assert.deepEqual(await list.json(), {
      error: 'O corpo da requisição tem formato inválido.',
      code: 'INVALID_BODY',
    });

    const tooLarge = await owner.call(method, route, { extra: 'é'.repeat(16_384) });
    assert.equal(tooLarge.status, 413, `${method} ${route} too large`);
    assert.deepEqual(await tooLarge.json(), {
      error: 'Conteúdo maior que o limite permitido.',
      code: 'BODY_TOO_LARGE',
    });
    assert.equal(totalChanges(), before, `${method} ${route}`);
  }
});

test('Bloqueios e modo da agenda mantêm as regras e aceitam o ID do profissional como texto', async (t) => {
  const { db, owner, totalChanges } = await agendaFixture(t);

  const before = totalChanges();
  for (const [method, route, body, error] of [
    ['DELETE', blocks, {}, 'Bloqueio inválido.'],
    [
      'POST',
      blocks,
      {
        professionalId: owner.professionalId,
        startsAt: '2030-01-07T11:00',
        endsAt: '2030-01-07T10:00',
      },
      'Informe profissional, início e término válidos (horário de Brasília).',
    ],
    ['POST', agendaMode, { mode: 'outro' }, 'Escolha como a agenda será utilizada.'],
    [
      'POST',
      agendaMode,
      { mode: 'external_manual' },
      'Confirme como manterá os horários externos atualizados ou reservados.',
    ],
  ] as const) {
    const response = await owner.call(method, route, body);
    assert.equal(response.status, 400, `${method} ${route}`);
    assert.equal(((await response.json()) as { error: string }).error, error, `${method} ${route}`);
  }
  assert.equal(totalChanges(), before);

  const created = await owner.call('POST', blocks, {
    professionalId: String(owner.professionalId),
    startsAt: '2030-01-07T10:00',
    endsAt: '2030-01-07T11:00',
    extra: 'ignorado',
  });
  assert.equal(created.status, 201);
  const { id } = (await created.json()) as { id: number };
  assert.deepEqual(
    {
      ...db.sqlite
        .prepare('SELECT professional_id, starts_at, ends_at FROM appointment_blocks WHERE id=?')
        .get(id),
    },
    {
      professional_id: owner.professionalId,
      starts_at: '2030-01-07 10:00',
      ends_at: '2030-01-07 11:00',
    },
  );
  assert.equal((await owner.call('DELETE', blocks, { id })).status, 200);
});

test('Exclusão pela URL aceita o corpo vazio que o navegador envia no DELETE', async (t) => {
  const { owner, raw } = await agendaFixture(t);
  const created = await owner.call('POST', '/api/appointments', {
    patientName: 'Pessoa',
    serviceId: owner.serviceId,
    scheduledAt: '2030-01-07 09:00',
    professionalId: owner.professionalId,
  });
  assert.equal(created.status, 200);
  const { id } = (await created.json()) as { id: number };

  const missing = await raw('DELETE', '/api/appointments', '');
  assert.equal(missing.status, 400);
  assert.equal(((await missing.json()) as { error: string }).error, 'id obrigatório');

  assert.equal((await raw('DELETE', '/api/appointments?id=' + id, '')).status, 200);
  assert.equal(
    (await raw('DELETE', '/api/professionals?id=' + owner.professionalId, '')).status,
    200,
  );
});
