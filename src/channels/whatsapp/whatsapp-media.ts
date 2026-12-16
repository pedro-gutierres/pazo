// Fotos e áudios recebidos pelo WhatsApp: baixa, guarda e transcreve.
import { resolveTenantAccessToken } from '../../account';
import { logWarn } from '../../shared/log';
import { channelMediaLimit, mimeToExtension } from '../../shared/media';
import type { Env, InboundJob, Tenant } from '../../shared/types';
import type { ResolvedChannelConnection } from '../core/connection';
import { transcribeAudio } from '../core/inbound-audio';
import type { PreparedMedia } from '../core/inbound-messages-repo';
import { whatsappTransport } from './whatsapp';
import { whatsappAccountFrom } from './whatsapp-accounts-repo';

export async function prepareWhatsAppMedia(
  env: Env,
  tenant: Tenant,
  connection: ResolvedChannelConnection,
  job: InboundJob,
  messageId: number,
  body: string | null,
): Promise<PreparedMedia> {
  const audio = job.type === 'audio' || job.type === 'voice';
  const image = job.type === 'image';
  const token = await resolveTenantAccessToken(whatsappAccountFrom(connection), env);
  if ((!audio && !image) || !job.mediaId || !token) return { body, audioUnavailable: audio };

  try {
    const media = await whatsappTransport.downloadMedia(
      env,
      token,
      job.mediaId,
      channelMediaLimit(image ? 'image' : 'audio'),
    );
    const key = env.MEDIA_BUCKET
      ? `tenants/${tenant.id}/${new Date().toISOString().slice(0, 7)}/in-${messageId}.${mimeToExtension(media.mimeType)}`
      : undefined;
    if (key)
      await env.MEDIA_BUCKET!.put(key, media.bytes, {
        httpMetadata: { contentType: media.mimeType },
      });
    const transcript = audio
      ? await transcribeAudio(
          env,
          tenant,
          `whatsapp:${connection.channelAccountId}:${job.waMessageId}`,
          messageId,
          media,
        )
      : '';
    return {
      body: transcript ? '[Áudio transcrito]: ' + transcript : body,
      key,
      mime: media.mimeType,
      type: audio ? 'audio' : 'image',
      audioUnavailable: audio && !transcript,
    };
  } catch (error) {
    logWarn('WHATSAPP_MEDIA_UNAVAILABLE', {
      tenant_id: tenant.id,
      channel: 'whatsapp',
      error,
      details: { message_id: messageId },
    });
    return { body, audioUnavailable: audio };
  }
}
