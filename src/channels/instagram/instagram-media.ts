// Fotos e áudios do Instagram: baixa, guarda e transcreve o que o contato mandou (ou a equipe, pelo app).
import { logWarn } from '../../shared/log';
import { mimeToExtension } from '../../shared/media';
import type { Env, InstagramAttachment, InstagramInboundJob, Tenant } from '../../shared/types';
import type { StoredMedia } from '../core/channel-conversations-repo';
import { transcribeAudio } from '../core/inbound-audio';
import type { PreparedMedia } from '../core/inbound-messages-repo';
import { getInstagramAttachments, instagramTransport } from './instagram';

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : 'unknown');

export async function prepareInstagramMedia(
  env: Env,
  tenant: Tenant,
  job: InstagramInboundJob,
  messageId: number,
  body: string | null,
  accessToken?: () => Promise<string | null>,
): Promise<PreparedMedia> {
  // O token da conta abre o servidor de mídia da Meta e, se o link do webhook falhar, busca
  // o link do anexo pela API (plano B).
  let token: Promise<string | null> | undefined;
  const accountToken = () => (token ??= accessToken ? accessToken() : Promise.resolve(null));
  let graphLinks: Promise<InstagramAttachment[]> | undefined;
  const graphAttachment = async (position: number) => {
    graphLinks ??= accountToken().then((value) =>
      value ? getInstagramAttachments(value, job.externalMessageId) : [],
    );
    const attachment = job.attachments[position];
    if (!attachment) return undefined;
    const type = attachment.type;
    const sameType = job.attachments.slice(0, position).filter((item) => item.type === type).length;
    return (await graphLinks).filter((item) => item.type === type)[sameType];
  };
  const download = async (attachment: InstagramAttachment, position: number) => {
    try {
      return await instagramTransport.downloadMedia(attachment, await accountToken());
    } catch (error) {
      const fallback = await graphAttachment(position);
      if (!fallback) throw error;
      try {
        return await instagramTransport.downloadMedia(fallback, await accountToken());
      } catch (second) {
        throw new Error(`${reasonOf(error)} | api: ${reasonOf(second)}`);
      }
    }
  };
  const files: StoredMedia[] = [];
  const transcripts: string[] = [];
  const month = new Date(Math.min(job.timestampMs, Date.now())).toISOString().slice(0, 7);
  for (const [position, attachment] of job.attachments.entries()) {
    try {
      const media = await download(attachment, position);
      if (env.MEDIA_BUCKET) {
        const key = `tenants/${tenant.id}/${month}/ig-in-${messageId}-${position}.${mimeToExtension(media.mimeType)}`;
        await env.MEDIA_BUCKET.put(key, media.bytes, {
          httpMetadata: { contentType: media.mimeType },
        });
        files.push({ key, mime: media.mimeType, type: attachment.type, position });
      }
      if (attachment.type === 'audio') {
        const transcript = await transcribeAudio(
          env,
          tenant,
          `instagram:${job.channelAccountId}:${job.externalMessageId}:${position}`,
          messageId,
          media,
        );
        if (transcript) transcripts.push('[Áudio transcrito]: ' + transcript);
      }
    } catch (error) {
      logWarn('INSTAGRAM_MEDIA_UNAVAILABLE', {
        tenant_id: tenant.id,
        channel: 'instagram',
        error,
        details: { message_id: messageId, position },
      });
    }
  }

  const primaryIndex = files.findIndex((file) => file.type === 'image');
  const [primary] = files.splice(Math.max(primaryIndex, 0), 1);
  return {
    ...primary,
    body: [job.text?.trim(), ...transcripts].filter(Boolean).join('\n\n') || body,
    audioUnavailable: !transcripts.length && job.attachments.some((item) => item.type === 'audio'),
    extras: files,
  };
}
