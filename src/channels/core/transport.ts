import type { SupportedChannel } from '../../shared/types';
import type { Env, InboundJob, InstagramMessage } from '../../shared/types';
import {
  downloadWhatsAppMedia,
  extractJobs,
  sendAudio,
  sendText,
  verifySignature,
} from '../whatsapp/whatsapp';

import {
  downloadInstagramMedia,
  extractInstagramJobs,
  sendInstagramMedia,
  sendInstagramText,
} from '../instagram/instagram';

export interface ChannelInboundEnvelope<Job = unknown> {
  channel: SupportedChannel;
  externalAccountId: string;
  externalContactId: string;
  externalMessageId: string;
  job: Job;
}

export interface ChannelAdapter<Job> {
  channel: SupportedChannel;
  extractJobs(payload: unknown): Job[];
  identify(job: Job): ChannelInboundEnvelope<Job>;
  sendText(
    env: Env,
    accountId: string,
    credential: string,
    contactId: string,
    text: string,
  ): Promise<string | null>;
  verifySignature?(raw: ArrayBuffer, header: string | null, secrets: string): Promise<boolean>;
}

export function whatsappEnvelope(job: InboundJob): ChannelInboundEnvelope<InboundJob> {
  return {
    channel: 'whatsapp',
    externalAccountId: job.phoneNumberId,
    externalContactId: job.from,
    externalMessageId: job.waMessageId,
    job,
  };
}

export const whatsappTransport = {
  channel: 'whatsapp' as const,
  identify: whatsappEnvelope,
  extractJobs,
  verifySignature,
  downloadMedia: downloadWhatsAppMedia,
  sendText,
  sendAudio,
} satisfies ChannelAdapter<InboundJob> & {
  downloadMedia: typeof downloadWhatsAppMedia;
  sendAudio: typeof sendAudio;
};

export const instagramTransport = {
  channel: 'instagram' as const,
  identify: (job: InstagramMessage) => ({
    channel: job.channel,
    externalAccountId: job.externalAccountId,
    externalContactId: job.externalContactId,
    externalMessageId: job.externalMessageId,
    job,
  }),
  extractJobs: extractInstagramJobs,
  verifySignature,
  sendText: sendInstagramText,
  downloadMedia: downloadInstagramMedia,
  sendMedia: sendInstagramMedia,
} satisfies ChannelAdapter<InstagramMessage> & {
  downloadMedia: typeof downloadInstagramMedia;
  sendMedia: typeof sendInstagramMedia;
};
