// Mensagem que a equipe mandou direto pelo app do Instagram, fora do Pazo. O Instagram avisa
// (echo) tudo o que a conta envia, inclusive o que o próprio Pazo mandou; o echo chega à fila com
// atraso, e o que já está gravado com o mesmo identificador é ignorado. Foto e áudio são copiados
// como os do contato, e o áudio é transcrito para a IA saber o que foi combinado se voltar a atender.
import { decryptEncryptedTenantTokenForEnv } from '../../account';
import type { Env, InstagramInboundJob, Tenant } from '../../shared/types';
import { claimMedia, completeMedia, releaseMedia } from '../core/inbound-messages-repo';
import {
  connectedInstagramForConversation,
  instagramConnectionMatches,
} from './instagram-accounts-repo';
import { findPendingInstagramEchoMedia, insertInstagramEchoMessage } from './instagram-echo-repo';
import { prepareInstagramMedia } from './instagram-media';

export const instagramEchoDelaySeconds = 60;

function fallbackBody(job: InstagramInboundJob) {
  if (job.text) return job.text;
  return job.attachments.some((item) => item.type === 'audio')
    ? '[Áudio enviado]'
    : '[Imagem enviada]';
}

export async function recordInstagramEcho(
  env: Env,
  job: InstagramInboundJob,
  loadTenant: (db: D1Database, tenantId: string) => Promise<Tenant | null>,
) {
  const account = await connectedInstagramForConversation(
    env.DB,
    job.tenantId,
    job.channelAccountId,
  );
  if (!instagramConnectionMatches(account, job, job.externalAccountId)) return { recorded: false };
  const sentAt = new Date(job.timestampMs).toISOString().slice(0, 19).replace('T', ' ');
  const hasMedia = job.attachments.length > 0;
  // Só entra em conversa que já existe; conversa aberta pela equipe no app não vira lead.
  const recorded = await insertInstagramEchoMessage(env.DB, {
    tenantId: job.tenantId,
    channelAccountId: job.channelAccountId,
    externalContactId: job.externalContactId,
    externalMessageId: job.externalMessageId,
    replyToExternalId: job.replyToExternalId,
    body: fallbackBody(job),
    sentAt,
    hasMedia,
  });
  if (!hasMedia) return { recorded };

  // Também retoma a mídia de uma tentativa anterior que caiu no meio.
  const pending = await findPendingInstagramEchoMedia(
    env.DB,
    job.channelAccountId,
    job.externalMessageId,
  );
  const tenant = pending ? await loadTenant(env.DB, job.tenantId) : null;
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
