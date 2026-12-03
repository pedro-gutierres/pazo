// Mensagem que a equipe mandou direto pelo app do Instagram, fora do Pazo. O Instagram avisa
// (echo) tudo o que a conta envia, inclusive o que o próprio Pazo mandou; o echo chega à fila com
// atraso, e o que já está gravado com o mesmo identificador é ignorado.
import type { Env, InstagramInboundJob } from '../../shared/types';
import {
  connectedInstagramForConversation,
  instagramConnectionMatches,
} from './instagram-accounts-repo';

export const instagramEchoDelaySeconds = 60;

export async function recordInstagramEcho(env: Env, job: InstagramInboundJob) {
  const account = await connectedInstagramForConversation(
    env.DB,
    job.tenantId,
    job.channelAccountId,
  );
  if (!instagramConnectionMatches(account, job, job.externalAccountId)) return { recorded: false };
  const sentAt = new Date(job.timestampMs).toISOString().slice(0, 19).replace('T', ' ');
  // Só entra em conversa que já existe; conversa aberta pela equipe no app não vira lead.
  const result =
    await env.DB.prepare(`INSERT OR IGNORE INTO messages(tenant_id,channel,channel_account_id,conversation_id,
      external_contact_id,direction,external_message_id,body,status,wa_origin,media_prepared,created_at)
    SELECT c.tenant_id,'instagram',c.channel_account_id,c.id,c.external_contact_id,'out',?4,?5,'sent','business_app',1,?6
    FROM conversations c WHERE c.tenant_id=?1 AND c.channel='instagram' AND c.channel_account_id=?2 AND c.external_contact_id=?3`)
      .bind(
        job.tenantId,
        job.channelAccountId,
        job.externalContactId,
        job.externalMessageId,
        job.text,
        sentAt,
      )
      .run();
  return { recorded: Boolean(result.meta.changes) };
}
