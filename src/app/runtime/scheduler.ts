// Executor nomeado e resiliente das rotinas agendadas (Cloudflare Cron Triggers).
// Camada de composição: única camada que orquestra tarefas periódicas entre domínios.
import { purgeExpiredAuthRateLimits } from '../../account';
import { purgeExpiredPasswordResets } from '../../account';
import {
  concludeForgottenAttendance,
  runDayBeforeConfirmations as runAgendaConfirmations,
  runDueReturns,
  runReturnCheckins,
} from '../../agenda';
import { purgeExpiredSimulationData } from '../../attendance';
import { processStripeInbox } from '../../billing';
import {
  flushOperationalAlerts,
  processWhatsAppSyncRequests,
  purgeDeadLetters,
  purgeWhatsAppSignupData,
} from '../../channels';
import { resumeUnansweredHandoffs } from '../../channels';
import { processFollowups, purgeFollowups } from '../../crm';
import { processIntegrationDeliveries, purgeIntegrationDeliveries } from '../../crm';
import { expireStaleLeads } from '../../crm';
import { purgeExpiredSupportData } from '../../support';
import { createRequestLimiter } from '../../shared/limited-fetch';
import { logError, logInfo, logWarn } from '../../shared/log';
import type { Env } from '../../shared/types';
import { getMaintenanceCheckpoint, upsertMaintenanceCheckpoint } from './checkpoints-repo';
import { purgeIntegrationWork, runIntegrationWork } from '../integrations/integrations-processing';
import { expireOnlinePayments } from '../integrations/online-payments';
import { runQuoteFollowUps } from '../workspace/quotes';
import { getTenantById } from '../workspace/tenant-repo';
import { loadEffectiveAccountAttendance } from '../attendance/connection-impact';
import { canStillOperate, commercialAccess } from '../workspace/workspace-readiness';

const followupRuntime = {
  loadTenant: getTenantById,
  canOperate: async (
    db: D1Database,
    tenant: NonNullable<Awaited<ReturnType<typeof getTenantById>>>,
  ) => {
    if (!tenant.whatsapp) return false;
    const effective = await loadEffectiveAccountAttendance(
      db,
      tenant,
      'whatsapp',
      tenant.whatsapp.account_id,
    );
    return commercialAccess(tenant, Date.now(), 'whatsapp', null, effective.rule, tenant.whatsapp)
      .can_operate;
  },
};

export interface NamedScheduledTask {
  name: string;
  critical?: boolean;
  run: () => Promise<unknown>;
}

export interface TaskRunSummary {
  name: string;
  status: 'fulfilled' | 'rejected';
  critical: boolean;
  error?: unknown;
}

const HOURLY_CHECKPOINT_TASK = 'hourly_maintenance';
const HOURLY_CATCHUP_INTERVAL_MS = 65 * 60 * 1000;

export async function runNamedTasks(tasks: NamedScheduledTask[]): Promise<TaskRunSummary[]> {
  const settled = await Promise.allSettled(tasks.map(async (task) => task.run()));
  const summaries: TaskRunSummary[] = [];

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    const outcome = settled[i];
    if (!task || !outcome) continue;
    if (outcome.status === 'fulfilled') {
      summaries.push({ name: task.name, status: 'fulfilled', critical: Boolean(task.critical) });
      continue;
    }

    logError('CRON_TASK_FAILED', {
      error: outcome.reason,
      details: { task: task.name, critical: Boolean(task.critical) },
    });
    summaries.push({
      name: task.name,
      status: 'rejected',
      critical: Boolean(task.critical),
      error: outcome.reason,
    });
  }

  const failedCriticalTask = summaries.find((task) => task.critical && task.status === 'rejected');
  if (failedCriticalTask) throw failedCriticalTask.error;

  return summaries;
}

async function shouldRunHourlyCatchup(db: D1Database, nowMs: number): Promise<boolean> {
  try {
    const row = await getMaintenanceCheckpoint(db, HOURLY_CHECKPOINT_TASK);
    if (!row) return true;
    if (row.last_status !== 'ok') return nowMs - row.last_run_at >= 10 * 60 * 1000;
    return nowMs - row.last_run_at >= HOURLY_CATCHUP_INTERVAL_MS;
  } catch {
    return false;
  }
}

async function recordCheckpoint(
  db: D1Database,
  taskName: string,
  nowMs: number,
  status: 'ok' | 'error',
): Promise<void> {
  try {
    await upsertMaintenanceCheckpoint(db, taskName, nowMs, status);
  } catch (err) {
    logError('CRON_CHECKPOINT_FAILED', { error: err, details: { task: taskName } });
  }
}

/** Retornos saem uma vez por dia, entre 10h e 11h de Brasília. */
export function isReturnsHour(scheduledTime: number) {
  const hour = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    hour: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(scheduledTime));
  return Number(hour) === 10;
}

export async function runHourlyMaintenance(
  env: Env,
  scheduledTime: number,
): Promise<TaskRunSummary[]> {
  const returns = isReturnsHour(scheduledTime)
    ? [
        {
          name: 'return_checkins',
          run: () => runReturnCheckins(env, new Date(scheduledTime), canStillOperate),
        },
        {
          name: 'due_returns',
          run: () => runDueReturns(env, new Date(scheduledTime), canStillOperate),
        },
      ]
    : [];
  const summaries = await runNamedTasks([
    ...returns,
    { name: 'purge_integration_deliveries', run: () => purgeIntegrationDeliveries(env.DB) },
    { name: 'purge_followups', run: () => purgeFollowups(env.DB, scheduledTime) },
    { name: 'purge_whatsapp_signup_data', run: () => purgeWhatsAppSignupData(env) },
    { name: 'purge_support_data', run: () => purgeExpiredSupportData(env.DB) },
    { name: 'purge_simulation_data', run: () => purgeExpiredSimulationData(env.DB) },
    {
      name: 'purge_auth_rate_limits',
      run: () => purgeExpiredAuthRateLimits(env.DB, scheduledTime),
    },
    { name: 'purge_password_resets', run: () => purgeExpiredPasswordResets(env.DB) },
    { name: 'purge_integration_work', run: () => purgeIntegrationWork(env.DB, scheduledTime) },
    { name: 'purge_queue_dead_letters', run: () => purgeDeadLetters(env.DB, scheduledTime) },
    { name: 'expire_stale_leads', run: () => expireStaleLeads(env.DB, scheduledTime) },
    {
      name: 'conclude_forgotten_attendance',
      run: () => concludeForgottenAttendance(env.DB, scheduledTime),
    },
  ]);

  const allOk = summaries.every((item) => item.status === 'fulfilled');
  await recordCheckpoint(env.DB, HOURLY_CHECKPOINT_TASK, scheduledTime, allOk ? 'ok' : 'error');
  return summaries;
}

export async function runMinuteTasks(env: Env, scheduledTime: number): Promise<void> {
  const limiter = createRequestLimiter();
  const tasks: NamedScheduledTask[] = [
    { name: 'process_stripe_inbox', critical: true, run: () => processStripeInbox(env) },
    {
      name: 'process_integration_deliveries',
      critical: true,
      run: () => processIntegrationDeliveries(env, { request: limiter.request }),
    },
    {
      name: 'process_followups',
      critical: true,
      run: () => processFollowups(env, followupRuntime, limiter),
    },
    { name: 'flush_operational_alerts', run: () => flushOperationalAlerts(env) },
    { name: 'process_whatsapp_sync_requests', run: () => processWhatsAppSyncRequests(env) },
    {
      name: 'resume_unanswered_handoffs',
      run: () => resumeUnansweredHandoffs(env.DB, scheduledTime),
    },
    {
      name: 'quote_follow_ups',
      run: () => runQuoteFollowUps(env, scheduledTime),
    },
    { name: 'process_integration_work', run: () => runIntegrationWork(env) },
    { name: 'expire_online_payments', run: () => expireOnlinePayments(env) },
  ];

  // Auto-recuperação: se o cron horário (0 * * * *) atrasou ou falhou, compensa aqui.
  if (await shouldRunHourlyCatchup(env.DB, scheduledTime)) {
    tasks.push({
      name: 'hourly_maintenance_catchup',
      run: () => runHourlyMaintenance(env, scheduledTime),
    });
  }

  await runNamedTasks(tasks);
}

export function runFollowups(env: Env, limiter = createRequestLimiter(), clock = Date.now) {
  return processFollowups(env, followupRuntime, limiter, clock);
}

export function runDayBeforeConfirmations(env: Env, targetTenantId?: string) {
  return runAgendaConfirmations(env, canStillOperate, targetTenantId);
}

export async function handleScheduled(
  controller: Pick<ScheduledController, 'cron' | 'scheduledTime'>,
  env: Env,
): Promise<void> {
  if (controller.cron === '* * * * *') {
    await runMinuteTasks(env, controller.scheduledTime);
    return;
  }
  if (controller.cron === '0 * * * *') {
    await runHourlyMaintenance(env, controller.scheduledTime);
    return;
  }
  if (controller.cron !== '0 23 * * *') {
    logWarn('CRON_UNKNOWN_SCHEDULE', { details: { cron: controller.cron.replaceAll(' ', '_') } });
    return;
  }
  logInfo('DAY_BEFORE_CONFIRMATIONS_STARTED');
  const result = await runDayBeforeConfirmations(env);
  logInfo('DAY_BEFORE_CONFIRMATIONS_FINISHED', { details: { ...result } });
}
