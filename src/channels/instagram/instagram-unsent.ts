// Mensagem que o contato apagou no Instagram ("cancelar envio"). A Meta pede que o conteúdo suma
// de onde a mensagem foi guardada: texto e mídia saem do Pazo e fica só o aviso na conversa.
// O aviso chega à fila com atraso, para a mensagem original já ter sido gravada.
import type { Env, InstagramInboundJob } from '../../shared/types';
import { eraseInstagramUnsentMessage } from './instagram-unsent-repo';

export const instagramUnsentDelaySeconds = 60;

export async function eraseInstagramUnsent(env: Env, job: InstagramInboundJob) {
  const { erased, mediaKeys } = await eraseInstagramUnsentMessage(env.DB, {
    tenantId: job.tenantId,
    channelAccountId: job.channelAccountId,
    externalMessageId: job.externalMessageId,
  });
  if (mediaKeys.length && env.MEDIA_BUCKET) await env.MEDIA_BUCKET.delete(mediaKeys);
  return { erased };
}
