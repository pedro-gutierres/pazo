import test from 'node:test';
import assert from 'node:assert/strict';
import { wavFixture } from '../helpers/audio-fixtures';
import { resolveAttendance } from '../../src/rules/contract';
import { getTenantById } from '../../src/app/workspace/tenant-repo';
import {
  PLANS,
  effectivePlan,
  reservePlanUsage,
  finishPlanUsage,
  planUsage,
} from '../../src/billing/plans';
import { audioSeconds } from '../../src/shared/audio-duration';
import { prepareVoice } from '../../src/attendance';
import { account, api, ready, setup } from '../helpers/account-fixtures';
import { captureReplyJobs, queueJob, setLinkedRuleBehavior } from '../helpers/reply-fixtures';

async function proVoiceFixture() {
  const { db, env } = setup();
  const user = await account(env);
  await db
    .prepare(
      "UPDATE users SET plan_tier='pro',commercial_status='active',subscription_ends_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1)",
    )
    .bind(user.id, new Date(Date.now() + 86400000).toISOString())
    .run();
  const tenant = (await getTenantById(env.DB, user.id))!;
  env.ELEVENLABS_API_KEY = 'test-key';
  env.ELEVENLABS_VOICE_ID = 'default-voice';
  const bucket = {
    async put(_key: string, _body: Uint8Array, _options: R2PutOptions): Promise<void> {},
  };
  env.MEDIA_BUCKET = bucket as unknown as R2Bucket;

  // 100 MPEG-1 Layer III frames at 44.1 kHz and 128 kbps cover about 2.61 s.
  const frameSize = 417;
  const mp3 = new Uint8Array(100 * frameSize);
  for (let offset = 0; offset < mp3.length; offset += frameSize) {
    mp3.set([0xff, 0xfb, 0x90, 0x00], offset);
  }
  function voiceUsage(requestId: string) {
    return db
      .prepare(
        "SELECT amount,status FROM plan_usage WHERE tenant_id=?1 AND metric='voice' AND request_id=?2",
      )
      .bind(tenant.id, requestId)
      .first<{ amount: number; status: string }>();
  }
  return { env, user, tenant, bucket, mp3, voiceUsage };
}

test('Áudio é medido pela duração real e voz Free nunca chama o ElevenLabs', async (t) => {
  assert.equal(audioSeconds(wavFixture(), 'audio/wav'), 4);
  assert.equal(audioSeconds(new ArrayBuffer(2), 'audio/ogg'), null);
  const { env } = setup();
  const user = await account(env);
  const tenant = (await getTenantById(env.DB, user.id))!;
  env.ELEVENLABS_API_KEY = 'test-key';
  env.ELEVENLABS_VOICE_ID = 'default-voice';
  env.MEDIA_BUCKET = {} as R2Bucket;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected TTS request');
  });
  assert.equal(effectivePlan(tenant), 'free');
  assert.equal(await prepareVoice(env, tenant, 'voice-free', 'Olá'), null);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('ElevenLabs usa a voz definida na regra e reserva a duração do MP3 antes do R2', async (t) => {
  const { env, user, tenant, bucket, mp3, voiceUsage } = await proVoiceFixture();
  const voiceId = 'canal/voz + pt';
  const funnel = await setLinkedRuleBehavior(env, user.cookie, 'whatsapp', {
    voice_id: voiceId,
    voice_replies: true,
  });
  assert.equal(funnel.behavior.voice_id, voiceId);

  const fetchMock = t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, _init: RequestInit) => new Response(mp3),
  );
  const requests = ['voice-channel', 'voice-default'];
  let writes = 0;
  const putMock = t.mock.method(bucket, 'put', async () => {
    assert.deepEqual(
      { ...(await voiceUsage(requests[writes])) },
      { amount: 3, status: 'reserved' },
    );
    writes++;
  });
  const channelVoice = await prepareVoice(
    env,
    tenant,
    requests[0],
    '**Olá** _mundo_ ~hoje~ `agora`',
    resolveAttendance(funnel, true).voice_id,
  );
  env.ELEVENLABS_MODEL_ID = 'custom-model';
  const defaultVoice = await prepareVoice(env, tenant, requests[1], 'Olá');

  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal(putMock.mock.callCount(), 2);
  for (const [index, voice] of [channelVoice, defaultVoice].entries()) {
    assert.ok(voice);
    assert.equal(voice.mime, 'audio/mpeg');
    assert.ok(voice.key.startsWith(`tenants/${tenant.id}/`));
    assert.ok(voice.key.endsWith('.mp3'));
    assert.deepEqual(voice.bytes, mp3);
    assert.deepEqual(putMock.mock.calls[index].arguments, [
      voice.key,
      mp3,
      { httpMetadata: { contentType: 'audio/mpeg' } },
    ]);

    const [url, init] = fetchMock.mock.calls[index].arguments;
    const voicePath = index === 0 ? 'canal%2Fvoz%20%2B%20pt' : 'default-voice';
    assert.equal(
      url,
      `https://api.elevenlabs.io/v1/text-to-speech/${voicePath}?output_format=mp3_44100_128`,
    );
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, {
      'xi-api-key': 'test-key',
      'content-type': 'application/json',
      accept: 'audio/mpeg',
    });
    assert.deepEqual(
      JSON.parse(String(init.body)),
      index === 0
        ? { text: 'Olá mundo hoje agora', model_id: 'eleven_flash_v2_5' }
        : { text: 'Olá', model_id: 'custom-model' },
    );
  }
});

test('TTS sem configuração ou com resposta inválida não reserva cota nem grava áudio', async (t) => {
  const { env, tenant, bucket, voiceUsage } = await proVoiceFixture();
  const putMock = t.mock.method(bucket, 'put');
  let response = new Response('Unauthorized', { status: 401 });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => response);
  const missingConfigs = [
    { ELEVENLABS_API_KEY: undefined },
    { MEDIA_BUCKET: undefined },
    { ELEVENLABS_VOICE_ID: undefined },
  ];
  for (const missing of missingConfigs) {
    assert.equal(await prepareVoice({ ...env, ...missing }, tenant, 'missing-config', 'Olá'), null);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(await voiceUsage('missing-config'), null);

  let cancelled = false;
  let chunksRead = 0;
  const chunk = new Uint8Array(1024 * 1024);
  const oversized = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunksRead++ < 10 ? chunk : new Uint8Array(1));
    },
    cancel() {
      cancelled = true;
    },
  });
  const invalidResponses = [
    ['http-failure', response],
    ['no-body', new Response(null, { status: 204 })],
    ['invalid-audio', new Response('invalid MP3')],
    ['oversized-audio', new Response(oversized)],
  ] as const;
  for (const [requestId, invalidResponse] of invalidResponses) {
    response = invalidResponse;
    assert.equal(await prepareVoice(env, tenant, requestId, 'Olá'), null);
    assert.equal(await voiceUsage(requestId), null);
  }
  assert.equal(cancelled, true);
  assert.equal(putMock.mock.callCount(), 0);
});

test('TTS exige cota para todo o áudio e libera a reserva se o R2 falhar', async (t) => {
  const { env, tenant, bucket, mp3, voiceUsage } = await proVoiceFixture();
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(mp3));
  const storageError = new Error('R2 indisponível');
  const putMock = t.mock.method(bucket, 'put', async () => {
    throw storageError;
  });
  assert.equal(
    await reservePlanUsage(env, tenant, 'voice', 'existing-usage', PLANS.pro.voice - 2),
    'reserved',
  );
  assert.equal(await prepareVoice(env, tenant, 'quota-too-small', 'Olá'), null);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(await voiceUsage('quota-too-small'), null);
  assert.equal(putMock.mock.callCount(), 0);

  await finishPlanUsage(env, tenant.id, 'voice', 'existing-usage', true);
  await assert.rejects(prepareVoice(env, tenant, 'storage-failure', 'Olá'), storageError);
  assert.deepEqual({ ...(await voiceUsage('storage-failure')) }, { amount: 3, status: 'released' });
  assert.equal((await planUsage(env, tenant)).available.voice, PLANS.pro.voice);
  assert.equal(putMock.mock.callCount(), 1);
});

test('Áudio recebido com IA pausada fica transcrito e disponível para o atendente', async () => {
  const { db, env } = setup();
  const user = await account(env);
  await ready(db, user.id, false);
  const jobs = captureReplyJobs(env);
  const stored = new Map<string, ArrayBuffer>();
  env.MEDIA_BUCKET = {
    put: async (key: string, bytes: ArrayBuffer) => {
      stored.set(key, bytes);
    },
  } as unknown as R2Bucket;
  env.AI = { run: async () => ({ text: 'Preciso de uma proposta.' }) } as unknown as Ai;
  const original = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/audio-pausado'))
      return Response.json({ url: 'https://lookaside.fbsbx.com/test.wav', mime_type: 'audio/wav' });
    assert.equal(url, 'https://lookaside.fbsbx.com/test.wav');
    return new Response(wavFixture());
  };
  try {
    const job = {
      phoneNumberId: 'phone-' + user.id,
      from: '5511999999999',
      channel: 'whatsapp' as const,
      waMessageId: 'audio-pausado',
      type: 'audio',
      mediaId: 'audio-pausado',
      text: null,
    };
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal((await queueJob(env, job)).acked, true);
    assert.equal(jobs.length, 0);
    assert.equal(stored.size, 1);
    const row = await db
      .prepare('SELECT conversation_id,body,media_key,media_type,status FROM messages')
      .first<any>();
    assert.equal(row.body, '[Áudio transcrito]: Preciso de uma proposta.');
    assert.equal(row.media_type, 'audio');
    assert.equal(row.status, 'answered');
    assert.ok(stored.has(row.media_key));
    const usage = await db
      .prepare('SELECT amount,status FROM plan_usage WHERE metric=?1')
      .bind('transcription')
      .first();
    assert.deepEqual({ ...usage }, { amount: 4, status: 'completed' });
    const sync = await api(
      env,
      '/api/channels/whatsapp/conversations/sync?active_conversation_id=' + row.conversation_id,
      user.cookie,
    );
    assert.equal(((await sync.json()) as any).active_media_ready, 1);
  } finally {
    globalThis.fetch = original;
  }
});
