import { loadCommercialAccess } from '../account/access';
import { askClaude } from '../shared/claude';
import { getTenantById } from '../db';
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
import { observeWhatsAppSend } from '../channels';
import { finishPlanUsage, reservePlanUsage } from '../billing/plans';
import {
  beginFollowupSend,
  enqueueFollowup,
  followupContext,
  planFollowup,
  type FollowupContext,
} from './followup-repo';
import type { Env, Tenant } from '../shared/types';
import { logError } from '../shared/log';

const retryDelays = [2, 5, 15].map((minutes) => minutes * 60_000);
const leaseMs = 60_000;
type Limiter = ReturnType<typeof createRequestLimiter>;

async function claim(db: D1Database, id: string, now: number) {
  return db
    .prepare(`UPDATE followup_jobs SET status='processing',lease_token=?2,lease_until=?3,updated_at=?4
    WHERE id=?1 AND status IN ('pending','processing') AND sending_at IS NULL AND stop_after_send=0
      AND next_attempt_at<=?4 AND lease_until<=?4
    RETURNING *`)
    .bind(id, crypto.randomUUID(), now + leaseMs, now)
    .first<FollowupJob>();
}

function settle(
  db: D1Database,
  job: FollowupJob,
  now: number,
  outcome: 'pending' | 'failed' | 'canceled',
  reason?: string,
  due = now,
) {
  return db
    .prepare(`UPDATE followup_jobs SET
    status=CASE WHEN stop_after_send=1 AND ?3='pending' THEN 'canceled' ELSE ?3 END,
    last_error=CASE WHEN ?3='canceled' THEN last_error ELSE ?4 END,
    cancel_reason=CASE WHEN ?3='canceled' THEN ?4 ELSE cancel_reason END,
    next_attempt_at=?6,updated_at=?5,lease_token=NULL,lease_until=0,sending_at=NULL
    WHERE id=?1 AND lease_token=?2 AND status='processing'`)
    .bind(job.id, job.lease_token, outcome, reason ?? null, now, due);
}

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
  await env.DB.batch([
    settle(env.DB, job, now, 'canceled', 'outside_24h_window'),
    enqueueFollowup(
      env.DB,
      job.tenant_id,
      job.conversation_id,
      job.cycle_anchor_msg_id,
      next,
      now,
      { after: job.step_position, jobId: job.id },
    ),
  ]);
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
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO messages
      (tenant_id,channel,channel_account_id,conversation_id,external_contact_id,contact_wa_id,direction,external_message_id,wa_message_id,body,status)
      SELECT c.tenant_id,c.channel,c.channel_account_id,c.id,c.external_contact_id,c.external_contact_id,'out',?3,?3,?4,'followup'
      FROM followup_jobs j JOIN conversations c ON c.id=j.conversation_id AND c.tenant_id=j.tenant_id
      WHERE j.id=?1 AND j.lease_token=?2 AND j.status='processing' AND j.sending_at IS NOT NULL`).bind(
      job.id,
      job.lease_token,
      msgId,
      body,
    ),
    env.DB.prepare(`UPDATE followup_jobs SET status='sent',sent_message_id=?3,updated_at=?4,lease_token=NULL,lease_until=0
      WHERE id=?1 AND lease_token=?2 AND status='processing' AND sending_at IS NOT NULL`).bind(
      job.id,
      job.lease_token,
      msgId,
      now,
    ),
    enqueueFollowup(
      env.DB,
      job.tenant_id,
      job.conversation_id,
      job.cycle_anchor_msg_id,
      next,
      now,
      { after: job.step_position, jobId: job.id },
    ),
  ]);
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
    const history = await env.DB.prepare(`SELECT direction,substr(body,1,2000) AS body FROM messages
      WHERE tenant_id=?1 AND conversation_id=?2 AND body IS NOT NULL ORDER BY id DESC LIMIT 8`)
      .bind(tenant.id, job.conversation_id)
      .all<{ direction: string; body: string }>();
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
            history: history.results.reverse(),
          }),
        },
      ],
      null,
      limiter.request,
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
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE followup_jobs SET rendered_body=?3 WHERE id=?1 AND lease_token=?2 AND status='processing'",
    ).bind(job.id, job.lease_token, text),
    env.DB.prepare(
      "UPDATE plan_usage SET status='completed' WHERE tenant_id=?1 AND metric='responses' AND request_id=?2 AND status='reserved'",
    ).bind(tenant.id, key),
  ]);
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

async function processOne(env: Env, id: string, limiter: Limiter, clock: () => number) {
  const job = await claim(env.DB, id, clock());
  if (!job?.lease_token) return;
  let started = false;
  // Preparation failures also consume the retry budget. An abandoned lease before
  // the send marker is safe to reclaim, while an abandoned send is never repeated.
  const attempt = job.attempts + 1;
  try {
    const [context, tenant] = await Promise.all([
      followupContext(env.DB, job),
      getTenantById(env.DB, job.tenant_id),
    ]);
    if (
      !context ||
      !tenant ||
      !(await loadCommercialAccess(env.DB, tenant)).can_operate ||
      tenant.phone_number_id !== context.phone_number_id ||
      tenant.waba_id !== context.waba_id
    ) {
      await settle(env.DB, job, clock(), 'canceled', 'conversation_ineligible').run();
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
      await settle(env.DB, job, clock(), 'pending', undefined, before!).run();
      return;
    }
    const token = await connectedFollowupToken(tenant, env);
    const message = await prepare(env, job, context, tenant, token, limiter);
    const result = await limiter.run(async () => {
      const now = clock();
      const due = nextTime(now);
      if (outside(due)) return { expired: true } as const;
      if (due! > now) return { due: due! } as const;
      if (!(await beginFollowupSend(env.DB, job, now, context.last_inbound_at))) return {};
      started = true;
      return {
        id: await observeWhatsAppSend(env, tenant, () =>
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
    else if (result.due) await settle(env.DB, job, clock(), 'pending', undefined, result.due).run();
    else await settle(env.DB, job, clock(), 'canceled', 'conversation_ineligible').run();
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
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE followup_jobs SET attempts=attempts+1 WHERE id=?1 AND lease_token=?2 AND sending_at IS NULL AND status='processing'",
      ).bind(job.id, job.lease_token),
      settle(env.DB, job, now, retry ? 'pending' : 'failed', code, retry ? now + retryDelay : now),
    ]);
  }
}

export async function processFollowups(
  env: Env,
  limiter = createRequestLimiter(),
  clock = Date.now,
) {
  const now = clock();
  await env.DB.prepare(`UPDATE followup_jobs SET status='failed',last_error='delivery_uncertain',updated_at=?1,
    lease_token=NULL,lease_until=0 WHERE id IN (SELECT id FROM followup_jobs
      WHERE status='processing' AND sending_at IS NOT NULL AND lease_until<=?1 LIMIT 100)`)
    .bind(now)
    .run();
  const { results } =
    await env.DB.prepare(`SELECT id FROM followup_jobs WHERE status IN ('pending','processing')
    AND sending_at IS NULL AND stop_after_send=0 AND next_attempt_at<=?1 AND lease_until<=?1
    ORDER BY next_attempt_at,id LIMIT 15`)
      .bind(now)
      .all<{ id: string }>();
  for (let offset = 0; offset < results.length && clock() - now < 40_000; offset += 5) {
    const batch = await Promise.allSettled(
      results.slice(offset, offset + 5).map((row) => processOne(env, row.id, limiter, clock)),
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
  await db
    .prepare(`DELETE FROM followup_jobs WHERE id IN(SELECT id FROM followup_jobs
    WHERE status IN ('sent','canceled','failed') AND updated_at<?1 ORDER BY updated_at LIMIT 1000)`)
    .bind(now - 30 * metaDay)
    .run();
}
