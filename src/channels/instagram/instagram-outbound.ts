import { channelMediaLimit } from '../../shared/media';
import { decryptEncryptedTenantTokenForEnv } from '../../account';
import { AppError } from '../../shared/errors';
import { instagramTransport } from '../core/transport';
import {
  InstagramSendError,
  instagramMediaType,
  instagramMediaUrl,
  instagramWindowMs,
  splitInstagramText,
} from './instagram';
import {
  connectedInstagramForConversation,
  invalidateInstagramCredential,
} from './instagram-accounts-repo';
import {
  saveHumanChannelOutbound,
  setChannelAiPaused,
  type ChannelConversation,
} from '../core/channel-conversations-repo';
import { lastInstagramInboundMs } from './instagram-conversations-repo';
import type { Env } from '../../shared/types';

export class InstagramManualError extends AppError {
  constructor(message: string, status = 409) {
    super(status, undefined, message);
  }
}

function outboundMediaType(mime: string) {
  const type = instagramMediaType(mime);
  return [
    'image/jpeg',
    'image/png',
    'audio/aac',
    'audio/mp4',
    'audio/wav',
    'audio/x-wav',
    'audio/x-m4a',
  ].includes(mime)
    ? type
    : null;
}

async function validateFile(file: File) {
  const type = outboundMediaType(file.type);
  if (!type || !file.size || file.size > channelMediaLimit(type)) {
    throw new InstagramManualError(
      'Envie uma foto JPEG/PNG de até 5 MB ou um áudio AAC/M4A/WAV de até 10 MB.',
      400,
    );
  }
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const starts = (...prefix: number[]) => prefix.every((value, index) => bytes[index] === value);
  const format = new TextDecoder().decode(bytes);
  const matches =
    file.type === 'image/jpeg'
      ? starts(255, 216, 255)
      : file.type === 'image/png'
        ? starts(137, 80, 78, 71, 13, 10, 26, 10)
        : file.type.includes('wav')
          ? format.startsWith('RIFF') && format.slice(8, 12) === 'WAVE'
          : file.type === 'audio/aac'
            ? bytes[0] === 255 && ((bytes[1] ?? 0) & 0xf6) === 0xf0
            : format.slice(4, 8) === 'ftyp';
  if (!matches) throw new InstagramManualError('Formato do arquivo inválido.', 400);
  return type;
}

export async function sendInstagramFromChat(
  env: Env,
  conversation: ChannelConversation,
  input: string | File,
) {
  const { tenant_id: tenantId, channel_account_id: accountId, id } = conversation;
  const first = await connectedInstagramForConversation(env.DB, tenantId, accountId);
  if (!first)
    throw new InstagramManualError('A conta do Instagram desta conversa está desconectada.');
  const checkWindow = async () => {
    if (Date.now() - (await lastInstagramInboundMs(env.DB, id, tenantId)) >= instagramWindowMs) {
      throw new InstagramManualError(
        'A janela de 24 horas terminou. Aguarde uma nova DM para responder.',
      );
    }
  };
  await checkWindow();
  let media: { key: string; mime: string; type: 'image' | 'audio' } | undefined;
  let url: string | undefined;
  if (typeof input !== 'string') {
    const type = await validateFile(input);
    if (!env.MEDIA_BUCKET || !env.META_IG_REDIRECT_URI)
      throw new InstagramManualError('Armazenamento de mídia indisponível.', 503);
    const key = `tenants/${tenantId}/${new Date().toISOString().slice(0, 7)}/ig-out-${crypto.randomUUID()}`;
    url = await instagramMediaUrl(env, new URL(env.META_IG_REDIRECT_URI).origin, key);
    await env.MEDIA_BUCKET.put(key, await input.arrayBuffer(), {
      httpMetadata: { contentType: input.type },
    });
    media = { key, mime: input.type, type };
  }

  let confirmed = 0;
  let accepted = false;
  const parts = typeof input === 'string' ? splitInstagramText(input) : [null];
  try {
    await setChannelAiPaused(env.DB, tenantId, 'instagram', id, true);
    for (const part of parts) {
      const current = await connectedInstagramForConversation(env.DB, tenantId, accountId);
      if (!current || current.connection_version !== first.connection_version) {
        throw new InstagramManualError('A conexão mudou durante o envio.');
      }
      await checkWindow();
      const token = await decryptEncryptedTenantTokenForEnv(current.access_token_enc, env);
      if (!token) {
        await invalidateInstagramCredential(env.DB, current);
        throw new InstagramManualError('Reconecte a conta do Instagram para enviar mensagens.');
      }
      let sent: Awaited<ReturnType<typeof instagramTransport.sendMedia>>;
      try {
        sent =
          media && url
            ? await instagramTransport.sendMedia(
                current.external_account_id,
                token,
                conversation.external_contact_id,
                media.type,
                url,
              )
            : await instagramTransport.sendText(
                env,
                current.external_account_id,
                token,
                conversation.external_contact_id,
                part!,
              );
        if (!sent) throw new InstagramSendError(false, false);
        accepted = true;
      } catch (error) {
        if (error instanceof InstagramSendError && error.accountError) {
          await invalidateInstagramCredential(env.DB, current);
          throw new InstagramManualError('Reconecte a conta do Instagram para enviar mensagens.');
        }
        if (!(error instanceof InstagramSendError && error.definitelyUnsent)) {
          accepted = true;
          throw new InstagramManualError(
            'A Meta não confirmou a entrega. Verifique a conversa no Instagram antes de reenviar.',
          );
        }
        throw new InstagramManualError('A Meta rejeitou o envio pelo Instagram.');
      }
      await saveHumanChannelOutbound(env.DB, conversation, part, sent, media);
      confirmed++;
    }
    return { success: true, ai_paused: true, sent_parts: confirmed };
  } catch (error) {
    const message =
      error instanceof InstagramManualError ? error.message : 'Não foi possível registrar o envio.';
    return {
      success: false,
      ai_paused: true,
      sent_parts: confirmed,
      uncertain: accepted && confirmed === 0,
      warning: confirmed ? `${confirmed} de ${parts.length} partes enviadas. ${message}` : message,
    };
  } finally {
    if (media && !accepted) await env.MEDIA_BUCKET?.delete(media.key).catch(() => {});
  }
}
