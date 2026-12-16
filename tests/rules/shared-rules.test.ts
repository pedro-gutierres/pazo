import test from 'node:test';
import assert from 'node:assert/strict';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { handoffRule } from '../helpers/rule-fixtures';
import { account, activationPath, api, operate, ready, setup } from '../helpers/account-fixtures';
import { setChannelConfig } from '../helpers/reply-fixtures';

test('Funis validam playbook e links e protegem vínculos entre negócios', async () => {
  const { db, env } = setup();
  const owner = await account(env, { modules: { agenda: false } });
  const other = await account(env, { vertical: 'consultive' });
  const channel = '/api/channels/whatsapp/config';
  const create = (definition: object, cookie = owner.cookie) =>
    api(env, '/api/rules', cookie, { ...definition, name: 'Atendimento' });
  assert.equal(
    (await api(env, channel, owner.cookie, { response_delay_seconds: 180.5 }, 'PATCH')).status,
    400,
  );
  assert.equal(
    (await api(env, channel, owner.cookie, { objective: 'schedule' }, 'PATCH')).status,
    400,
  );
  for (const definition of [
    { steps: { products: [] } },
    {
      steps: { conversion_offers: [{ name: 'Kit', url: 'https://example.test/kit' }] },
    },
    { steps: { service_ids: ['avaliacao'], price: 'R$ 100' } },
    { steps: { invite_text: 'Cortesia' } },
    { steps: { service_ids: [] } },
    {
      steps: { attendance_mode: 'local_agenda', qualification_questions: ['Pergunta'] },
    },
    {
      steps: {
        attendance_mode: 'chat',
        qualification_questions: Array(11).fill('Pergunta'),
      },
    },
    {
      steps: {
        ...handoffRule.steps,
        faq_items: [{ question: 'Prazo', answer: '' }],
      },
    },
  ])
    assert.equal((await create(definition)).status, 400);
  const profileConfigs = async () =>
    ((await (await api(env, '/api/attendance/profiles', owner.cookie)).json()) as any).profiles;
  const previousProfileConfigs = await profileConfigs();
  assert.equal((await create({ ...handoffRule, channel: 'whatsapp' })).status, 400);
  assert.equal(
    (await create({ ...handoffRule, behavior: { response_delay_seconds: 180.5 } })).status,
    400,
  );
  assert.equal((await create({ ...handoffRule, behavior: { voice_replies: 'true' } })).status, 400);
  const response = await create({
    ...handoffRule,
    steps: { ...handoffRule.steps, faq_items: [{ question: ' Prazo? ', answer: ' Dois dias. ' }] },
    behavior: { response_delay_seconds: 180, message_style: ' Mensagens breves. ' },
  });
  assert.equal(response.status, 201);
  const { rule } = (await response.json()) as any;
  assert.deepEqual(rule.channels, []);
  assert.deepEqual(await profileConfigs(), previousProfileConfigs);
  assert.deepEqual(rule.steps.faq_items, [{ question: 'Prazo?', answer: 'Dois dias.' }]);
  const path = '/api/rules/' + rule.id;
  await assertNotFoundWithoutChanges(db, () => api(env, path, other.cookie), 'GET ' + path);
  await assertNotFoundWithoutChanges(
    db,
    () =>
      api(
        env,
        '/api/attendance/profiles/default/rule',
        other.cookie,
        { ruleId: rule.id, allowCatalogActions: false, expectedRevision: 1 },
        'PUT',
      ),
    'PUT /api/attendance/profiles/default/rule',
  );
  assert.equal(
    (await setChannelConfig(env, owner.cookie, 'whatsapp', { rule_id: rule.id })).status,
    200,
  );
  const profilesAfter = (await profileConfigs()) as any[];
  assert.equal(profilesAfter.find((p) => p.isDefault)?.ruleId, rule.id);
  const fetched = (await (await api(env, path, owner.cookie)).json()) as any;
  assert.deepEqual(fetched.rule.behavior, {
    response_delay_seconds: 180,
    message_style: 'Mensagens breves.',
  });
  assert.equal(
    (await api(env, path, owner.cookie, { active: false, updated_at: rule.updated_at }, 'PATCH'))
      .status,
    400,
  );
  const review = await api(env, path, owner.cookie, { updated_at: rule.updated_at }, 'DELETE');
  assert.equal(review.status, 409);
  const confirmation = (await review.json()) as any;
  assert.equal(confirmation.code, 'RULE_DELETE_CONFIRMATION');
  assert.equal(
    (
      await api(
        env,
        path,
        owner.cookie,
        { updated_at: rule.updated_at, confirmation: confirmation.confirmation },
        'DELETE',
      )
    ).status,
    200,
  );
  const profilesAfterDelete = (await profileConfigs()) as any[];
  assert.equal(profilesAfterDelete.find((p) => p.isDefault)?.ruleId, null);
  assert.equal(
    (await api(env, '/api/business/config', owner.cookie, { faq_items: [] }, 'PATCH')).status,
    400,
  );
});

test('Excluir regra compartilhado confirma e pausa ambos os canais', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id, false);
  const created = await api(env, '/api/rules', user.cookie, {
    ...handoffRule,
    name: 'Compartilhado',
  });
  const { rule } = (await created.json()) as any;
  for (const channel of ['whatsapp', 'instagram'])
    assert.equal(
      (await setChannelConfig(env, user.cookie, channel, { rule_id: rule.id })).status,
      200,
    );
  const igDelete = db.sqlite
    .prepare(
      `INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
       VALUES(?,'instagram','instagram-delete','connected','mock')`,
    )
    .run(user.id);
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(user.id, Number(igDelete.lastInsertRowid));
  assert.equal((await operate(env, user.cookie)).status, 200);
  assert.equal((await operate(env, user.cookie, true, 'instagram')).status, 200);
  const path = '/api/rules/' + rule.id;
  const remove = (confirmation?: string) =>
    api(
      env,
      path,
      user.cookie,
      { updated_at: rule.updated_at, ...(confirmation ? { confirmation } : {}) },
      'DELETE',
    );
  const review = (await (await remove()).json()) as any;
  assert.equal(review.code, 'RULE_DELETE_CONFIRMATION');
  assert.deepEqual(
    review.channels.map((item: any) => item.channel),
    ['whatsapp', 'instagram'],
  );
  await db
    .prepare(
      "UPDATE channel_accounts SET ai_version=ai_version+1 WHERE tenant_id=?1 AND channel='whatsapp'",
    )
    .bind(user.id)
    .run();
  const outdated = await remove(review.confirmation);
  assert.equal(outdated.status, 409);
  const fresh = (await outdated.json()) as any;
  assert.equal((await remove(fresh.confirmation)).status, 200);
  const { access } = (await (await api(env, '/api/onboarding', user.cookie)).json()) as any;
  for (const channel of ['whatsapp', 'instagram']) {
    assert.equal(access.channels[channel].enabled, false);
    assert.equal(access.channels[channel].rule, null);
  }
  assert.equal((await api(env, path, user.cookie)).status, 404);
});

test('Editar funil compartilhado exige confirmação atual e pausa somente quando perde prontidão', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  await ready(db, user.id, false);
  const create = await api(env, '/api/rules', user.cookie, { ...handoffRule, name: 'Equipe' });
  const { rule } = (await create.json()) as any;
  const path = '/api/rules/' + rule.id;
  for (const channel of ['whatsapp', 'instagram']) {
    assert.equal(
      (await setChannelConfig(env, user.cookie, channel, { rule_id: rule.id })).status,
      200,
    );
  }
  const igTest = db.sqlite
    .prepare(
      `INSERT INTO channel_accounts(tenant_id,channel,external_account_id,status,access_token_enc)
       VALUES(?,'instagram','instagram-test','connected','mock-instagram')`,
    )
    .run(user.id);
  const igTestId = Number(igTest.lastInsertRowid);
  db.sqlite
    .prepare(
      "INSERT OR IGNORE INTO attendance_bindings(tenant_id,channel_account_id,attendance_id) VALUES(?,?,'default')",
    )
    .run(user.id, igTestId);
  assert.equal((await operate(env, user.cookie)).status, 200);
  const review = await api(env, activationPath + '?channelAccountId=' + igTestId, user.cookie);
  assert.equal(review.status, 200);
  const reviewId = ((await review.json()) as any).review.id;

  const edit = (payload: object) => api(env, path, user.cookie, payload, 'PATCH');
  const nameChange = { updated_at: rule.updated_at, name: 'Equipe atualizada' };
  const preview = await edit(nameChange);
  assert.equal(preview.status, 409);
  const first = (await preview.json()) as any;
  assert.deepEqual(
    first.impact.map(({ channel, pauses }: any) => ({ channel, pauses })),
    [{ channel: 'whatsapp', pauses: false }],
  );
  const saved = await edit({ ...nameChange, confirmation: first.confirmation });
  assert.equal(saved.status, 200);
  const current = ((await saved.json()) as any).rule;
  assert.equal(
    (
      await api(env, activationPath, user.cookie, {
        channelAccountId: igTestId,
        enabled: true,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
        reviewId,
      })
    ).status,
    409,
  );
  assert.equal((await operate(env, user.cookie, true, 'instagram')).status, 200);

  const behavior = { updated_at: current.updated_at, behavior: { tone: 'sofisticado' } };
  const behaviorPreview = await edit(behavior);
  assert.equal(behaviorPreview.status, 409);
  const behaviorReview = (await behaviorPreview.json()) as any;
  assert.deepEqual(
    behaviorReview.impact.map(({ channel, pauses }: any) => ({ channel, pauses })),
    [
      { channel: 'whatsapp', pauses: false },
      { channel: 'instagram', pauses: false },
    ],
  );
  const behaviorSave = await edit({ ...behavior, confirmation: behaviorReview.confirmation });
  assert.equal(behaviorSave.status, 200);
  const edited = ((await behaviorSave.json()) as any).rule;
  assert.deepEqual(edited.behavior, behavior.behavior);
  assert.notEqual(edited.updated_at, current.updated_at);

  await db
    .prepare('UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=?1')
    .bind(user.id)
    .run();
  const person = db.sqlite.prepare('SELECT id FROM business_people WHERE tenant_id=?').get(user.id);
  const schedule = {
    updated_at: edited.updated_at,
    steps: {
      ...handoffRule.steps,
      attendance_mode: 'local_agenda_with_room_link',
      service_id: 'avaliacao',
      professional_ids: [person?.id],
      scheduling_policy: 'customer_preference',
      room_link: 'https://example.test/meeting',
    },
  };
  const updated = await edit(schedule);
  assert.equal(updated.status, 409);
  const next = (await updated.json()) as any;
  assert.deepEqual(
    next.impact.map(({ channel, pauses }: any) => ({ channel, pauses })),
    [
      { channel: 'whatsapp', pauses: true },
      { channel: 'instagram', pauses: true },
    ],
  );
  assert.equal((await edit({ ...schedule, confirmation: first.confirmation })).status, 409);
  assert.equal((await edit({ ...schedule, confirmation: next.confirmation })).status, 200);
  assert.equal((await edit({ ...schedule, confirmation: next.confirmation })).status, 409);
  const { access } = (await (await api(env, '/api/onboarding', user.cookie)).json()) as any;
  for (const channel of ['whatsapp', 'instagram']) {
    assert.equal(access.channels[channel].enabled, false);
    assert.deepEqual(access.channels[channel].blockers, ['agenda']);
  }
});
