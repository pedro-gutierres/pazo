import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCommercialAccess } from '../../src/app/workspace/workspace-readiness';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import {
  claudeText,
  claudeToolUse,
  lastToolResult,
  withQualificationEvidence,
} from '../helpers/rule-fixtures';
import { seedCatalogFixture } from '../helpers/catalog-fixtures';
import {
  account,
  api,
  catalog,
  immediate,
  operate,
  ready,
  setup,
} from '../helpers/account-fixtures';
import {
  inbound,
  mockNetwork,
  queueJob,
  setChannelConfig,
  type MockClaudeReply,
} from '../helpers/reply-fixtures';

test('Fila usa os closers e a duração da reunião, envia sala só após reservar e mantém idempotência', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const professionalId = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id');
  seedCatalogFixture(db.sqlite, user.id, [
    ...catalog,
    {
      id: 'estrategia',
      kind: 'service',
      page: 'services',
      modality: 'online',
      name: 'Sessão de estratégia',
      duration: '45 min',
      pricing: 'free',
    },
  ]);
  const roomLink = 'https://example.test/closer';
  const create = (
    serviceId: string | null = 'estrategia',
    professionalIds: number[] = [professionalId!],
  ) =>
    api(env, '/api/rules', user.cookie, {
      name: 'Reunião com sala',
      behavior: immediate,
      steps: {
        qualification_questions: ['Qual é o objetivo?'],
        attendance_mode: 'local_agenda_with_room_link',
        service_id: serviceId,
        professional_ids: professionalIds,
        scheduling_policy: 'customer_preference',
        room_link: roomLink,
      },
    });
  assert.equal((await create(null)).status, 400);
  assert.equal((await create('inexistente')).status, 404);
  assert.equal((await create('estrategia', [])).status, 400);
  const { rule } = (await (await create()).json()) as any;
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const offerMock = (): MockClaudeReply => (body, call) => {
    if (call === 1)
      return withQualificationEvidence(
        body,
        claudeToolUse('oferecer_horario_reuniao', {
          preferred_at: '2030-01-02 11:00',
        }),
        ['Quero automatizar a agenda'],
      );
    return claudeText(String(lastToolResult(body)?.message ?? 'Horário disponível.'));
  };
  const bookingMock =
    (qualified = true): MockClaudeReply =>
    (body, call) => {
      if (call === 1) {
        return claudeToolUse('agendar_horario', {
          professional_id: 999,
          customer_name: 'Contato',
          service_name: 'Serviço errado',
          scheduled_at: '2030-01-02 11:00',
          qualified,
        });
      }
      const res = lastToolResult(body);
      return claudeText(
        res?.ok ? String(res.message) : String(res?.message ?? 'Vamos continuar a qualificação.'),
      );
    };

  const early = mockNetwork(bookingMock(false));
  try {
    await inbound(env, user.id, 'closer-sem-qualificacao');
    assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 0);
    assert.doesNotMatch(
      early.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /example.test|reservado!/,
    );
  } finally {
    early.restore();
  }

  const offered = mockNetwork(offerMock());
  try {
    await inbound(env, user.id, 'closer-oferta', 'Quero automatizar a agenda');
    assert.match(
      offered.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /02\/01\/2030 às 11:00/,
    );
    assert.doesNotMatch(
      offered.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /example.test/,
    );
  } finally {
    offered.restore();
  }

  const first = mockNetwork(bookingMock(true));
  try {
    await inbound(env, user.id, 'closer-reserva');
    await inbound(env, user.id, 'closer-reserva');
    const appointments = db.sqlite
      .prepare(
        'SELECT service_id,service_name,professional_id,duration FROM appointments WHERE tenant_id=?',
      )
      .all(user.id);
    assert.deepEqual(
      appointments.map((row) => ({ ...row })),
      [
        {
          service_id: 'estrategia',
          service_name: 'Sessão de estratégia',
          professional_id: professionalId,
          duration: '45 min',
        },
      ],
    );
    assert.equal(first.calls.filter((call) => call.body?.type === 'text').length, 1);
    assert.match(
      first.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /https:\/\/example.test\/closer/,
    );
    await inbound(env, user.id, 'closer-conflito');
    assert.doesNotMatch(
      first.calls.filter((call) => call.body?.type === 'text').at(-1)!.body.text.body,
      /example.test/,
    );
  } finally {
    first.restore();
  }

  const added = await api(env, '/api/professionals', user.cookie, {
    name: 'Outra profissional',
    workingDays: [0, 1, 2, 3, 4, 5, 6],
  });
  assert.equal(added.status, 200);
  const { id: otherId } = (await added.json()) as { id: number };
  const multi = await create('estrategia', [professionalId!, otherId]);
  assert.equal(multi.status, 201);
  const multiId = ((await multi.json()) as any).rule.id;
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: multiId })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const access = await loadCommercialAccess(
    env.DB,
    (await getTenantById(env.DB, user.id))!,
    'whatsapp',
  );
  assert.equal(access.rule?.id, multiId);
  assert.deepEqual(access.blockers, []);
  assert.equal(access.can_operate, true);
  const secondOffer = mockNetwork(offerMock());
  try {
    assert.equal(
      (await inbound(env, user.id, 'closer-multi-oferta', 'Quero automatizar a agenda')).acked,
      true,
    );
    assert.match(
      secondOffer.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /Outra profissional/,
    );
  } finally {
    secondOffer.restore();
  }
  const available = mockNetwork(bookingMock(true));
  try {
    assert.equal((await inbound(env, user.id, 'closer-multi-reserva')).acked, true);
    assert.match(
      available.calls.find((call) => call.body?.type === 'text')!.body.text.body,
      /example.test\/closer/,
    );
    assert.equal(
      db.sqlite
        .prepare('SELECT count(*) AS total FROM appointments WHERE professional_id=?')
        .get(otherId)?.total,
      1,
    );
  } finally {
    available.restore();
  }
});

test('Reunião oferece o próximo horário dos closers selecionados e respeita três horas após o aceite', async (t) => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id);
  const other = await db
    .prepare('SELECT id FROM business_people WHERE tenant_id=?1')
    .bind(user.id)
    .first<number>('id');
  const add = async (name: string) => {
    const response = await api(env, '/api/professionals', user.cookie, {
      name,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    });
    assert.equal(response.status, 200);
    return ((await response.json()) as { id: number }).id;
  };
  const first = await add('Closer A');
  const second = await add('Closer B');
  seedCatalogFixture(db.sqlite, user.id, [
    ...catalog,
    {
      id: 'reuniao',
      kind: 'service',
      page: 'services',
      modality: 'online',
      name: 'Reunião de estratégia',
      duration: '30 min',
      pricing: 'free',
    },
  ]);
  const create = (
    scheduling_policy: 'earliest_available' | 'customer_preference',
    professional_ids = [first, second],
  ) =>
    api(env, '/api/rules', user.cookie, {
      name: 'Reunião',
      behavior: immediate,
      steps: {
        qualification_questions: ['Qual é o objetivo?'],
        attendance_mode: 'local_agenda_with_room_link',
        service_id: 'reuniao',
        professional_ids,
        scheduling_policy,
        room_link: 'https://example.test/sala',
      },
    });
  assert.equal((await create('earliest_available', [first, 999999])).status, 404);
  const proactive = await create('earliest_available');
  assert.equal(proactive.status, 201);
  const preferred = await create('customer_preference');
  assert.equal(preferred.status, 201);
  const proactiveFunnel = ((await proactive.json()) as any).rule;
  assert.deepEqual(proactiveFunnel.steps.professional_ids, [first, second]);
  assert.equal(
    (await setChannelConfig(env, user.cookie, 'whatsapp', { rule_id: proactiveFunnel.id })).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const block = (id: number, start: string, end: string) =>
    db
      .prepare(`INSERT INTO appointment_blocks(tenant_id,professional_id,starts_at,ends_at)
    VALUES (?1,?2,?3,?4)`)
      .bind(user.id, id, start, end)
      .run();
  await block(first, '2030-01-02 10:30', '2030-01-02 12:00');
  await block(second, '2030-01-02 11:00', '2030-01-02 11:30');

  const now = Date.parse('2030-01-02T11:00:00Z');
  const clock = t.mock.method(Date, 'now', () => now);
  const send = async (
    messageId: string,
    userText: string,
    reply: MockClaudeReply,
    timestamp = now,
  ) => {
    const network = mockNetwork(reply);
    try {
      assert.equal(
        (
          await queueJob(env, {
            phoneNumberId: 'phone-' + user.id,
            from: '5511999999999',
            channel: 'whatsapp' as const,
            waMessageId: messageId,
            timestamp: timestamp / 1000,
            type: 'text',
            text: userText,
          })
        ).acked,
        true,
      );
      return network.calls.find((call) => call.body?.type === 'text')!.body.text.body as string;
    } finally {
      network.restore();
    }
  };
  const callToolAndEcho =
    (tool: string, input: Record<string, unknown>, evidence?: string): MockClaudeReply =>
    (body, call) => {
      if (call !== 1) return claudeText(String(lastToolResult(body)?.message ?? 'Ok.'));
      const response = claudeToolUse(tool, input);
      return evidence ? withQualificationEvidence(body, response, [evidence]) : response;
    };
  try {
    const early = await send(
      'reuniao-antes',
      'Como funciona?',
      callToolAndEcho('oferecer_horario_reuniao', { qualified: false }),
    );
    assert.doesNotMatch(early, /Posso marcar a reunião/);
    const waiting = await send(
      'reuniao-sem-aceite',
      'Quero melhorar o atendimento.',
      callToolAndEcho('oferecer_horario_reuniao', {}, 'Quero melhorar o atendimento'),
    );
    assert.match(waiting, /prosseguir para a reunião/);
    const invitation = await send(
      'reuniao-aceite',
      'Sim, quero prosseguir para a reunião.',
      callToolAndEcho('oferecer_horario_reuniao', { qualified: true, agreed: true }),
    );
    assert.match(invitation, /02\/01\/2030 às 11:30 com Closer B/);
    assert.doesNotMatch(invitation, /example.test/);
    assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 0);
    const confirmation = await send(
      'reuniao-confirmacao',
      'Confirmo 11h30.',
      callToolAndEcho('agendar_horario', {
        customer_name: 'Contato',
        scheduled_at: '2030-01-02 11:30',
        professional_id: other,
        qualified: true,
      }),
    );
    assert.match(confirmation, /11:30 · com Closer B/);
    assert.match(confirmation, /https:\/\/example\.test\/sala/);
    assert.deepEqual(
      { ...db.sqlite.prepare('SELECT professional_id,scheduled_at FROM appointments').get() },
      { professional_id: second, scheduled_at: '2030-01-02 11:30' },
    );
    const another = await send(
      'reuniao-nova',
      'E se eu quiser outra reunião?',
      callToolAndEcho('oferecer_horario_reuniao', { qualified: true }),
    );
    assert.match(another, /prosseguir para a reunião/);
  } finally {
    clock.mock.restore();
  }

  assert.equal(
    (
      await setChannelConfig(env, user.cookie, 'whatsapp', {
        rule_id: ((await preferred.json()) as any).rule.id,
      })
    ).status,
    200,
  );
  assert.equal((await operate(env, user.cookie)).status, 200);
  const alternative = await send(
    'reuniao-preferencia',
    'Quero melhorar o atendimento. Prefiro 2 de janeiro de 2030 às 11h30.',
    callToolAndEcho(
      'oferecer_horario_reuniao',
      {
        qualified: true,
        preferred_at: '2030-01-02 11:30',
      },
      'Quero melhorar o atendimento',
    ),
    Date.now(),
  );
  assert.match(alternative, /02\/01\/2030 às 12:00/);
  assert.equal(db.sqlite.prepare('SELECT count(*) AS total FROM appointments').get()?.total, 1);
});
