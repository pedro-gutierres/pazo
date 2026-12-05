// Mensagem que a equipe mandou direto pelo app do Instagram, fora do Pazo. O Instagram avisa
// (echo) tudo o que a conta envia, inclusive o que o próprio Pazo mandou; o echo chega à fila com
// atraso, e o que já está gravado com o mesmo identificador é ignorado. Foto e áudio são copiados
// como os do contato, e o áudio é transcrito para a IA saber o que foi combinado se voltar a atender.
import { decryptEncryptedTenantTokenForEnv } from '../../account/auth';
import { getTenantById } from '../../account';
import type { Env, InstagramInboundJob } from '../../shared/types';
import { prepareInstagramMedia } from '../core/inbound';
import { claimMedia, completeMedia, releaseMedia } from '../whatsapp/whatsapp-replies-repo';
import {
  connectedInstagramForConversation,
  instagramConnectionMatches,
} from './instagram-accounts-repo';

export const instagramEchoDelaySeconds = 60;

function fallbackBody(job: InstagramInboundJob) {
  if (job.text) return job.text;
  return job.attachments.some((item) => item.type === 'audio')
    ? '[Áudio enviado]'
    : '[Imagem enviada]';
}

export async function recordInstagramEcho(env: Env, job: InstagramInboundJob) {
  const account = await connectedInstagramForConversation(
    env.DB,
    job.tenantId,
    job.channelAccountId,
  );
  if (!instagramConnectionMatches(account, job, job.externalAccountId)) return { recorded: false };
  const sentAt = new Date(job.timestampMs).toISOString().slice(0, 19).replace('T', ' ');
  const hasMedia = job.attachments.length > 0;
  // Só entra em conversa que já existe; conversa aberta pela equipe no app não vira lead.
  const result =
    await env.DB.prepare(`INSERT OR IGNORE INTO messages(tenant_id,channel,channel_account_id,conversation_id,
      external_contact_id,direction,external_message_id,body,status,wa_origin,media_prepared,created_at)
    SELECT c.tenant_id,'instagram',c.channel_account_id,c.id,c.external_contact_id,'out',?4,?5,'sent','business_app',?7,?6
    FROM conversations c WHERE c.tenant_id=?1 AND c.channel='instagram' AND c.channel_account_id=?2 AND c.external_contact_id=?3`)
      .bind(
        job.tenantId,
        job.channelAccountId,
        job.externalContactId,
        job.externalMessageId,
        fallbackBody(job),
        sentAt,
        hasMedia ? 0 : 1,
      )
      .run();
  const recorded = Boolean(result.meta.changes);
  if (!hasMedia) return { recorded };

  // Também retoma a mídia de uma tentativa anterior que caiu no meio.
  const pending =
    await env.DB.prepare(`SELECT id FROM messages WHERE channel_account_id=?1 AND external_message_id=?2
      AND wa_origin='business_app' AND media_prepared=0`)
      .bind(job.channelAccountId, job.externalMessageId)
      .first<{ id: number }>();
  const tenant = pending ? await getTenantById(env.DB, job.tenantId) : null;
  if (!pending || !tenant) return { recorded };
  const lease = await claimMedia(env.DB, pending.id);
  if (!lease) return { recorded };
  try {
    await completeMedia(
      env.DB,
      pending.id,
      lease,
      await prepareInstagramMedia(env, tenant, job, pending.id, fallbackBody(job), () =>
        decryptEncryptedTenantTokenForEnv(account.access_token_enc, env),
      ),
    );
  } catch (error) {
    await releaseMedia(env.DB, pending.id, lease);
    throw error;
  }
  return { recorded };
}
