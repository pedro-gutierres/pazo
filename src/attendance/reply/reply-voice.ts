// Síntese de resposta em áudio com controle de cota de voz do plano e persistência em R2.
import { finishPlanUsage, planUsage, reservePlanUsage } from '../../billing';
import type { Env, Tenant } from '../../shared/types';
import { synthesizeVoice } from '../../shared/voice';

export async function prepareVoice(
  env: Env,
  tenant: Tenant,
  requestId: string,
  text: string,
  selectedVoiceId?: string,
) {
  const { ELEVENLABS_API_KEY, MEDIA_BUCKET } = env;
  if (!ELEVENLABS_API_KEY || !MEDIA_BUCKET) return null;
  const usage = await planUsage(env, tenant);
  if (usage.available.voice === 0) return null;

  const synthesized = await synthesizeVoice(env, text, selectedVoiceId);
  if (!synthesized) return null;

  const quota = await reservePlanUsage(env, tenant, 'voice', requestId, synthesized.seconds);
  if (quota !== 'reserved') return null;

  try {
    const key = `tenants/${tenant.id}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.mp3`;
    await MEDIA_BUCKET.put(key, synthesized.bytes, {
      httpMetadata: { contentType: synthesized.mime },
    });
    return { bytes: synthesized.bytes, key, mime: synthesized.mime };
  } catch (error) {
    await finishPlanUsage(env, tenant.id, 'voice', requestId, true);
    throw error;
  }
}
