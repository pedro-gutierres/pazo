import {
  ASSISTANT_REQUEST_LEASE_MS,
  MAX_ASSISTANT_MESSAGE_LENGTH,
  assistantDigest,
  assistantRequestMismatch,
  assistantRequestPending,
  assistantResponse,
  assistantTemporarilyLimited,
  assistantUnavailable,
  isAssistantRequestId,
} from '../shared/assistant-http';
import { isSupportedChannel } from '../channels';
import { ClaudeRequestError, type ChatTurn } from '../shared/claude';
import { AppError } from '../shared/errors';
import { tenantConfig } from '../account/access';
import { validateEffectiveRule } from '../rules';
import {
  expectFields,
  inputObject,
  RuleInputError,
  validRuleName,
  validateRuleBehavior,
  validateRuleDefinition,
} from '../rules/validation';
import type { ResolvedRule } from '../rules/contract';
import { findRule, ruleReference } from '../rules/repository';
import { askContactSimulation } from './simulation-ai';
import { redactAssistantText } from './text';
import { prepareSimulationMedia, readSimulationInput } from './simulation-upload';
import { teamMemberHasWorkspaceSql } from '../account/team-access';
import type { Env, Tenant } from '../shared/types';
import { logError, logWarn } from '../shared/log';

type SimulationBusiness = { tenant: Tenant; user: { id: number }; canManageWorkspace: boolean };
type SimulationRequest = {
  payload_hash: string;
  status: 'pending' | 'completed' | 'failed';
  lease_until: number;
  reply: string | null;
};

const REQUEST_KEY = 'tenant_id=?1 AND user_id=?2 AND request_id=?3';
const ACTIVE_WORKSPACE_ADMIN = `EXISTS(SELECT 1 FROM users u JOIN tenants t ON t.id=?1
  WHERE u.id=?2 AND u.active=1 AND t.active=1 AND (t.owner_user_id=u.id OR ${teamMemberHasWorkspaceSql('t', 'u.id', "'admin'")}))`;

function readRequest(db: D1Database, tenantId: string, userId: number, requestId: string) {
  return db
    .prepare(
      `SELECT payload_hash,status,lease_until,reply FROM attendance_simulation_requests WHERE ${REQUEST_KEY}`,
    )
    .bind(tenantId, userId, requestId)
    .first<SimulationRequest>();
}

export async function handleAttendanceSimulation(
  request: Request,
  env: Env,
  business: SimulationBusiness,
) {
  if (!business.canManageWorkspace)
    return assistantResponse({ error: 'Acesso permitido apenas ao administrador.' }, 403);
  if (request.method !== 'POST') return assistantResponse({ error: 'Método não permitido.' }, 405);
  try {
    return await simulateAttendance(request, env, business);
  } catch (error) {
    if (error instanceof AppError) throw error;
    logError('SIMULATION_REQUEST_FAILED', {
      tenant_id: business.tenant.id,
      channel: 'simulation',
      error,
    });
    return assistantResponse(
      { error: 'Não foi possível acessar o simulador agora. Tente novamente.' },
      503,
    );
  }
}

async function simulateAttendance(
  request: Request,
  env: Env,
  { tenant, user }: SimulationBusiness,
) {
  const parsed = await readSimulationInput(request);
  if (parsed instanceof Response) return parsed;
  const { body, file } = parsed;
  const requestId = body.requestId;
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const requestedThread = body.threadId ?? null;
  const previousRequestId = body.previousRequestId ?? null;
  if (
    !isAssistantRequestId(requestId) ||
    (previousRequestId !== null && !isAssistantRequestId(previousRequestId)) ||
    (!message && !file) ||
    message.length > MAX_ASSISTANT_MESSAGE_LENGTH ||
    (requestedThread !== null &&
      (typeof requestedThread !== 'string' || requestedThread.length > 100))
  ) {
    return assistantResponse({ error: 'Envie uma mensagem válida com até 2.000 caracteres.' }, 400);
  }
  const channel = body.channel ?? 'whatsapp';
  if (typeof channel !== 'string' || !isSupportedChannel(channel)) {
    return assistantResponse({ error: 'Canal indisponível para simulação.' }, 400);
  }
  let rule: ResolvedRule | null;
  if (body.draftRule !== undefined) {
    let field = 'draftRule';
    try {
      const draft = inputObject(body.draftRule, 'Rascunho');
      expectFields(draft, ['name', 'objective_type', 'steps', 'behavior']);
      field = 'name';
      const name = validRuleName(draft.name);
      field = 'steps';
      const definition = validateRuleDefinition(draft.objective_type, draft.steps);
      field = 'behavior';
      const behavior = validateRuleBehavior(draft.behavior);
      rule = {
        ...definition,
        behavior,
        name,
        id: 'draft',
        updated_at: '',
        professional_active: false,
      };
      field = 'steps';
      await validateEffectiveRule(env.DB, tenant, tenantConfig(tenant), rule);
    } catch (error) {
      if (!(error instanceof RuleInputError)) throw error;
      return assistantResponse(
        { error: error.message, fieldErrors: { [field]: error.message } },
        400,
      );
    }
  } else {
    if (typeof body.ruleId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(body.ruleId)) {
      return assistantResponse({ error: 'Selecione uma regra existente.' }, 400);
    }
    rule = await findRule(env.DB, tenant.id, body.ruleId);
    if (!rule) return assistantResponse({ error: 'Regra não encontrada.' }, 404);
  }
  if (rule.catalog_ready === false)
    return assistantResponse(
      { error: 'Revise os itens do catálogo nesta regra antes de simular.' },
      409,
    );

  const db = env.DB;
  const safeMessage = redactAssistantText(message);
  const history: ChatTurn[] = Array.isArray(body.history)
    ? body.history.slice(-12).flatMap((turn) =>
        turn &&
        (turn.role === 'user' || turn.role === 'assistant') &&
        typeof turn.content === 'string' &&
        turn.content.trim()
          ? [
              {
                role: turn.role,
                content: redactAssistantText(
                  turn.content.trim().slice(0, MAX_ASSISTANT_MESSAGE_LENGTH),
                ),
              },
            ]
          : [],
      )
    : [];
  const returningCustomer = body.returningCustomer === true;
  const scope = await assistantDigest(
    new TextEncoder().encode(
      JSON.stringify([
        channel,
        returningCustomer,
        body.draftRule ? rule : ruleReference(rule),
        tenant.bot_config,
      ]),
    ),
  );
  const metadata: unknown[] = [
    'simulation',
    requestedThread,
    safeMessage,
    history,
    scope,
    previousRequestId,
  ];
  if (file) metadata.push([file.mime, await assistantDigest(file.bytes)]);
  const hash = await assistantDigest(new TextEncoder().encode(JSON.stringify(metadata)));
  const key = [tenant.id, user.id, requestId] as const;
  const existing = await readRequest(db, ...key);
  if (existing && existing.payload_hash !== hash) return assistantRequestMismatch();
  if (requestedThread) {
    return assistantResponse(
      {
        error: 'A conversa mudou. Abra a conversa atual e tente novamente.',
        code: 'SUPPORT_THREAD_CHANGED',
      },
      409,
    );
  }
  if (existing?.status === 'completed') {
    const cached = JSON.parse(existing.reply ?? '{}');
    return assistantResponse(cached.result ?? cached);
  }

  const now = Date.now();
  if (existing?.status === 'pending' && existing.lease_until > now)
    return assistantRequestPending();
  const lease = crypto.randomUUID();
  const leaseUntil = now + (file?.kind === 'audio' ? 90_000 : ASSISTANT_REQUEST_LEASE_MS);
  try {
    const operation = existing
      ? db
          .prepare(`UPDATE attendance_simulation_requests SET status='pending',lease=?4,lease_until=?5,updated_at=?6
          WHERE ${REQUEST_KEY} AND (status='failed' OR (status='pending' AND lease_until<=?6))
          AND ${ACTIVE_WORKSPACE_ADMIN}`)
          .bind(...key, lease, leaseUntil, now)
      : db
          .prepare(`INSERT INTO attendance_simulation_requests
          (tenant_id,user_id,request_id,payload_hash,status,lease,lease_until,updated_at)
          VALUES(?1,?2,?3,?4,'pending',?5,?6,?7)
          ON CONFLICT(tenant_id,user_id,request_id) DO NOTHING`)
          .bind(...key, hash, lease, leaseUntil, now);
    if (!(await operation.run()).meta.changes) return assistantRequestPending();
  } catch (error) {
    const reason = String(error);
    if (reason.includes('SIMULATION_BUSY')) {
      return (await readRequest(db, ...key))
        ? assistantRequestPending()
        : assistantTemporarilyLimited(3);
    }
    if (reason.includes('SIMULATION_RATE_LIMIT')) return assistantTemporarilyLimited(60);
    if (reason.includes('SIMULATION_ACCESS_CHANGED'))
      return assistantResponse({ error: 'A sessão ou o acesso mudou.' }, 403);
    throw error;
  }

  try {
    const previous =
      typeof previousRequestId === 'string'
        ? await readRequest(db, tenant.id, user.id, previousRequestId)
        : null;
    const state =
      previous?.status === 'completed' && previous.reply ? JSON.parse(previous.reply) : null;
    const media = await prepareSimulationMedia(env, file);
    const mediaLabel =
      file?.kind === 'image' ? '[Imagem anexada]' : file?.kind === 'pdf' ? '[PDF anexado]' : '';
    const userContext = [safeMessage, media.text, mediaLabel].filter(Boolean).join('\n\n');
    const simulation = await askContactSimulation(
      env,
      tenant,
      [...history, { role: 'user', content: userContext }],
      channel,
      media.attachment,
      rule,
      returningCustomer,
      state?.scope === scope ? state.state : undefined,
    );
    if (!simulation.reply) throw new Error('SIMULATION_EMPTY_REPLY');
    const { state: nextState, ...output } = simulation;
    const result = {
      ...output,
      userContext: userContext.slice(0, MAX_ASSISTANT_MESSAGE_LENGTH),
      transcript: media.transcript,
    };
    const updated = await db
      .prepare(`UPDATE attendance_simulation_requests SET status='completed',updated_at=?5,reply=?6
      WHERE ${REQUEST_KEY} AND lease=?4 AND status='pending' AND ${ACTIVE_WORKSPACE_ADMIN}`)
      .bind(...key, lease, Date.now(), JSON.stringify({ result, scope, state: nextState }))
      .run();
    if (updated.meta.changes) return assistantResponse(result);
  } catch (error) {
    await failRequest(db, key, lease);
    if (error instanceof AppError) throw error;
    if (
      file &&
      (file.kind === 'pdf' || file.kind === 'image') &&
      error instanceof ClaudeRequestError &&
      [400, 413, 422].includes(error.status ?? 0)
    ) {
      const message =
        file.kind === 'pdf'
          ? 'Não foi possível ler o PDF. Envie um PDF válido e sem senha.'
          : 'Não foi possível ler a imagem. Envie outro JPEG ou PNG.';
      return assistantResponse({ error: message }, 422);
    }
    logWarn('SIMULATION_ASSISTANT_UNAVAILABLE', {
      tenant_id: tenant.id,
      channel: 'simulation',
      error,
    });
    return assistantUnavailable(false);
  }
  await failRequest(db, key, lease);
  return assistantResponse(
    {
      error: 'A conversa mudou. Abra a conversa atual e tente novamente.',
      code: 'SUPPORT_THREAD_CHANGED',
    },
    409,
  );
}

function failRequest(db: D1Database, key: readonly [string, number, string], lease: string) {
  return db
    .prepare(`UPDATE attendance_simulation_requests SET status='failed',updated_at=?5
    WHERE ${REQUEST_KEY} AND status='pending' AND lease=?4`)
    .bind(...key, lease, Date.now())
    .run();
}

export async function purgeExpiredSimulationData(db: D1Database, now = Date.now()) {
  await db.batch([
    db
      .prepare(`DELETE FROM attendance_simulation_attempts WHERE rowid IN (
      SELECT rowid FROM attendance_simulation_attempts WHERE at<?1 LIMIT 1000)`)
      .bind(now - 10 * 60_000),
    db
      .prepare(`DELETE FROM attendance_simulation_requests WHERE rowid IN (
      SELECT rowid FROM attendance_simulation_requests WHERE updated_at<?1 LIMIT 1000)`)
      .bind(now - 24 * 60 * 60_000),
  ]);
}
