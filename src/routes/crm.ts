import { jsonResponse, readJsonBody } from '../shared/http';
import {
  conversationCrmBody,
  crmStagesBody,
  followupConfigBody,
  lostReasonsBody,
  paymentClaimBody,
  type FollowupStepInput,
} from '../crm/crm-contract';
import { AppError } from '../shared/errors';
import {
  connectedFollowupToken,
  FollowupProviderError,
  listMetaTemplates,
  templateMatches,
} from '../crm/followup-whatsapp';
import type { FollowupRule, TemplateVariable } from '../crm/followup-contract';
import {
  crmPipeline,
  crmStages,
  CrmInputError,
  editCrmConversation,
  object,
  replaceLostReasons,
  replaceStages,
  requiredText,
  pendingPaymentClaims,
  resolvePaymentClaim,
  type Actor,
  type Input,
  type StageKind,
} from '../crm';
import { startIntegrationDeliveries } from '../crm/integration-deliveries';
import { followupAudit, followupRules, replaceFollowupRules } from '../crm/followup-repo';
import { conversionKey, validReais } from '../crm/tracking-repo';
import type { Env, Tenant } from '../shared/types';
import { parseWorkspaceModules } from '../account/workspace-modules';
import { logError } from '../shared/log';

function failure(error: unknown) {
  if (error instanceof AppError) throw error;
  if (error instanceof FollowupProviderError) {
    return jsonResponse(
      { error: error.message, code: error.code },
      error.disposition === 'retry' ? 502 : 409,
    );
  }
  if (String(error).includes('CRM_EDIT_CONFLICT')) {
    return jsonResponse(
      {
        error:
          'O funil mudou, a conexão foi alterada ou o estágio ocupado exige um destino. Atualize os dados e confira as alterações.',
      },
      409,
    );
  }
  logError('CRM_FOLLOWUP_API_FAILED', { error });
  return jsonResponse({ error: 'Não foi possível concluir a operação.' }, 500);
}

function disabled() {
  return jsonResponse({ error: 'Módulo desativado.', code: 'MODULE_DISABLED' }, 403);
}

function dateFilter(value: string | null, end = false) {
  if (value === null || value === '') return null;
  const date = Date.parse(value + 'T00:00:00-03:00');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date) ||
    new Date(date).toISOString().slice(0, 10) !== value
  ) {
    throw new CrmInputError('Data inválida.');
  }
  return date / 1000 + (end ? 86400 : 0);
}

function timeOfDay(value: unknown, label: string) {
  const time = requiredText(value, 5, label);
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new CrmInputError(label + ' inválido.');
  return time;
}

const crmBodyLimit = 32 * 1024;
const followupBodyLimit = 64 * 1024;

function mapping(value: NonNullable<FollowupStepInput['template_params']>) {
  if (value.length > 30) throw new CrmInputError('Mapeamento de variáveis inválido.');
  return value.map((item): TemplateVariable => {
    if (
      (item.component !== 'header' && item.component !== 'body') ||
      item.position === undefined ||
      !Number.isInteger(item.position) ||
      item.position < 1 ||
      item.position > 30 ||
      (item.source !== 'contact_name' && item.source !== 'business_name' && item.source !== 'fixed')
    ) {
      throw new CrmInputError('Variável de template inválida.');
    }
    return {
      component: item.component,
      position: item.position,
      source: item.source,
      fallback: requiredText(item.fallback, 150, 'Texto alternativo'),
    };
  });
}

function validateRule(
  item: FollowupStepInput,
  position: number,
  tenant: Tenant,
  stages: ReadonlyMap<string, StageKind>,
): FollowupRule {
  const enabled = +(item.enabled ?? true);
  const delay = item.delay_minutes;
  if (delay === undefined || !Number.isInteger(delay) || delay < 1 || delay > 43_200)
    throw new CrmInputError('Escolha um atraso de 1 a 43.200 minutos.');
  const windowMode = item.window_mode;
  const messageMode = item.message_mode;
  if (
    !(
      (windowMode === 'within_24h' &&
        (messageMode === 'fixed' || messageMode === 'ai_contextual')) ||
      (windowMode === 'template_after_24h' && messageMode === 'meta_template')
    )
  ) {
    throw new CrmInputError('Tipo de envio incompatível com a janela.');
  }
  const weekdays = item.active_days ?? [1, 2, 3, 4, 5];
  if (!weekdays.length || weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new CrmInputError('Escolha os dias de envio.');
  }
  const start = timeOfDay(item.active_hours_start ?? '09:00', 'Horário inicial');
  const end = timeOfDay(item.active_hours_end ?? '18:00', 'Horário final');
  if (start >= end)
    throw new CrmInputError('O horário final precisa ser posterior ao inicial, no mesmo dia.');
  const stageIds = item.allowed_stage_ids ?? [];
  if (stageIds.length > 30 || stageIds.some((id) => !id.trim())) {
    throw new CrmInputError('Selecione estágios abertos do negócio.');
  }
  if (stageIds.some((id) => !stages.has(id)))
    throw new CrmInputError('Estágio não encontrado.', 404);
  if (stageIds.some((id) => stages.get(id) !== 'open'))
    throw new CrmInputError('Selecione estágios abertos do negócio.');
  const template = messageMode === 'meta_template';
  const message = template
    ? null
    : requiredText(
        item.message_body,
        messageMode === 'fixed' ? 1000 : 400,
        messageMode === 'fixed' ? 'Texto' : 'Instrução',
      );
  if (messageMode === 'fixed' && message?.replace(/\{\{(?:nome|negocio)\}\}/g, '').includes('{{'))
    throw new CrmInputError('Use apenas {{nome}} e {{negocio}}.');
  return {
    id: crypto.randomUUID(),
    position,
    enabled,
    delay_minutes: delay,
    window_mode: windowMode,
    message_mode: messageMode,
    message_body: message,
    template_name: template ? requiredText(item.template_name, 512, 'Template') : null,
    template_language: template ? requiredText(item.template_language, 20, 'Idioma') : null,
    template_waba_id: template ? tenant.waba_id : null,
    template_params_json: JSON.stringify(template ? mapping(item.template_params ?? []) : []),
    allowed_stage_ids_json: JSON.stringify([...new Set(stageIds)].sort()),
    active_hours_start: start,
    active_hours_end: end,
    active_days_json: JSON.stringify([...new Set(weekdays)].sort()),
  };
}

function publicRule(rule: FollowupRule) {
  const {
    template_params_json,
    allowed_stage_ids_json,
    active_days_json,
    template_waba_id: _,
    ...rest
  } = rule;
  return {
    ...rest,
    enabled: rule.enabled === 1,
    template_params: JSON.parse(template_params_json),
    allowed_stage_ids: JSON.parse(allowed_stage_ids_json),
    active_days: JSON.parse(active_days_json),
  };
}

async function followupConfig(env: Env, tenant: Tenant) {
  const [rules, stages] = await Promise.all([
    followupRules(env.DB, tenant.id),
    crmStages(env.DB, tenant.id),
  ]);
  return { steps: rules.map(publicRule), stages: stages.filter((stage) => stage.kind === 'open') };
}

async function putFollowupConfig(request: Request, env: Env, tenant: Tenant) {
  const input = await readJsonBody(request, followupConfigBody, followupBodyLimit);
  if (!input.steps || input.steps.length > 5)
    throw new CrmInputError('Informe até cinco passos de follow-up.');
  const [stages, previous] = await Promise.all([
    crmStages(env.DB, tenant.id),
    followupRules(env.DB, tenant.id),
  ]);
  const stageKinds = new Map(stages.map(({ id, kind }) => [id, kind]));
  const savedIds = new Set(previous.map(({ id }) => id));
  const rules = input.steps.map((item, position) => {
    if (item.id !== undefined && !savedIds.has(requiredText(item.id, 100, 'ID do passo')))
      throw new CrmInputError('Passo de follow-up não encontrado.', 404);
    return validateRule(item, position, tenant, stageKinds);
  });
  if (rules.some((rule) => rule.message_mode === 'meta_template')) {
    const token = await connectedFollowupToken(tenant, env);
    const templates = await listMetaTemplates(env, tenant.waba_id!, token);
    for (const step of rules.filter((rule) => rule.message_mode === 'meta_template')) {
      const template = templates.find(
        (item) => item.name === step.template_name && item.language === step.template_language,
      );
      if (!templateMatches(template, JSON.parse(step.template_params_json)))
        throw new CrmInputError('Selecione um template aprovado e mapeie todas as variáveis.');
    }
  }
  const layout = (items: FollowupRule[]) =>
    JSON.stringify(
      items.map(({ id: _, ...rule }) =>
        Object.fromEntries(Object.entries(rule).sort(([a], [b]) => a.localeCompare(b))),
      ),
    );
  if (layout(previous) === layout(rules)) return jsonResponse(await followupConfig(env, tenant));

  await replaceFollowupRules(env.DB, tenant, previous, rules);
  return jsonResponse(await followupConfig(env, tenant));
}

export async function workspaceCrmRoutes(
  request: Request,
  env: Env,
  url: URL,
  tenant: Tenant,
  canManage: boolean,
  actor: Actor,
  ctx?: ExecutionContext,
) {
  const path = url.pathname;
  if (path === '/api/workspace/crm/payment-claims')
    return paymentClaimRoutes(request, env, tenant, actor, ctx);
  const crm = [
    '/api/workspace/crm/pipeline',
    '/api/workspace/crm/stages',
    '/api/workspace/crm/lost-reasons',
  ];
  const followup = [
    '/api/workspace/followup/config',
    '/api/workspace/followup/templates',
    '/api/workspace/followup/jobs',
  ];
  const isCrm = crm.includes(path);
  if (!isCrm && !followup.includes(path)) return null;
  if (path !== crm[0] && !canManage)
    return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
  const modules = parseWorkspaceModules(tenant);
  if (isCrm ? !modules.crm : !modules.followup) return disabled();
  try {
    if (path === crm[0] && request.method === 'GET') {
      const p = url.searchParams;
      const page = Number(p.get('page') || '1');
      if (!Number.isInteger(page) || page < 1 || page > 10_000)
        throw new CrmInputError('Página inválida.');
      const source = p.get('source') ?? '';
      if (
        !['', 'meta_ctwa', 'meta_instagram', 'text_rule', 'organic', 'unattributed'].includes(
          source,
        )
      )
        throw new CrmInputError('Origem inválida.');
      const from = dateFilter(p.get('from'));
      const to = dateFilter(p.get('to'), true);
      if (from !== null && to !== null && from >= to) throw new CrmInputError('Período inválido.');
      let kanban: Record<string, number> | undefined;
      if (p.get('view') === 'kanban') {
        let pages: Input;
        try {
          pages = object(JSON.parse(p.get('stage_pages') || '{}'));
        } catch {
          throw new CrmInputError('Páginas do Kanban inválidas.');
        }
        if (
          Object.entries(pages).length > 30 ||
          Object.entries(pages).some(
            ([id, n]) =>
              id.length > 100 ||
              typeof n !== 'number' ||
              !Number.isInteger(n) ||
              n < 1 ||
              n > 10000,
          )
        )
          throw new CrmInputError('Páginas do Kanban inválidas.');
        kanban = pages as Record<string, number>;
      }
      return jsonResponse(
        await crmPipeline(env.DB, tenant.id, {
          search: (p.get('search') ?? '').trim().slice(0, 120),
          tag: (p.get('tag') ?? '').slice(0, 100),
          stage: (p.get('stage') ?? '').slice(0, 100),
          source,
          from,
          to,
          page,
          kanban,
          tracking: modules.tracking,
        }),
      );
    }
    if (path === crm[1] && request.method === 'PUT')
      return jsonResponse(
        await replaceStages(
          env.DB,
          tenant.id,
          await readJsonBody(request, crmStagesBody, crmBodyLimit),
        ),
      );
    if (path === crm[2] && request.method === 'PUT')
      return jsonResponse({
        lost_reasons: await replaceLostReasons(
          env.DB,
          tenant.id,
          (await readJsonBody(request, lostReasonsBody, crmBodyLimit)).lost_reasons,
        ),
      });
    if (path === followup[0] && request.method === 'GET')
      return jsonResponse(await followupConfig(env, tenant));
    if (path === followup[0] && request.method === 'PUT')
      return await putFollowupConfig(request, env, tenant);
    if (path === followup[1] && request.method === 'GET') {
      const token = await connectedFollowupToken(tenant, env);
      return jsonResponse({ templates: await listMetaTemplates(env, tenant.waba_id!, token) });
    }
    if (path === followup[2] && request.method === 'GET')
      return jsonResponse(await followupAudit(env.DB, tenant.id));
    return jsonResponse({ error: 'Método inválido.' }, 405);
  } catch (error) {
    return failure(error);
  }
}

async function paymentClaimRoutes(
  request: Request,
  env: Env,
  tenant: Tenant,
  actor: Actor,
  ctx?: ExecutionContext,
) {
  if (!parseWorkspaceModules(tenant).crm) return disabled();
  try {
    if (request.method === 'GET')
      return jsonResponse({ claims: await pendingPaymentClaims(env.DB, tenant.id) });
    if (request.method !== 'POST') return jsonResponse({ error: 'Método inválido.' }, 405);
    const body = await readJsonBody(request, paymentClaimBody, crmBodyLimit);
    const id = requiredText(body.id, 100, 'Pagamento');
    const confirm = body.confirm;
    if (confirm === undefined) throw new CrmInputError('Confirmação inválido.');
    const hasValue = body.value != null;
    const valueCents = hasValue ? validReais(body.value) : null;
    if (hasValue && valueCents === null)
      throw new CrmInputError('Informe um valor positivo em reais.');
    const result = await resolvePaymentClaim(env.DB, {
      tenantId: tenant.id,
      id,
      confirm,
      actor,
      valueCents,
    });
    if (result.sale) startIntegrationDeliveries(env, ctx, tenant.id);
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    return failure(error);
  }
}

export async function patchConversationCrm(
  request: Request,
  env: Env,
  tenantId: string,
  id: string,
  channel: string,
  actor: Actor,
  modules: { crm: boolean; followup: boolean },
  ctx?: ExecutionContext,
) {
  if (!modules.crm && !modules.followup) return disabled();
  try {
    const body = await readJsonBody(request, conversationCrmBody, crmBodyLimit);
    const recordSale = body.record_sale === true;
    const sale = recordSale
      ? {
          cents: validReais(body.sale_value),
          key: conversionKey(request),
          notes:
            body.sale_notes === undefined || body.sale_notes === ''
              ? ''
              : requiredText(body.sale_notes, 1000, 'Observação da venda'),
        }
      : null;
    if (sale && (!sale.key || sale.cents === null))
      throw new CrmInputError('Informe o valor da venda e uma chave de idempotência.');
    return jsonResponse(
      await editCrmConversation(
        env,
        tenantId,
        id,
        channel,
        actor,
        body,
        modules,
        sale ? { cents: sale.cents!, key: sale.key!, notes: sale.notes } : undefined,
        ctx,
      ),
    );
  } catch (error) {
    return failure(error);
  }
}
