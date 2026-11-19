import type { BotConfig, Env, Tenant } from './types';
import { reservePlanUsage, finishPlanUsage, planUsage } from './plans';
import { audioSeconds } from './audio-duration';
import { channelConfig } from './channel-config';

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

export async function prepareVoice(env: Env, tenant: Tenant, requestId: string, text: string, cfg: BotConfig) {
  const { ELEVENLABS_API_KEY, MEDIA_BUCKET } = env;
  if (!ELEVENLABS_API_KEY || !MEDIA_BUCKET) return null;
  const usage = await planUsage(env, tenant);
  if (usage.available.voice === 0) return null;

  const voiceId = channelConfig(cfg, 'whatsapp').voice_id || env.ELEVENLABS_VOICE_ID;
  if (!voiceId) return null;
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'xi-api-key': ELEVENLABS_API_KEY,
      'content-type': 'application/json',
      accept: 'audio/mpeg',
    },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      text: text.replace(/[*_~`]/g, ''),
      model_id: env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5',
    }),
  });
  if (!response.ok || !response.body) return null;

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_AUDIO_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const seconds = audioSeconds(bytes.buffer, 'audio/mpeg');
  if (seconds === null) return null;
  const quota = await reservePlanUsage(env, tenant, 'voice', requestId, seconds);
  if (quota !== 'reserved') return null;

  try {
    const key = `tenants/${tenant.id}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.mp3`;
    await MEDIA_BUCKET.put(key, bytes, { httpMetadata: { contentType: 'audio/mpeg' } });
    return { bytes, key, mime: 'audio/mpeg' };
  } catch (error) {
    await finishPlanUsage(env, tenant.id, 'voice', requestId, true);
    throw error;
  }
}
