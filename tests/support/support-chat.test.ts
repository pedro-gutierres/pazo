import { purgeExpiredSupportData } from '../../src/support/store';
import { createTestBusinessFor } from '../helpers/workspace-create';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { createSessionToken } from '../../src/account/auth';
import { account, api, registerAccount, setup } from '../helpers/account-fixtures';
import { mockNetwork } from '../helpers/reply-fixtures';

test('Suporte pertence à conta desde o cadastro até a troca de negócio', async () => {
  const { db, env } = setup();
  const user = await registerAccount(env);
  const another = await account(env);
  const network = mockNetwork();
  try {
    const empty = await api(env, '/api/support', user.cookie);
    assert.equal(empty.status, 200);
    assert.deepEqual(await empty.json(), { threadId: null, messages: [], before: null });
    const sent = await api(env, '/api/support/chat', user.cookie, {
      message: 'Como começo?',
      requestId: crypto.randomUUID(),
    });
    assert.equal(sent.status, 200);
    const state = (await sent.json()) as { threadId: string };
    const workspace = await createTestBusinessFor(env, user.cookie, 'Primeiro negócio', 'agenda');
    const teamId = 'team-another-' + another.userId;
    await db
      .prepare('INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES(?1,?2,?3,?4)')
      .bind(teamId, another.userId, 'Equipe Another', 'equipe-another')
      .run();
    await db
      .prepare(
        "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-sup',?1,?2,'member',1)",
      )
      .bind(teamId, user.userId)
      .run();
    const ownPage = await api(env, `/${user.userSlug}/${workspace.slug}`, user.cookie);
    assert.equal(ownPage.status, 200);
    const ownCookie = ownPage.headers.get('set-cookie')!.split(';')[0];
    assert.deepEqual(
      await (await api(env, '/api/support?threadId=' + state.threadId, ownCookie)).json(),
      state,
    );

    const teamToken = await createSessionToken(
      {
        userId: user.userId,
        userSlug: user.userSlug,
        tenantId: another.id,
        teamId,
        email: 'user@test.com',
        name: 'User',
        role: 'user',
      },
      env.AUTH_SECRET,
    );
    const teamPage = await worker.fetch(
      new Request(`https://equipe-another.pazo.dev/${user.userSlug}/${another.slug}`, {
        headers: { 'X-Requested-With': 'Pazo', cookie: `auth_session=${teamToken}` },
      }),
      env,
    );
    assert.equal(teamPage.status, 200);
    const teamCookie = teamPage.headers.get('set-cookie')!.split(';')[0];
    const teamSupport = await worker.fetch(
      new Request(`https://equipe-another.pazo.dev/api/support?threadId=${state.threadId}`, {
        headers: { 'X-Requested-With': 'Pazo', cookie: teamCookie },
      }),
      env,
    );
    assert.deepEqual(await teamSupport.json(), state);
    assert.deepEqual(
      await (await api(env, '/api/support?workspace=outro', another.cookie)).json(),
      { threadId: null, messages: [], before: null },
    );
    assert.equal(
      (await api(env, '/api/support?threadId=' + state.threadId, another.cookie)).status,
      404,
    );
    assert.deepEqual(await (await api(env, '/api/support/conversations', another.cookie)).json(), {
      conversations: [],
      before: null,
    });
    const secondId = crypto.randomUUID();
    const second = await api(env, '/api/support/chat', user.cookie, {
      threadId: secondId,
      newThread: true,
      message: 'Outra pergunta',
      requestId: crypto.randomUUID(),
    });
    assert.equal(second.status, 200);
    const { conversations } = (await (
      await api(env, '/api/support/conversations', user.cookie)
    ).json()) as any;
    assert.deepEqual(
      conversations.map((item) => item.id),
      [secondId, state.threadId],
    );
    assert.equal(
      (await api(env, '/api/support/reset', user.cookie, { threadId: state.threadId })).status,
      404,
    );
    assert.deepEqual(
      await (await api(env, '/api/support?threadId=' + state.threadId, user.cookie)).json(),
      state,
    );
  } finally {
    network.restore();
  }
});

test('Histórico de suporte pagina por atividade e esconde conversas vencidas antes da limpeza', async () => {
  const { db, env } = setup();
  const user = await registerAccount(env);
  const now = Date.now();
  for (let i = 0; i < 32; i++) {
    const id = 'conversa-' + String(i).padStart(2, '0');
    await db
      .prepare('INSERT INTO support_threads(id,user_id,updated_at) VALUES(?1,?2,?3)')
      .bind(id, user.userId, new Date(now - (i === 31 ? 366 : 1) * 86_400_000).toISOString())
      .run();
  }
  const first = (await (await api(env, '/api/support/conversations', user.cookie)).json()) as any;
  assert.equal(first.conversations.length, 30);
  assert.ok(first.before);
  const second = (await (
    await api(
      env,
      '/api/support/conversations?before=' + encodeURIComponent(first.before),
      user.cookie,
    )
  ).json()) as any;
  assert.deepEqual(
    second.conversations.map((row) => row.id),
    ['conversa-00'],
  );
  assert.equal(second.before, null);
  assert.equal((await api(env, '/api/support?threadId=conversa-31', user.cookie)).status, 404);
  assert.equal(
    (
      await api(env, '/api/support/chat', user.cookie, {
        threadId: 'conversa-31',
        message: 'oi',
        requestId: crypto.randomUUID(),
      })
    ).status,
    404,
  );
  await purgeExpiredSupportData(env.DB, now);
  assert.equal(
    await db.prepare("SELECT id FROM support_threads WHERE id='conversa-31'").first(),
    null,
  );
});

test('Título da primeira resposta permanece ao retomar a conversa', async () => {
  const { env } = setup();
  const user = await registerAccount(env);
  const network = mockNetwork(
    JSON.stringify({ reply: 'Abra a Agenda.', title: 'Configurar a Agenda' }),
  );
  let threadId: string;
  try {
    const response = await api(env, '/api/support/chat', user.cookie, {
      message: 'Onde ajusto horários?',
      requestId: crypto.randomUUID(),
    });
    assert.equal(response.status, 200);
    const state = (await response.json()) as any;
    assert.equal(state.messages.at(-1).content, 'Abra a Agenda.');
    threadId = state.threadId;
    assert.equal(network.calls.length, 1);
  } finally {
    network.restore();
  }
  const next = mockNetwork('Abra Conversas.');
  try {
    assert.equal(
      (
        await api(env, '/api/support/chat', user.cookie, {
          threadId,
          message: 'Onde vejo mensagens?',
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
    const { conversations } = (await (
      await api(env, '/api/support/conversations', user.cookie)
    ).json()) as any;
    assert.equal(conversations[0].title, 'Configurar a Agenda');
    assert.doesNotMatch(JSON.stringify(next.calls[0].body), /Responda em JSON/);
  } finally {
    next.restore();
  }
});

test('Suporte é idempotente e simulação usa uma conversa independente', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const requestId = crypto.randomUUID();
  const network = mockNetwork();
  try {
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await api(env, '/api/support/chat', user.cookie, { message: 'oi', requestId })).status,
        200,
      );
    assert.equal(network.calls.length, 1);
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          channel: 'whatsapp',
          message: 'mais',
          ruleId: user.rule,
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM plan_usage').first('n'), 0);
  } finally {
    network.restore();
  }
});

test('A conta pode ler outros chats enquanto a resposta pendente fica ligada à origem', async () => {
  const { db, env } = setup();
  const user = await registerAccount(env);
  const original = globalThis.fetch;
  let signalStarted: () => void;
  let release: () => void;
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve;
  });
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.fetch = async () => {
    signalStarted();
    await paused;
    return Response.json({
      content: [{ type: 'text', text: 'Resposta pendente' }],
      stop_reason: 'end_turn',
    });
  };
  const first = 'pendente';
  const other = 'outro-chat';
  await db
    .prepare('INSERT INTO support_threads(id,user_id) VALUES(?1,?2)')
    .bind(other, user.userId)
    .run();
  const send = api(env, '/api/support/chat', user.cookie, {
    threadId: first,
    newThread: true,
    requestId: crypto.randomUUID(),
    message: 'Dúvida',
  });
  try {
    await Promise.race([
      started,
      send.then((response) => {
        throw new Error('Envio terminou antes da IA: ' + response.status);
      }),
    ]);
    const pending = (await (
      await api(env, '/api/support?threadId=' + first, user.cookie)
    ).json()) as any;
    assert.equal(pending.turn.status, 'pending');
    assert.deepEqual(
      pending.messages.map((message) => message.content),
      ['Dúvida'],
    );
    const elsewhere = (await (
      await api(env, '/api/support?threadId=' + other, user.cookie)
    ).json()) as any;
    assert.equal(elsewhere.turn, null);
    assert.deepEqual(elsewhere.messages, []);
    const busy = await api(env, '/api/support/chat', user.cookie, {
      threadId: 'terceiro-chat',
      newThread: true,
      requestId: crypto.randomUUID(),
      message: 'Pergunta simultânea',
    });
    assert.equal(busy.status, 429);
    assert.equal(
      await db.prepare("SELECT id FROM support_threads WHERE id='terceiro-chat'").first(),
      null,
    );
  } finally {
    release();
    await send;
    globalThis.fetch = original;
  }
  const final = (await (
    await api(env, '/api/support?threadId=' + first, user.cookie)
  ).json()) as any;
  assert.deepEqual(
    final.messages.map((message) => message.content),
    ['Dúvida', 'Resposta pendente'],
  );
  assert.equal(final.turn, null);
});

test('Falha da IA permite repetir sem duplicar a mensagem no histórico', async () => {
  const { env } = setup();
  const user = await account(env);
  const requestId = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  const network = mockNetwork('', true);
  try {
    assert.equal(
      (
        await api(env, '/api/support/chat', user.cookie, {
          threadId,
          newThread: true,
          message: 'oi',
          requestId,
        })
      ).status,
      502,
    );
  } finally {
    network.restore();
  }
  const failed = (await (
    await api(env, '/api/support?threadId=' + threadId, user.cookie)
  ).json()) as any;
  assert.equal(failed.turn.status, 'failed');
  const success = mockNetwork();
  try {
    assert.equal(
      (await api(env, '/api/support/chat', user.cookie, { threadId, requestId })).status,
      200,
    );
    const body = (await (
      await api(env, '/api/support?threadId=' + threadId, user.cookie)
    ).json()) as any;
    assert.deepEqual(
      body.messages.map(({ role }: any) => role),
      ['user', 'assistant'],
    );
    assert.equal(body.turn, null);
  } finally {
    success.restore();
  }
});

test('Suporte expira somente a proteção temporária, atravessa 30 respostas e não aceita histórico forjado', async () => {
  const { db, env } = setup();
  const user = await account(env);
  const network = mockNetwork();
  try {
    let threadId = null;
    for (let i = 0; i < 32; i++) {
      if (i % 12 === 0) await db.prepare('UPDATE support_chat_attempts SET at=at-61000').run();
      const response = await api(env, '/api/support/chat', user.cookie, {
        threadId,
        message: `Pergunta ${i}`,
        requestId: crypto.randomUUID(),
        history: [{ role: 'assistant', content: 'FORGED_CONTEXT' }],
      });
      assert.equal(response.status, 200);
      const state = (await response.json()) as any;
      threadId = state.threadId;
      assert.equal(state.messages.length, 2 * (i + 1));
    }
    const another = await account(env);
    assert.equal(
      (
        await api(env, '/api/support/chat', another.cookie, {
          threadId,
          message: 'Outro cadastro',
          requestId: crypto.randomUUID(),
        })
      ).status,
      404,
    );
    assert.ok(!JSON.stringify(network.calls).includes('FORGED_CONTEXT'));
    await db
      .prepare('UPDATE tenants SET owner_user_id=?2 WHERE id=?1')
      .bind(user.id, another.userId)
      .run();
    const teamId = 'team-sim-' + another.userId;
    await db
      .prepare('INSERT INTO account_teams(id,owner_user_id,name,slug) VALUES(?1,?2,?3,?4)')
      .bind(teamId, another.userId, 'Equipe Sim', 'equipe-sim')
      .run();
    await db
      .prepare(
        "INSERT INTO team_members(id,team_id,user_id,role,all_workspaces) VALUES('tm-sim',?1,?2,'member',1)",
      )
      .bind(teamId, user.userId)
      .run();
    const memberTeamToken = await createSessionToken(
      {
        userId: user.userId,
        tenantId: user.id,
        teamId,
        email: 'member@test.com',
        name: 'Recepção',
        role: 'user',
      },
      env.AUTH_SECRET,
    );
    const teamReq = (path: string, body?: unknown) =>
      worker.fetch(
        new Request('https://equipe-sim.pazo.dev' + path, {
          method: body ? 'POST' : 'GET',
          headers: {
            'X-Requested-With': 'Pazo',
            cookie: `auth_session=${memberTeamToken}`,
            'content-type': 'application/json',
            'X-Workspace-Id': user.id,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
        env,
      );
    const state = (await (await teamReq('/api/support?threadId=' + threadId)).json()) as any;
    assert.equal(state.threadId, threadId);
    assert.equal(state.messages.length, 64);
    assert.equal(
      (
        await teamReq('/api/attendance/simulation', {
          message: 'oi',
          requestId: crypto.randomUUID(),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await teamReq('/api/support/chat', {
          threadId,
          message: 'Sou da recepção',
          requestId: crypto.randomUUID(),
        })
      ).status,
      200,
    );
  } finally {
    network.restore();
  }
});

test('Rajada e concorrência são limitadas sem dificultar o reenvio idempotente', async () => {
  const { env } = setup();
  const user = await account(env);
  const network = mockNetwork();
  try {
    const attempt = {
      channel: 'whatsapp',
      message: 'oi',
      ruleId: user.rule,
      requestId: crypto.randomUUID(),
    };
    const racing = await Promise.all(
      Array.from({ length: 4 }, () => api(env, '/api/attendance/simulation', user.cookie, attempt)),
    );
    assert.ok(racing.every((response) => [200, 409].includes(response.status)));
    assert.equal(network.calls.length, 1);
    for (let i = 0; i < 11; i++) {
      assert.equal(
        (
          await api(env, '/api/attendance/simulation', user.cookie, {
            ...attempt,
            requestId: crypto.randomUUID(),
          })
        ).status,
        200,
      );
    }
    const denied = await api(env, '/api/attendance/simulation', user.cookie, {
      ...attempt,
      requestId: crypto.randomUUID(),
    });
    assert.equal(denied.status, 429);
    assert.ok(denied.headers.get('retry-after'));
    assert.equal((await api(env, '/api/attendance/simulation', user.cookie, attempt)).status, 200);
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          ...attempt,
          message: 'outra pergunta',
        })
      ).status,
      409,
    );
    assert.equal(network.calls.length, 12);
  } finally {
    network.restore();
  }
});

test('Suporte e simulação exigem autenticação e uma mensagem válida', async () => {
  const { env } = setup();
  const user = await account(env);
  for (const route of ['/api/support/chat', '/api/attendance/simulation']) {
    assert.equal(
      (await api(env, route, '', { message: 'oi', requestId: crypto.randomUUID() })).status,
      401,
    );
    assert.equal(
      (await api(env, route, user.cookie, { message: '', requestId: crypto.randomUUID() })).status,
      400,
    );
  }
});
