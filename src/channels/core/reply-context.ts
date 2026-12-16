import { parseRequiredChannel } from './channel-registry';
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
import type { ResolvedRule, RuleBehavior } from '../../rules';
import type { ChannelReplyJob, Env, SupportedChannel, Tenant } from '../../shared/types';
import type { ChannelAdapters } from './channel-adapter';
import { loadConversationConnection, type ResolvedChannelConnection } from './connection';
import { conversationForTenant } from './channel-conversations-repo';
import { listRecentConversationMessagesBefore } from './reply-context-repo';
import type { MeetingOffer, ReplyRun } from './channel-reply-runs-repo';

export interface ResolvedPipelineAttendance {
  profileId: string | null;
  profileRevision: number | null;
  overrides: Partial<RuleBehavior>;
  rule: ResolvedRule | null;
}

export interface ChannelPipelineRuntime {
  loadTenant: (db: D1Database, tenantId: string) => Promise<Tenant | null>;
  loadAttendance?: (
    db: D1Database,
    tenant: Tenant,
    channel: SupportedChannel,
    channelAccountId?: number | null,
  ) => Promise<ResolvedPipelineAttendance>;
  canOperate: (
    tenant: Tenant,
    now: number,
    connection: ResolvedChannelConnection,
    rule: ResolvedRule | null,
  ) => boolean;
  resolveRegistered: ResolveRegisteredAttendance;
  resolveOnlinePayment?: ResolveOnlinePayment;
  resolveCalendarBusy?: ResolveCalendarBusy;
}

/** O que o caminho da mensagem usa por dentro: o ambiente de quem chama e os canais ligados. */
export interface ChannelPipeline extends ChannelPipelineRuntime {
  adapters: ChannelAdapters;
}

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

export class DeferredReply extends Error {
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
  _channel: ChannelReplyJob['channel'],
  rule: ResolvedRule | null,
  profile?: { profileId?: string; profileRevision?: number; overrides?: Partial<RuleBehavior> },
) {
  const business = tenantConfig(tenant);
  return JSON.stringify([
    business,
    tenant.catalog,
    tenant.channels_snapshot,
    tenant.attendance_settings_snapshot ?? null,
    tenant.attendance_selection_snapshot ?? null,
    profile?.profileId ?? null,
    profile?.profileRevision ?? null,
    profile?.overrides ?? null,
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
  runtime: Pick<ChannelPipeline, 'loadTenant' | 'loadAttendance' | 'adapters'>,
) {
  const channel = parseRequiredChannel(job.channel);
  const [conversation, tenant, connection] = await Promise.all([
    conversationForTenant(env.DB, job.tenantId, channel, job.conversationId),
    runtime.loadTenant(env.DB, job.tenantId),
    loadConversationConnection(env.DB, {
      tenantId: job.tenantId,
      conversationId: job.conversationId,
      channel,
      expectedAccountId: job.channelAccountId,
      expectedVersion: job.connectionVersion,
    }),
  ]);
  if (!conversation || !tenant || !connection) return null;
  if (!runtime.adapters[channel].replyMatches(connection, conversation, job)) return null;
  const effective = runtime.loadAttendance
    ? await runtime.loadAttendance(env.DB, tenant, channel, connection.channelAccountId)
    : {
        profileId: 'default',
        profileRevision: 1,
        overrides: {},
        rule: await loadChannelAttendance(env.DB, tenant, channel),
      };
  return {
    conversation,
    tenant,
    connection,
    rule: effective.rule,
    profileId: effective.profileId,
    profileRevision: effective.profileRevision,
    behaviorOverrides: effective.overrides,
  };
}

export async function currentReply(
  env: Env,
  job: ChannelReplyJob,
  run: ReplyRun,
  expected: string,
  runtime: Pick<ChannelPipeline, 'loadTenant' | 'loadAttendance' | 'canOperate' | 'adapters'>,
) {
  const context = await getReplyContext(env, job, runtime);
  if (
    !context ||
    context.conversation.last_inbound_msg_id !== job.triggerMessageId ||
    context.conversation.reply_epoch !== run.reply_epoch ||
    context.conversation.reply_scheduled_for == null ||
    context.conversation.ai_paused ||
    (job.aiVersion !== undefined && context.connection.aiVersion !== job.aiVersion) ||
    !runtime.canOperate(context.tenant, Date.now(), context.connection, context.rule)
  )
    return null;
  const { replyWindowOpen } = runtime.adapters[job.channel];
  if (replyWindowOpen && !(await replyWindowOpen(env.DB, job))) return null;
  if (
    replySignature(context.tenant, job.channel, context.rule, {
      profileId: context.profileId ?? undefined,
      profileRevision: context.profileRevision ?? undefined,
      overrides: context.behaviorOverrides,
    }) !== expected
  ) {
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
