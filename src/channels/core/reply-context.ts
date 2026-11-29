import { commercialAccess, tenantConfig } from '../../account/access';
import { effectivePlan, graceUntil } from '../../billing/plans';
import type { ChatTurn } from '../../shared/claude';
import { getTenantById } from '../../db';
import { ruleReference, loadChannelRule } from '../../rules/repository';
import type { ResolvedRule } from '../../rules/contract';
import type { ChannelReplyJob, Env, Tenant } from '../../shared/types';
import { instagramWindowMs } from '../instagram/instagram';
import {
  connectedInstagramForConversation,
  instagramConnectionMatches,
} from '../instagram/instagram-accounts-repo';
import {
  channelAccountExternalId,
  conversationForTenant,
  lastInstagramInboundMs,
} from './channel-conversations-repo';
import type { InboundRow, MeetingOffer, ReplyRun } from '../whatsapp/whatsapp-replies-repo';

export type Delivery = {
  signature: string;
  text: string;
  parts?: string[];
  voiceKey?: string;
  handoff?: string;
  supportHandoff?: true;
  catalogReply?: true;
  meetingOffer?: MeetingOffer;
  tags?: string[];
};

export class DeferredWhatsAppReply extends Error {
  constructor(readonly delaySeconds: number) {
    super('Processamento da mensagem adiado.');
  }
}

export function replySignature(
  tenant: Tenant,
  channel: ChannelReplyJob['channel'],
  rule: ResolvedRule | null,
) {
  const { channels, ...business } = tenantConfig(tenant);
  const config = {
    ...business,
    channels: { [channel ?? 'whatsapp']: channels?.[channel ?? 'whatsapp'] },
  };
  return JSON.stringify([
    config,
    ruleReference(rule),
    tenant.modules_json,
    tenant.schedule_mode,
    effectivePlan(tenant),
    tenant.plan_offer_id,
    graceUntil(tenant),
  ]);
}

export async function getReplyContext(env: Env, job: ChannelReplyJob) {
  const channel = job.channel ?? 'whatsapp';
  const [conversation, tenant] = await Promise.all([
    conversationForTenant(env.DB, job.tenantId, channel, job.conversationId),
    getTenantById(env.DB, job.tenantId),
  ]);
  const contactId = job.channel === 'instagram' ? job.externalContactId : job.from;
  if (!conversation || !tenant || conversation.external_contact_id !== contactId) return null;
  const rule = await loadChannelRule(env.DB, tenant.id, tenantConfig(tenant), channel);
  if (job.channel === 'instagram') {
    const account = await connectedInstagramForConversation(
      env.DB,
      job.tenantId,
      conversation.channel_account_id,
    );
    if (!instagramConnectionMatches(account, job, job.externalAccountId)) return null;
    return { conversation, tenant, account, rule };
  }
  const accountId = await channelAccountExternalId(
    env.DB,
    job.tenantId,
    conversation.channel_account_id,
  );
  if (accountId !== job.phoneNumberId) return null;
  return { conversation, tenant, account: null, rule };
}

export async function currentReply(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  expected: string,
) {
  const context = await getReplyContext(env, job);
  if (
    !context ||
    (job.channel !== 'instagram' && context.tenant.phone_number_id !== job.phoneNumberId) ||
    context.conversation.last_inbound_msg_id !== job.triggerMessageId ||
    context.conversation.reply_epoch !== run.reply_epoch ||
    context.conversation.reply_scheduled_for == null ||
    context.conversation.ai_paused ||
    !commercialAccess(
      context.tenant,
      Date.now(),
      job.channel ?? 'whatsapp',
      context.account,
      context.rule,
    ).can_operate
  )
    return null;
  if (
    job.channel === 'instagram' &&
    Date.now() - (await lastInstagramInboundMs(env.DB, job.conversationId, job.tenantId)) >=
      instagramWindowMs
  )
    return null;
  if (replySignature(context.tenant, job.channel, context.rule) !== expected) {
    throw new Error('REPLY_CONFIGURATION_CHANGED');
  }
  return context;
}

export async function replyHistory(env: Env, job: ChannelReplyJob, rows: InboundRow[]) {
  const { results } =
    await env.DB.prepare(`SELECT body,direction FROM messages WHERE tenant_id=?1 AND conversation_id=?2
    AND id<?3 AND body IS NOT NULL ORDER BY id DESC LIMIT 20`)
      .bind(job.tenantId, job.conversationId, rows[0].id)
      .all<{ body: string; direction: 'in' | 'out' }>();
  const history: ChatTurn[] = results.reverse().map((message) => ({
    role: message.direction === 'in' ? 'user' : 'assistant',
    content: message.body,
  }));
  while (history.length && history[0].role !== 'user') history.shift();
  // Keep all messages in the new turn even when the earlier history hit its limit.
  history.push({
    role: 'user',
    content:
      rows
        .map((row) => row.body)
        .filter(Boolean)
        .join('\n\n') || '[Mídia recebida]',
  });
  return history;
}
