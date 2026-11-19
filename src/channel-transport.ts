import type { Env, InboundJob } from './types';
import { downloadWhatsAppMedia, extractJobs, sendAudio, sendText, verifySignature } from './whatsapp';

export interface ChannelInboundEnvelope<Job = unknown> {
  channel: string;
  externalAccountId: string;
  externalContactId: string;
  externalMessageId: string;
  job: Job;
}

export interface ChannelAdapter<Job> {
  channel: string;
  extractJobs(payload: unknown): Job[];
  identify(job: Job): ChannelInboundEnvelope<Job>;
  sendText(env: Env, accountId: string, credential: string, contactId: string, text: string): Promise<string | null>;
  verifySignature?(raw: ArrayBuffer, header: string | null, secrets: string): Promise<boolean>;
  downloadMedia?: typeof downloadWhatsAppMedia;
  sendAudio?: typeof sendAudio;
}

export function whatsappEnvelope(job: InboundJob): ChannelInboundEnvelope<InboundJob> {
  return {
    channel: 'whatsapp', externalAccountId: job.phoneNumberId,
    externalContactId: job.from, externalMessageId: job.waMessageId, job,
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
} satisfies ChannelAdapter<InboundJob>;
