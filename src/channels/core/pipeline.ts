import { parseRequiredChannel } from './channel-registry';
import type { Env, QueueJob } from '../../shared/types';
import { recordInstagramEcho } from '../instagram/instagram-echo';
import { eraseInstagramUnsent } from '../instagram/instagram-unsent';
import { processReply } from './delivery';
import { ingestInbound } from './inbound';
import type { ChannelPipelineRuntime } from './reply-context';

export { DeferredWhatsAppReply, type ChannelPipelineRuntime } from './reply-context';

export async function processJob(
  job: QueueJob,
  env: Env,
  attempt: number,
  runtime: ChannelPipelineRuntime,
): Promise<void> {
  parseRequiredChannel(job.channel);
  if ('kind' in job) return processReply(env, job, attempt, runtime);
  if (job.channel === 'instagram' && job.unsent) {
    await eraseInstagramUnsent(env, job);
    return;
  }
  if (job.channel === 'instagram' && job.echo) {
    await recordInstagramEcho(env, job, runtime.loadTenant);
    return;
  }
  await ingestInbound(env, job, attempt, runtime);
}
