import {
  loadChannelAttendance,
  type ResolveCalendarBusy,
  type ResolveOnlinePayment,
  type ResolveRegisteredAttendance,
} from '../../attendance';
import { cleanAssistantHistory } from '../../shared/text-sanitize';
import { tenantConfig } from '../../account';
import { effectivePlan, graceUntil } from '../../billing';
import type { ChatTurn } from '../../shared/claude';
import { ruleReference } from '../../rules';
import type { ResolvedRule } from '../../rules';
import type { ChannelReplyJob, Env, SupportedChannel, Tenant } from '../../shared/types';
import { instagramWindowMs } from '../instagram/instagram';
import {
  connectedInstagramForConversation,
  instagramConnectionMatches,
  type InstagramAccount,
} from '../instagram/instagram-accounts-repo';

export interface ChannelPipelineRuntime {
  loadTenant: (db: D1Database, tenantId: string) => Promise<Tenant | null>;
  canOperate: (
    tenant: Tenant,
    now: number,
    channel: SupportedChannel,
    instagram: InstagramAccount | null,
    rule: ResolvedRule | null,
  ) => boolean;
  resolveRegistered: ResolveRegisteredAttendance;
  resolveOnlinePayment?: ResolveOnlinePayment;
  resolveCalendarBusy?: ResolveCalendarBusy;
}
import {
  channelAccountExternalId,
  conversationForTenant,
  lastInstagramInboundMs,
} from './channel-conversations-repo';
import { listRecentConversationMessagesBefore } from './reply-context-repo';
import type { MeetingOffer, ReplyRun } from '../whatsapp/whatsapp-replies-repo';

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
  technicalFailure?: true;
  staticFallback?: true;
};

export class DeferredWhatsAppReply extends Error {
  constructor(readonly delaySeconds: number) {
    super('Processamento da mensagem adiado.');
  }
}

export class ReplyConfigurationChanged extends Error {
  constructor() {
    super('REPLY_CONFIGURATION_CHANGED');
  }
}

export function replySignature(
  tenant: Tenant,
  channel: ChannelReplyJob['channel'],
  rule: ResolvedRule | null,
) {
  const business = tenantConfig(tenant);
  const activeChannel = channel ?? 'whatsapp';
  return JSON.stringify([
    business,
    tenant.catalog,
    tenant.channels[activeChannel],
    tenant.attendance_settings_snapshot ?? null,
    tenant.attendance_selection_snapshot ?? null,
    ruleReference(rule),
    tenant.vertical,
    tenant.niche_template ?? null,
    tenant.addons_snapshot ?? '[]',
    tenant.schedule_mode,
    effectivePlan(tenant),
    tenant.plan_offer_id,
    graceUntil(tenant),
  ]);
}

export async function getReplyContext(
  env: Env,
  job: ChannelReplyJob,
  runtime: Pick<ChannelPipelineRuntime, 'loadTenant'>,
) {
  const channel = job.channel ?? 'whatsapp';
  const [conversation, tenant] = await Promise.all([
    conversationForTenant(env.DB, job.tenantId, channel, job.conversationId),
    runtime.loadTenant(env.DB, job.tenantId),
  ]);
  const contactId = job.channel === 'instagram' ? job.externalContactId : job.from;
  if (!conversation || !tenant || conversation.external_contact_id !== contactId) return null;
  const rule = await loadChannelAttendance(env.DB, tenant, channel);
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
  if (accountId !== job.phoneNumberId || tenant.whatsapp?.phone_number_id !== accountId)
    return null;
  return { conversation, tenant, account: null, rule };
}

export async function currentReply(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  expected: string,
  runtime: Pick<ChannelPipelineRuntime, 'loadTenant' | 'canOperate'>,
) {
  const context = await getReplyContext(env, job, runtime);
  if (
    !context ||
    context.conversation.last_inbound_msg_id !== job.triggerMessageId ||
    context.conversation.reply_epoch !== run.reply_epoch ||
    context.conversation.reply_scheduled_for == null ||
    context.conversation.ai_paused ||
    !runtime.canOperate(
      context.tenant,
      Date.now(),
      job.channel ?? 'whatsapp',
      context.account,
      context.rule,
    )
  )
    return null;
  if (
    job.channel === 'instagram' &&
    Date.now() - (await lastInstagramInboundMs(env.DB, job.conversationId, job.tenantId)) >=
      instagramWindowMs
  )
    return null;
  if (replySignature(context.tenant, job.channel, context.rule) !== expected) {
    throw new ReplyConfigurationChanged();
  }
  return context;
}

export async function replyHistory(
  env: Env,
  job: ChannelReplyJob,
  firstMessageId: number,
  text: string,
  identifyMessages = false,
) {
  const results = await listRecentConversationMessagesBefore(
    env.DB,
    job.tenantId,
    job.conversationId,
    firstMessageId,
  );
  const turns: ChatTurn[] = results.reverse().map((message) => ({
    role: message.direction === 'in' ? 'user' : 'assistant',
    content:
      identifyMessages && message.direction === 'in'
        ? `[Mensagem ${message.id}] ${message.body}`
        : message.body,
  }));
  const older = cleanAssistantHistory(turns.slice(0, -10), 10, 1500);
  const summary = older
    .map(
      ({ role, content }) =>
        `${role === 'user' ? 'Cliente' : 'Atendimento'}: ${content.slice(0, 130)}`,
    )
    .join('\n')
    .slice(0, 1500);
  const history = cleanAssistantHistory(turns.slice(-10), 10, 1500, false);
  if (summary)
    history.unshift({ role: 'user', content: 'Histórico anterior (trechos):\n' + summary });
  while (history[0] && history[0].role !== 'user') history.shift();
  history.push({ role: 'user', content: text || '[Mídia recebida]' });
  return history;
}
