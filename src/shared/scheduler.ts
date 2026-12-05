import { purgeExpiredAuthRateLimits } from '../account/rate-limit';
import { concludeForgottenAttendance } from '../agenda/attendance-outcome';
import { expireStaleLeads } from '../crm/stale-leads';
import { resumeUnansweredHandoffs } from '../channels/core/ai-auto-resume';
// Executor nomeado e resiliente das rotinas agendadas (Cloudflare Cron Triggers).
import { runDayBeforeConfirmations } from '../agenda/confirmations';
import { purgeExpiredPasswordResets } from '../account/users-repo';
import { purgeExpiredSimulationData } from '../attendance';
import { processStripeInbox } from '../billing';
import {
  flushWhatsAppAlerts,
  processWhatsAppSyncRequests,
  purgeDeadLetters,
  purgeWhatsAppSignupData,
} from '../channels';
import { processFollowups, purgeFollowups } from '../crm/followup-processing';
import {
  processIntegrationDeliveries,
  purgeIntegrationDeliveries,
} from '../crm/integration-deliveries';
import { purgeExpiredSupportData } from '../support/store';
import { createRequestLimiter } from './limited-fetch';
import type { Env } from './types';
import { logError, logInfo, logWarn } from './log';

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
    const row = await db
      .prepare('SELECT last_run_at, last_status FROM maintenance_checkpoints WHERE task_name = ?1')
      .bind(HOURLY_CHECKPOINT_TASK)
      .first<{ last_run_at: number; last_status: string }>();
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
    await db
      .prepare(
        `INSERT INTO maintenance_checkpoints (task_name, last_run_at, last_status)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(task_name) DO UPDATE SET last_run_at = excluded.last_run_at, last_status = excluded.last_status`,
      )
      .bind(taskName, nowMs, status)
      .run();
  } catch (err) {
    logError('CRON_CHECKPOINT_FAILED', { error: err, details: { task: taskName } });
  }
}

export async function runHourlyMaintenance(
  env: Env,
  scheduledTime: number,
): Promise<TaskRunSummary[]> {
  const summaries = await runNamedTasks([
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
    { name: 'process_followups', critical: true, run: () => processFollowups(env, limiter) },
    { name: 'flush_whatsapp_alerts', run: () => flushWhatsAppAlerts(env) },
    { name: 'process_whatsapp_sync_requests', run: () => processWhatsAppSyncRequests(env) },
    {
      name: 'resume_unanswered_handoffs',
      run: () => resumeUnansweredHandoffs(env.DB, scheduledTime),
    },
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
