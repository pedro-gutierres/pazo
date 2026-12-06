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
import { validateEffectiveRule } from '../rules';
import {
  expectFields,
  inputObject,
  RuleInputError,
  validRuleName,
  validateRuleBehavior,
  validateRuleDefinition,
} from '../rules';
import type { ResolvedRule } from '../rules';
import { findRule, qualificationSteps, ruleReference } from '../rules';
import { loadBusinessAttendance } from './attendance-loader';
import { businessAttendanceId } from '../shared/vertical-contract';
import { askContactSimulation } from './simulation-ai';
import type { ResolveRegisteredAttendance } from './reply-engine';
import { redactAssistantText } from './text';
import { prepareSimulationMedia, readSimulationInput } from './simulation-upload';
import {
  completeSimulationRequest,
  failSimulationRequest,
  findSimulationRequest,
  purgeExpiredSimulationData,
  reserveSimulationRequest,
} from './simulation-repo';
import type { Env, Tenant } from '../shared/types';
import { logError, logWarn } from '../shared/log';

export { purgeExpiredSimulationData };

type SimulationBusiness = { tenant: Tenant; user: { id: number }; canManageWorkspace: boolean };

export async function handleAttendanceSimulation(
  request: Request,
  env: Env,
  business: SimulationBusiness,
  resolveRegistered?: ResolveRegisteredAttendance,
) {
  if (!business.canManageWorkspace)
    return assistantResponse({ error: 'Acesso permitido apenas ao administrador.' }, 403);
  if (request.method !== 'POST') return assistantResponse({ error: 'Método não permitido.' }, 405);
  try {
    return await simulateAttendance(request, env, business, resolveRegistered);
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
  resolveRegistered?: ResolveRegisteredAttendance,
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
  if (
    tenant.vertical !== 'consultive' &&
    (body.draftRule !== undefined ||
      (body.ruleId !== undefined && body.ruleId !== businessAttendanceId))
  )
    return assistantResponse({ error: 'Abra Ativação para testar as ofertas atuais.' }, 409);
  let rule: ResolvedRule | null;
  if (body.draftRule !== undefined) {
    let field = 'draftRule';
    try {
      const draft = inputObject(body.draftRule, 'Rascunho');
      expectFields(draft, ['name', 'steps', 'behavior']);
      field = 'name';
      const name = validRuleName(draft.name);
      field = 'steps';
      const definition = validateRuleDefinition(draft.steps);
      if (!qualificationSteps(definition))
        throw new RuleInputError('Inclua as perguntas de qualificação da regra.');
      field = 'behavior';
      const behavior = validateRuleBehavior(draft.behavior);
      rule = {
        steps: definition.steps,
        behavior,
        name,
        id: 'draft',
        updated_at: '',
        professional_active: false,
      };
      field = 'steps';
      await validateEffectiveRule(env.DB, tenant, rule);
    } catch (error) {
      if (!(error instanceof RuleInputError)) throw error;
      return assistantResponse(
        { error: error.message, fieldErrors: { [field]: error.message } },
        400,
      );
    }
  } else if (body.ruleId === businessAttendanceId || body.ruleId === undefined) {
    rule = await loadBusinessAttendance(env.DB, tenant);
    if (!rule) return assistantResponse({ error: 'Escolha as ofertas antes de testar.' }, 409);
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
        tenant.business_profile,
        tenant.catalog_snapshot,
        tenant.channels_snapshot,
        tenant.attendance_settings_snapshot,
        tenant.attendance_selection_snapshot,
        tenant.active_people_count,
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
  const existing = await findSimulationRequest(db, ...key);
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
    const reserved = await reserveSimulationRequest(db, {
      tenantId: tenant.id,
      userId: user.id,
      requestId,
      hasExisting: Boolean(existing),
      payloadHash: hash,
      lease,
      leaseUntil,
      now,
    });
    if (!reserved) return assistantRequestPending();
  } catch (error) {
    const reason = String(error);
    if (reason.includes('SIMULATION_BUSY')) {
      return (await findSimulationRequest(db, ...key))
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
        ? await findSimulationRequest(db, tenant.id, user.id, previousRequestId)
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
      resolveRegistered,
    );
    if (!simulation.reply) throw new Error('SIMULATION_EMPTY_REPLY');
    const { state: nextState, ...output } = simulation;
    const result = {
      ...output,
      userContext: userContext.slice(0, MAX_ASSISTANT_MESSAGE_LENGTH),
      transcript: media.transcript,
    };
    const updated = await completeSimulationRequest(db, {
      tenantId: tenant.id,
      userId: user.id,
      requestId,
      lease,
      updatedAt: Date.now(),
      replyJson: JSON.stringify({ result, scope, state: nextState }),
    });
    if (updated) return assistantResponse(result);
  } catch (error) {
    await failSimulationRequest(db, ...key, lease);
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
  await failSimulationRequest(db, ...key, lease);
  return assistantResponse(
    {
      error: 'A conversa mudou. Abra a conversa atual e tente novamente.',
      code: 'SUPPORT_THREAD_CHANGED',
    },
    409,
  );
}
