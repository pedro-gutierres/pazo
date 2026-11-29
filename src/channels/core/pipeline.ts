import type { Env, QueueJob } from '../../shared/types';
import { processReply } from './delivery';
import { ingestInbound } from './inbound';

export { DeferredWhatsAppReply } from './reply-context';

export async function processJob(job: QueueJob, env: Env, attempt = 1): Promise<void> {
  if ('kind' in job) return processReply(env, job, attempt);
  return ingestInbound(env, job, attempt);
}
