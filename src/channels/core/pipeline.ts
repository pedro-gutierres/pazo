import type { Env, QueueJob } from '../../shared/types';
import { processReply } from './delivery';
import { ingestInbound } from './inbound';
import { recordInstagramEcho } from '../instagram/instagram-echo';

export { DeferredWhatsAppReply } from './reply-context';

export async function processJob(job: QueueJob, env: Env, attempt = 1): Promise<void> {
  if ('kind' in job) return processReply(env, job, attempt);
  if (job.channel === 'instagram' && job.echo) {
    await recordInstagramEcho(env, job);
    return;
  }
  await ingestInbound(env, job, attempt);
}
