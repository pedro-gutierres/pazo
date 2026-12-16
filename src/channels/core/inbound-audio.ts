import { finishPlanUsage, reservePlanUsage } from '../../billing';
import { audioSeconds } from '../../shared/audio-duration';
import { logWarn } from '../../shared/log';
import { arrayBufferToBase64 } from '../../shared/media';
import type { Env, Tenant } from '../../shared/types';

/** Transcreve o áudio recebido; `key` evita cobrar duas vezes o mesmo áudio. */
export async function transcribeAudio(
  env: Env,
  tenant: Tenant,
  key: string,
  messageId: number,
  media: { bytes: ArrayBuffer; mimeType: string },
) {
  if (!env.AI) return '';
  try {
    const duration = audioSeconds(media.bytes, media.mimeType);
    const quota =
      duration === null
        ? 'limit'
        : await reservePlanUsage(env, tenant, 'transcription', key, duration);
    if (quota !== 'pending' && quota !== 'reserved') return '';
    let transcript = '';
    try {
      const result = (await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
        audio: arrayBufferToBase64(media.bytes),
        language: 'pt',
        vad_filter: true,
      })) as { text?: string };
      transcript = result.text?.trim() || '';
      return transcript;
    } finally {
      await finishPlanUsage(env, tenant.id, 'transcription', key, !transcript);
    }
  } catch (error) {
    logWarn('WHISPER_ERR', { tenant_id: tenant.id, error, details: { message_id: messageId } });
    return '';
  }
}
