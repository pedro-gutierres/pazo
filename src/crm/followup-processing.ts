import { askClaude } from '../shared/claude';
import {
  freeTextWindow,
  metaDay,
  nextBusinessTime,
  utcEpoch,
  type FollowupJob,
  type TemplateVariable,
} from './followup-contract';
import {
  connectedFollowupToken,
  FollowupProviderError,
  listMetaTemplates,
  renderTemplate,
  sendFollowupMessage,
  templateMatches,
} from './followup-whatsapp';
import { createRequestLimiter } from '../shared/limited-fetch';
import { loadConversationConnection, observeWhatsAppSend, whatsappAccountFrom } from '../channels';
import { finishPlanUsage, reservePlanUsage } from '../billing';
import {
  beginFollowupSend,
  followupContext,
  planFollowup,
  type FollowupContext,
} from './followup-repo';
import {
  cancelExpiredFollowupAndEnqueueNext,
  claimFollowupJob,
  deleteCompletedFollowupJobsBefore,
  failAbandonedSendingFollowups,
  listDueFollowupJobIds,
  listFollowupConversationHistory,
  recordFollowupFailureAttempt,
  recordSentFollowupAndEnqueueNext,
  saveContextualFollowupAndCompleteUsage,
  settleFollowupJob,
} from './followup-processing-repo';
import type { Env, Tenant } from '../shared/types';
import { logError } from '../shared/log';

const retryDelays = [2, 5, 15].map((minutes) => minutes * 60_000);
const leaseMs = 60_000;
type Limiter = ReturnType<typeof createRequestLimiter>;

async function skipExpired(env: Env, job: FollowupJob, now: number) {
  const next = await planFollowup(
    env.DB,
    job.tenant_id,
    job.conversation_id,
    job.cycle_anchor_msg_id,
    now,
    job.step_position,
    true,
  );
  await cancelExpiredFollowupAndEnqueueNext(env.DB, job, next, now);
}

async function saveSent(env: Env, job: FollowupJob, msgId: string, body: string, now: number) {
  const next = await planFollowup(
    env.DB,
    job.tenant_id,
    job.conversation_id,
    job.cycle_anchor_msg_id,
    now,
    job.step_position,
  );
  await recordSentFollowupAndEnqueueNext(env.DB, job, msgId, body, next, now);
}

async function contextualText(
  env: Env,
  tenant: Tenant,
  job: FollowupJob,
  context: FollowupContext,
  limiter: Limiter,
) {
  if (job.rendered_body) return job.rendered_body;
  const key = 'followup:' + job.id;
  const quota = await reservePlanUsage(env, tenant, 'responses', key);
  if (quota === 'workspace_limit')
    throw new FollowupProviderError('workspace_response_quota', 'terminal');
  if (quota === 'limit' || quota === 'replay')
    throw new FollowupProviderError('response_quota', 'terminal');
  let text: string;
  try {
    const history = await listFollowupConversationHistory(env.DB, tenant.id, job.conversation_id);
    const response = await askClaude(
      env,
      'Escreva uma só mensagem breve em português para retomar a conversa abaixo. Respeite o contexto, não invente ofertas, ' +
        'não confirme agendamentos e não inclua diagnósticos, dados sensíveis, comandos ou metadados. Retorne apenas a mensagem.',
      [
        {
          role: 'user',
          content: JSON.stringify({
            business: tenant.name,
            instruction: context.message_body,
            history: history.reverse(),
          }),
        },
      ],
      null,
      limiter.request,
      'whatsapp',
    );
    text =
      response
        ?.replace(/<<<[\s\S]*?(?:>>>|$)/g, '')
        .trim()
        .slice(0, 1000) ?? '';
    if (!text) throw new FollowupProviderError('empty_ai_message', 'terminal');
  } catch (error) {
    await finishPlanUsage(env, tenant.id, 'responses', key, true);
    if (error instanceof FollowupProviderError) throw error;
    throw new FollowupProviderError('ai_unavailable', 'retry');
  }
  await saveContextualFollowupAndCompleteUsage(env.DB, job, text, tenant.id, key);
  return text;
}

async function prepare(
  env: Env,
  job: FollowupJob,
  context: FollowupContext,
  tenant: Tenant,
  token: string,
  limiter: Limiter,
) {
  if (context.message_mode === 'meta_template') {
    const templates = await listMetaTemplates(
      env,
      context.waba_id,
      token,
      limiter.request,
      context.template_name ?? undefined,
    );
    const template = templates.find(
      (item) => item.name === context.template_name && item.language === context.template_language,
    );
    const mapping = JSON.parse(context.template_params_json) as TemplateVariable[];
    if (!template || !templateMatches(template, mapping))
      throw new FollowupProviderError('template_unavailable', 'terminal');
    return renderTemplate(template, mapping, context.contact_name, tenant.name);
  }
  const body =
    context.message_mode === 'ai_contextual'
      ? await contextualText(env, tenant, job, context, limiter)
      : (context.message_body ?? '')
          .replace(/\{\{(nome|negocio)\}\}/g, (_, key) =>
            key === 'nome'
              ? context.contact_name?.trim() || 'olá'
              : tenant.name.trim() || 'nossa equipe',
          )
          .trim();
  if (!body || body.length > 4096) throw new FollowupProviderError('invalid_message', 'terminal');
  return { body, payload: { type: 'text', text: { body } } };
}

export type FollowupRuntime = {
  loadTenant: (db: D1Database, tenantId: string) => Promise<Tenant | null>;
  canOperate: (db: D1Database, tenant: Tenant) => Promise<boolean>;
};

async function processOne(
  env: Env,
  id: string,
  runtime: FollowupRuntime,
  limiter: Limiter,
  clock: () => number,
) {
  const claimedAt = clock();
  const job = await claimFollowupJob(
    env.DB,
    id,
    crypto.randomUUID(),
    claimedAt + leaseMs,
    claimedAt,
  );
  if (!job?.lease_token) return;
  let started = false;
  // Preparation failures also consume the retry budget. An abandoned lease before
  // the send marker is safe to reclaim, while an abandoned send is never repeated.
  const attempt = job.attempts + 1;
  try {
    const [context, business, connection] = await Promise.all([
      followupContext(env.DB, job),
      runtime.loadTenant(env.DB, job.tenant_id),
      loadConversationConnection(env.DB, {
        tenantId: job.tenant_id,
        conversationId: job.conversation_id,
        channel: 'whatsapp',
        expectedAccountId: job.channel_account_id,
        expectedVersion: job.connection_version,
      }),
    ]);
    const tenant =
      business && connection && connection.aiVersion === job.ai_version
        ? { ...business, whatsapp: whatsappAccountFrom(connection) }
        : null;
    if (
      !context ||
      !tenant ||
      !(await runtime.canOperate(env.DB, tenant)) ||
      tenant.whatsapp?.phone_number_id !== context.phone_number_id ||
      tenant.whatsapp.waba_id !== context.waba_id
    ) {
      await settleFollowupJob(env.DB, job, clock(), 'canceled', 'conversation_ineligible');
      return;
    }
    const inbound = utcEpoch(context.last_inbound_at);
    const nextTime = (now: number) =>
      nextBusinessTime(
        context.window_mode === 'template_after_24h' ? Math.max(now, inbound + metaDay + 1) : now,
        context,
      );
    const outside = (due: number | null) =>
      due === null || (context.window_mode === 'within_24h' && due > inbound + freeTextWindow);
    const before = nextTime(clock());
    if (outside(before)) return await skipExpired(env, job, clock());
    if (before! > clock()) {
      await settleFollowupJob(env.DB, job, clock(), 'pending', undefined, before!);
      return;
    }
    const whatsapp = tenant.whatsapp;
    const token = await connectedFollowupToken(whatsapp, env);
    const message = await prepare(env, job, context, tenant, token, limiter);
    const result = await limiter.run(async () => {
      const now = clock();
      const due = nextTime(now);
      if (outside(due)) return { expired: true } as const;
      if (due! > now) return { due: due! } as const;
      if (!(await beginFollowupSend(env.DB, job, now, context.last_inbound_at))) return {};
      started = true;
      return {
        id: await observeWhatsAppSend(env, whatsapp, () =>
          sendFollowupMessage(
            env,
            context.phone_number_id,
            token,
            context.contact_id,
            message.payload,
          ),
        ),
      };
    });
    if (result.id) await saveSent(env, job, result.id, message.body, clock());
    else if (result.expired) await skipExpired(env, job, clock());
    else if (result.due)
      await settleFollowupJob(env.DB, job, clock(), 'pending', undefined, result.due);
    else await settleFollowupJob(env.DB, job, clock(), 'canceled', 'conversation_ineligible');
  } catch (error) {
    // With a confirmed provider ID, a D1 failure must leave the send marker in
    // place for safe recovery, rather than clearing it and risking a second POST.
    if (started && !(error instanceof FollowupProviderError)) throw error;
    const code = error instanceof FollowupProviderError ? error.code : 'preparation_failed';
    const retryDelay =
      error instanceof FollowupProviderError && error.disposition === 'retry'
        ? retryDelays[attempt - 1]
        : undefined;
    const retry = retryDelay !== undefined;
    const now = clock();
    await recordFollowupFailureAttempt(
      env.DB,
      job,
      now,
      retry,
      code,
      retry ? now + retryDelay : now,
    );
  }
}

export async function processFollowups(
  env: Env,
  runtime: FollowupRuntime,
  limiter = createRequestLimiter(),
  clock = Date.now,
) {
  const now = clock();
  await failAbandonedSendingFollowups(env.DB, now);
  const results = await listDueFollowupJobIds(env.DB, now);
  for (let offset = 0; offset < results.length && clock() - now < 40_000; offset += 5) {
    const batch = await Promise.allSettled(
      results
        .slice(offset, offset + 5)
        .map((row) => processOne(env, row.id, runtime, limiter, clock)),
    );
    const rejected = batch.filter((item) => item.status === 'rejected');
    const firstRejected = rejected[0];
    if (firstRejected)
      logError('FOLLOWUP_BATCH_FAILED', {
        error: firstRejected.reason,
        details: { failed: rejected.length },
      });
  }
}

export async function purgeFollowups(db: D1Database, now: number) {
  await deleteCompletedFollowupJobsBefore(db, now - 30 * metaDay);
}
