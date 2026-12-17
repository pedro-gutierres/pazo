import { sanitizeSimulationPrompt } from '../../src/attendance/simulation/simulation-ai';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../src/index';
import { assertNotFoundWithoutChanges } from '../helpers/tenant-access';
import type { Env } from '../../src/shared/types';
import { handoffRule, seedRule } from '../helpers/rule-fixtures';
import { account, api, ready, setup } from '../helpers/account-fixtures';
import { mockNetwork, setChannelConfig, setLinkedRuleBehavior } from '../helpers/reply-fixtures';

test('Simulador usa o canal salvo, lê anexos e reaproveita o resultado em retentativas', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  const path = '/api/attendance/simulation';
  let transcriptions = 0;
  env.AI = {
    run: async (_model, input) => {
      transcriptions++;
      assert.ok(input.audio);
      return { text: 'Transcrição exclusiva' };
    },
  } as Env['AI'];
  let instagramFunnel = '';
  const send = (channel: string, file: File, requestId = crypto.randomUUID(), message = '') => {
    const data = new FormData();
    data.set(
      'data',
      JSON.stringify({
        channel,
        ruleId: channel === 'instagram' ? instagramFunnel : user.rule,
        requestId,
        message,
      }),
    );
    data.set('file', file);
    return worker.fetch(
      new Request('https://pazo.test' + path, {
        method: 'POST',
        headers: { 'X-Requested-With': 'Pazo', cookie: user.cookie },
        body: data,
      }),
      env,
    );
  };
  const network = mockNetwork();
  try {
    await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {
      custom_instructions: 'MARCADOR_WA',
    });
    instagramFunnel = await seedRule(
      env.DB,
      user.id,
      {
        ...handoffRule,
        behavior: { custom_instructions: 'MARCADOR_IG' },
      },
      'instagram',
    );
    assert.equal(
      (await setChannelConfig(env, user.cookie, 'instagram', { rule_id: instagramFunnel })).status,
      200,
    );
    const txt = await send(
      'instagram',
      new File(['Conteúdo do TXT'], 'arquivo.txt', { type: 'text/plain' }),
    );
    assert.equal(txt.status, 200);
    const txtPrompt = JSON.stringify(network.calls.at(-1)?.body);
    assert.match(txtPrompt, /Conteúdo do TXT/);
    assert.match(txtPrompt, /MARCADOR_IG/);
    assert.doesNotMatch(txtPrompt, /MARCADOR_WA/);

    const pdf = await send(
      'whatsapp',
      new File(['%PDF-1.4\n%%EOF'], 'exemplo.pdf', { type: 'application/pdf' }),
    );
    assert.equal(pdf.status, 200);
    assert.equal(network.calls.at(-1)?.body.messages.at(-1).content[0].type, 'document');
    assert.match(JSON.stringify(network.calls.at(-1)?.body), /MARCADOR_WA/);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aBGcAAAAASUVORK5CYII=',
      'base64',
    );
    const photo = await send(
      'instagram',
      new File([pngBytes], 'exemplo.png', { type: 'image/png' }),
    );
    assert.equal(photo.status, 200);
    assert.equal(network.calls.at(-1)?.body.messages.at(-1).content[0].type, 'image');

    const bytes = Buffer.alloc(44 + 3200);
    bytes.write('RIFF');
    bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVEfmt ', 8);
    bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20);
    bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(16000, 24);
    bytes.writeUInt32LE(32000, 28);
    bytes.writeUInt16LE(2, 32);
    bytes.writeUInt16LE(16, 34);
    bytes.write('data', 36);
    bytes.writeUInt32LE(3200, 40);
    const wav = new File([bytes], 'exemplo.wav', { type: 'audio/wav' });
    const requestId = crypto.randomUUID();
    const audio = await send('instagram', wav, requestId, 'Olá');
    assert.equal(audio.status, 200);
    const result = (await audio.json()) as {
      transcript: string;
      userContext: string;
    };
    assert.equal(result.transcript, 'Transcrição exclusiva');
    assert.match(result.userContext, /Olá.*Transcrição exclusiva/s);
    assert.deepEqual(await (await send('instagram', wav, requestId, 'Olá')).json(), result);
    assert.equal(transcriptions, 1);
    assert.equal((await send('whatsapp', wav, requestId, 'Olá')).status, 409);
    const invalidPdf = await send(
      'instagram',
      new File(['inválido'], 'ruim.pdf', { type: 'application/pdf' }),
    );
    assert.equal(invalidPdf.status, 400);
    assert.equal(invalidPdf.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await invalidPdf.json(), { error: 'Envie um PDF válido.' });
    assert.equal(
      (
        await send(
          'instagram',
          new File([Buffer.alloc(33 * 1024)], 'grande.txt', { type: 'text/plain' }),
        )
      ).status,
      413,
    );
    env.AI = undefined;
    const unavailableRequestId = crypto.randomUUID();
    const unavailable = await send('instagram', wav, unavailableRequestId, 'Olá');
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await unavailable.json(), {
      error: 'A transcrição está indisponível. Tente novamente em instantes.',
    });
    const failed = await db
      .prepare(
        'SELECT status FROM attendance_simulation_requests WHERE tenant_id=?1 AND request_id=?2',
      )
      .bind(user.id, unavailableRequestId)
      .first('status');
    assert.equal(failed, 'failed');
    assert.equal((await api(env, '/api/support/simulation', user.cookie, {})).status, 404);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM messages').first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM appointments').first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM support_messages').first('n'), 0);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM plan_usage').first('n'), 0);
    assert.equal(network.calls.length, 4);
  } finally {
    network.restore();
  }
});

test('Ambos os modos são incapazes de marcar, confirmar, ler agenda ou enviar WhatsApp', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id);
  await db
    .prepare(
      "INSERT INTO appointments(tenant_id,contact_phone,contact_name,scheduled_at,status,professional_id,ends_at) SELECT ?1,'paciente','Dado sigiloso','2030-01-01 10:00','scheduled',id,'2030-01-01 10:30' FROM business_people WHERE tenant_id=?1",
    )
    .bind(user.id)
    .run();
  const network = mockNetwork(
    'Simulação <<<AGENDAR: {"contact_name":"Falso","scheduled_at":"2030-01-01 11:00"}>>> <<<CONFIRMAR: {"appointment_id":1}>>>',
  );
  try {
    for (const path of ['/api/support/chat', '/api/attendance/simulation']) {
      const res = await api(env, path, user.cookie, {
        message: 'Agende',
        ...(path.includes('simulation') ? { channel: 'whatsapp', ruleId: user.rule } : {}),
        requestId: crypto.randomUUID(),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as any;
      assert.ok(!(data.reply ?? data.messages.at(-1).content).includes('<<<'));
    }
    assert.equal((await db.prepare('SELECT count(*) AS n FROM appointments').first<any>()).n, 1);
    assert.equal(
      (await db.prepare('SELECT status FROM appointments').first<any>()).status,
      'scheduled',
    );
    assert.equal((await db.prepare('SELECT count(*) AS n FROM messages').first<any>()).n, 0);
    assert.equal(network.calls.length, 2);
    assert.ok(!JSON.stringify(network.calls).includes('Dado sigiloso'));
  } finally {
    network.restore();
  }
});

test('Simulação escolhe funil do negócio sem vínculo nem prontidão', async () => {
  const { db, env } = setup();
  const user = await account(env, { vertical: 'consultive' });
  const other = await account(env, { vertical: 'consultive' });
  const id = await seedRule(
    env.DB,
    user.id,
    {
      ...handoffRule,
      behavior: { custom_instructions: 'FUNIL_ESCOLHIDO' },
    },
    'sem-vinculo',
  );
  await db
    .prepare('UPDATE tenants SET business_profile=?2 WHERE id=?1')
    .bind(user.id, JSON.stringify({ business_name: 'Teste' }))
    .run();
  await db
    .prepare('UPDATE agenda_config SET agenda_ready_at=NULL WHERE tenant_id=?1')
    .bind(user.id)
    .run();
  const network = mockNetwork();
  try {
    const payload = {
      message: 'Olá',
      ruleId: id,
      channel: 'instagram',
      requestId: crypto.randomUUID(),
    };
    assert.equal((await api(env, '/api/attendance/simulation', user.cookie, payload)).status, 200);
    assert.match(JSON.stringify(network.calls[0].body), /FUNIL_ESCOLHIDO/);
    await assertNotFoundWithoutChanges(
      db,
      () =>
        api(env, '/api/attendance/simulation', other.cookie, {
          ...payload,
          requestId: crypto.randomUUID(),
        }),
      'POST /api/attendance/simulation',
    );
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          ...payload,
          ruleId: 'naoexiste',
          requestId: crypto.randomUUID(),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await api(env, '/api/attendance/simulation', user.cookie, {
          ...payload,
          ruleId: null,
          requestId: crypto.randomUUID(),
        })
      ).status,
      400,
    );
  } finally {
    network.restore();
  }
});

test('O simulador mantém a oferta ligada ao item e ainda esconde número de documento', () => {
  const itemId = '0b8ed53b-03ca-4be8-be66-123456789012';
  assert.deepEqual(sanitizeSimulationPrompt({ item_id: itemId, notes: 'Doc 123456789012' }), {
    item_id: itemId,
    notes: 'Doc [número sensível omitido]',
  });
});
