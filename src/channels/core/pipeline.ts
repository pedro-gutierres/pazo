import type { Env, QueueJob } from '../../shared/types';
import { parseRequiredChannel } from './channel-registry';
import { processReply } from './delivery';
import { ingestInbound } from './inbound';
import type { ChannelPipeline } from './reply-context';

export async function processJob(
  job: QueueJob,
  env: Env,
  attempt: number,
  runtime: ChannelPipeline,
): Promise<void> {
  const channel = parseRequiredChannel(job.channel);
  if ('kind' in job) return processReply(env, job, attempt, runtime);
  if (await runtime.adapters[channel].handleEvent?.(env, job, runtime.loadTenant)) return;
  await ingestInbound(env, job, attempt, runtime);
}
