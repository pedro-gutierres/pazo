import {
  ASSISTANT_REQUEST_LEASE_MS,
  MAX_ASSISTANT_MESSAGE_LENGTH,
  assistantDigest,
  assistantError,
  assistantRequestMismatch,
  assistantRequestPending,
  assistantTemporarilyLimited,
  assistantUnavailable,
  isAssistantRequestId,
} from '../../shared/assistant-http';
import { isSupportedChannel } from '../../channels';
import { ClaudeRequestError, type ChatTurn } from '../../shared/claude';
import { AppError } from '../../shared/errors';
import { validateEffectiveRule } from '../../rules';
import {
  expectFields,
  inputObject,
  RuleInputError,
  validRuleName,
  validateRuleBehavior,
  validateRuleDefinition,
} from '../../rules';
import type { ResolvedRule } from '../../rules';
import { findRule, qualificationSteps, ruleReference } from '../../rules';
import { loadBusinessAttendance } from '../profiles/attendance-loader';
import { businessAttendanceId, verticalUsesChannelRules } from '../../shared/vertical-contract';
import { askContactSimulation, type SimulationHooks } from './simulation-ai';
import { redactAssistantText } from '../engine/text';
import { prepareSimulationMedia, type SimulationFile } from './simulation-upload';
import {
  completeSimulationRequest,
  failSimulationRequest,
  findSimulationRequest,
  purgeExpiredSimulationData,
  reserveSimulationRequest,
} from './simulation-repo';
import type { Env, Tenant } from '../../shared/types';
import { logWarn } from '../../shared/log';

export { purgeExpiredSimulationData };

export type SimulationBusiness = {
  tenant: Tenant;
  user: { id: number };
  canManageWorkspace: boolean;
};

export async function runAttendanceSimulation(
  env: Env,
  { tenant, user }: SimulationBusiness,
  input: { body: Record<string, unknown>; file: SimulationFile | null },
  hooks: SimulationHooks = {},
): Promise<unknown> {
  const { body, file } = input;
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
    throw assistantError(400, 'Envie uma mensagem válida com até 2.000 caracteres.');
  }
  const channel = body.channel;
  if (typeof channel !== 'string' || !isSupportedChannel(channel)) {
    throw assistantError(400, 'Canal indisponível para simulação.');
  }
  const rawAttendanceId = body.attendanceId;
  const rawChannelAccountId = body.channelAccountId;
  if (
    rawAttendanceId !== undefined &&
    (typeof rawAttendanceId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(rawAttendanceId))
  ) {
    throw assistantError(400, 'Selecione um atendimento válido.');
  }
  if (
    rawChannelAccountId !== undefined &&
    (typeof rawChannelAccountId !== 'number' ||
      !Number.isSafeInteger(rawChannelAccountId) ||
      rawChannelAccountId < 1)
  ) {
    throw assistantError(400, 'Selecione uma conexão válida.');
  }
  const attendanceId = rawAttendanceId as string | undefined;
  const channelAccountId = rawChannelAccountId as number | undefined;
  if (
    !verticalUsesChannelRules(tenant.vertical) &&
    (body.draftRule !== undefined ||
      (body.ruleId !== undefined && body.ruleId !== businessAttendanceId))
  ) {
    throw assistantError(409, 'Abra Atendimento para testar as ofertas atuais.');
  }
  let rule: ResolvedRule | null;
  let resolvedProfileId: string | null = attendanceId ?? null;
  let bindingRevision: number | null = null;
  let resolvedProfileRevision: number | null = null;
  let behaviorOverrides = hooks.behaviorOverrides;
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
      throw assistantError(400, error.message, undefined, {
        fieldErrors: { [field]: error.message },
      });
    }
  } else if (
    (attendanceId !== undefined || channelAccountId !== undefined) &&
    hooks.resolveProfile
  ) {
    const resolved = await hooks.resolveProfile(env.DB, tenant, {
      attendanceId,
      channelAccountId,
      channel,
    });
    resolvedProfileId = resolved.profileId;
    bindingRevision = resolved.bindingRevision ?? null;
    resolvedProfileRevision = resolved.profileRevision;
    behaviorOverrides = resolved.overrides;
    rule = resolved.rule;
    if (!rule) throw assistantError(409, 'Escolha as ofertas antes de testar.');
  } else if (body.ruleId === businessAttendanceId || body.ruleId === undefined) {
    rule = await loadBusinessAttendance(env.DB, tenant);
    if (!rule) throw assistantError(409, 'Escolha as ofertas antes de testar.');
  } else {
    if (typeof body.ruleId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(body.ruleId)) {
      throw assistantError(400, 'Selecione uma regra existente.');
    }
    rule = await findRule(env.DB, tenant.id, body.ruleId);
    if (!rule) throw assistantError(404, 'Regra não encontrada.');
  }
  if (rule.catalog_ready === false) {
    throw assistantError(409, 'Revise os itens do catálogo nesta regra antes de simular.');
  }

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
        resolvedProfileId,
        resolvedProfileRevision,
        bindingRevision,
        channelAccountId ?? null,
        behaviorOverrides ?? null,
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
  if (existing && existing.payload_hash !== hash) throw assistantRequestMismatch();
  if (requestedThread) {
    throw assistantError(
      409,
      'A conversa mudou. Abra a conversa atual e tente novamente.',
      'SUPPORT_THREAD_CHANGED',
    );
  }
  if (existing?.status === 'completed') {
    const cached = JSON.parse(existing.reply ?? '{}');
    return cached.result ?? cached;
  }

  const now = Date.now();
  if (existing?.status === 'pending' && existing.lease_until > now) {
    throw assistantRequestPending();
  }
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
    if (!reserved) throw assistantRequestPending();
  } catch (error) {
    if (error instanceof AppError) throw error;
    const reason = String(error);
    if (reason.includes('SIMULATION_BUSY')) {
      throw (await findSimulationRequest(db, ...key))
        ? assistantRequestPending()
        : assistantTemporarilyLimited(3);
    }
    if (reason.includes('SIMULATION_RATE_LIMIT')) throw assistantTemporarilyLimited(60);
    if (reason.includes('SIMULATION_ACCESS_CHANGED')) {
      throw assistantError(403, 'A sessão ou o acesso mudou.');
    }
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
      [
        ...(previousRequestId && state?.scope !== scope ? [] : history),
        { role: 'user', content: userContext },
      ],
      channel,
      media.attachment,
      rule,
      returningCustomer,
      state?.scope === scope ? state.state : undefined,
      { ...hooks, behaviorOverrides },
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
    if (updated) return result;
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
      throw assistantError(422, message);
    }
    logWarn('SIMULATION_ASSISTANT_UNAVAILABLE', {
      tenant_id: tenant.id,
      channel: 'simulation',
      error,
    });
    throw assistantUnavailable(false);
  }
  await failSimulationRequest(db, ...key, lease);
  throw assistantError(
    409,
    'A conversa mudou. Abra a conversa atual e tente novamente.',
    'SUPPORT_THREAD_CHANGED',
  );
}
