import assert from 'node:assert/strict';
import test from 'node:test';
import { encryptTenantTokenForEnv } from '../../src/account/auth';
import {
  freeTextWindow,
  metaDay,
  nextBusinessTime,
  scheduleFollowup,
} from '../../src/crm/followup-contract';
import {
  listMetaTemplates,
  renderTemplate,
  templateMatches,
} from '../../src/crm/followup-whatsapp';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import { connectWhatsAppFixture } from '../helpers/whatsapp-fixtures';
import { roleSession } from '../helpers/session-fixtures';
import {
  consentAndDraft,
  fakeTime,
  follow,
  setup,
  tenant,
  textStep,
  waba,
} from '../helpers/followup-fixtures';

test('Follow-up rejeita estágios e passos de outro negócio ao salvar a sequência', async () => {
  const { db, env } = setup();
  await tenant(db, env);
  await tenant(db, env, 'b');
  const owner = await roleSession(db, env, 'owner');
  const other = await roleSession(db, env, 'owner', 'b');
  const route = follow + '/config';
  const saved = await owner(route, 'PUT', { steps: [textStep] });
  assert.equal(saved.status, 200);
  const {
    steps: [step],
    stages: [stage],
  } = (await saved.json()) as {
    steps: { id: string }[];
    stages: { id: string }[];
  };
  await assertNotFoundWithoutChanges(
    db,
    () => other(route, 'PUT', { steps: [{ ...textStep, allowed_stage_ids: [stage.id] }] }),
    'PUT /config com estágio de outro negócio',
  );
  await assertNotFoundWithoutChanges(
    db,
    () => other(route, 'PUT', { steps: [{ ...textStep, id: step.id }] }),
    'PUT /config com passo de outro negócio',
  );
  assert.equal((await owner(route, 'PUT', { steps: [{ ...textStep, id: step.id }] })).status, 200);
});

test('A listagem de envios de Follow-up traz apenas os envios do negócio autenticado', async (t) => {
  t.mock.method(Date, 'now', () => fakeTime);
  const { db, env } = setup();
  await tenant(db, env);
  await tenant(db, env, 'b');
  const other = await roleSession(db, env, 'owner', 'b');
  const draft = await consentAndDraft(db, env);
  const route = follow + '/jobs';
  const own = await draft.owner(route);
  assert.equal(own.status, 200);
  type Job = { id: string; conversation_id: string };
  const jobs = (await own.json()) as { upcoming: Job[] };
  assert.deepEqual(
    jobs.upcoming.map((job) => job.conversation_id),
    [draft.conversationId],
  );
  const checkOtherBusiness = async () => {
    const changes = db.sqlite.prepare('SELECT total_changes() AS total');
    const before = changes.get()?.total;
    const response = await other(route);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      upcoming: [],
      upcoming_total: 0,
      recent: [],
      recent_total: 0,
    });
    assert.equal(changes.get()?.total, before);
  };
  await checkOtherBusiness();

  db.sqlite
    .prepare("UPDATE followup_jobs SET status='canceled' WHERE id=?")
    .run(jobs.upcoming[0].id);
  const history = await draft.owner(route);
  assert.equal(history.status, 200);
  const { recent } = (await history.json()) as { recent: Job[] };
  assert.deepEqual(
    recent.map((job) => job.id),
    [jobs.upcoming[0].id],
  );
  await checkOtherBusiness();
});

test('uses São Paulo business hours and exact window boundaries', () => {
  const all = {
    active_days_json: '[0,1,2,3,4,5,6]',
    active_hours_start: '00:00',
    active_hours_end: '23:59',
  };
  const inbound = Date.parse('2026-11-23T12:00:00Z');
  const rule = { ...all, delay_minutes: 1, window_mode: 'within_24h' } as any;
  assert.deepEqual(scheduleFollowup(rule, inbound, inbound + freeTextWindow - 60_000), {
    outside: false,
    when: inbound + freeTextWindow,
  });
  assert.equal(scheduleFollowup(rule, inbound, inbound + freeTextWindow - 59_999).outside, true);
  assert.equal(
    scheduleFollowup({ ...rule, window_mode: 'template_after_24h' }, inbound, inbound).when,
    inbound + metaDay + 1,
  );
  assert.equal(
    nextBusinessTime(Date.parse('2026-11-21T00:00:00Z'), {
      active_days_json: '[1,2,3,4,5]',
      active_hours_start: '09:00',
      active_hours_end: '18:00',
    }),
    inbound,
  );
});

test('lists approved templates by cursor and keeps positional mappings scoped by component', async () => {
  const { env } = setup();
  let queries = 0;
  const templates = await listMetaTemplates(env, waba, 'secret', async (url) => {
    const request = new URL(url);
    assert.equal(request.hostname, 'graph.facebook.com');
    const row = {
      name: 'retomar',
      language: 'pt_BR',
      status: 'APPROVED',
      category: 'MARKETING',
      parameter_format: 'POSITIONAL',
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Olá {{1}}' },
        { type: 'BODY', text: 'Aqui é {{1}}.' },
      ],
    };
    return ++queries === 1
      ? Response.json({
          data: [{ ...row, status: 'PENDING' }],
          paging: { next: 'ignored', cursors: { after: 'next' } },
        })
      : Response.json({ data: [row] });
  });
  assert.equal(queries, 2);
  assert.equal(templates.length, 1);
  const [template] = templates;
  const params = [
    { component: 'header', position: 1, source: 'contact_name', fallback: 'cliente' },
    { component: 'body', position: 1, source: 'business_name', fallback: 'equipe' },
  ] as const;
  assert.equal(templateMatches(template, [...params]), true);
  assert.equal(templateMatches(template, [params[0], params[0]]), false);
  const send = renderTemplate(template, [...params], null, 'Estúdio');
  assert.equal(send.body, 'Olá cliente\nAqui é Estúdio.');
  assert.deepEqual(
    send.payload.template.components.map((component) => component.parameters[0].text),
    ['cliente', 'Estúdio'],
  );
});

test('Mesmo nome de modelo em duas WABAs carrega e salva o destino escolhido', async (t) => {
  const { db, env } = setup();
  t.after(() => db.sqlite.close());
  await tenant(db, env);
  const secondWaba = '90909';
  connectWhatsAppFixture(db.sqlite, 'a', {
    phone: '1103',
    waba: secondWaba,
    token: await encryptTenantTokenForEnv('second-test-token', env),
  });
  const id = Number(
    db.sqlite.prepare("SELECT id FROM channel_accounts WHERE external_account_id='1103'").get()?.id,
  );
  const api = await roleSession(db, env, 'owner');
  const queried: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const [, destination, endpoint] = new URL(url).pathname.split('/').slice(1);
    assert.equal(endpoint, 'message_templates');
    queried.push(destination!);
    return Response.json({
      data: [
        {
          name: 'retomar',
          language: 'pt_BR',
          status: 'APPROVED',
          category: 'MARKETING',
          components: [
            {
              type: 'BODY',
              text: destination === secondWaba ? 'Segunda conta' : 'Primeira conta {{1}}',
            },
          ],
        },
      ],
    });
  });

  assert.ok(!(await api(follow + '/templates')).ok);
  const templates = await api(follow + '/templates?channelAccountId=' + id);
  assert.equal(templates.status, 200);
  assert.match(JSON.stringify(await templates.json()), /Segunda conta/);
  const steps = [
    {
      ...textStep,
      window_mode: 'template_after_24h',
      message_mode: 'meta_template',
      template_name: 'retomar',
      template_language: 'pt_BR',
      template_params: [],
    },
  ];
  const saved = await api(follow + '/config', 'PUT', { channel_account_id: id, steps });
  assert.equal(saved.status, 200);
  assert.equal(
    db.sqlite.prepare('SELECT template_waba_id FROM followup_rules').get()?.template_waba_id,
    secondWaba,
  );
  const config = (await (await api(follow + '/config')).json()) as {
    channelAccountId: number;
    destinations: unknown[];
  };
  assert.equal(config.channelAccountId, id);
  assert.equal(config.destinations.length, 2);
  assert.deepEqual(queried, [secondWaba, secondWaba]);
});
