import { jsonResponse } from '../shared/http';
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
  booleanInput,
  object,
  readInput,
  replaceLostReasons,
  replaceStages,
  requiredText,
  type Actor,
  type Input,
} from '../crm';
import { followupRules } from '../crm/followup-repo';
import { conversionKey, validReais } from '../crm/tracking-repo';
import type { Env, Tenant } from '../shared/types';
import { parseWorkspaceModules } from '../account/workspace-modules';

function failure(error: unknown) {
  if (error instanceof CrmInputError) return jsonResponse({ error: error.message }, error.status);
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
  console.error('[CRM_FOLLOWUP_API] Não foi possível concluir a operação.');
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

function mapping(value: unknown) {
  if (!Array.isArray(value) || value.length > 30)
    throw new CrmInputError('Mapeamento de variáveis inválido.');
  return value.map((entry): TemplateVariable => {
    const item = object(entry);
    if (
      (item.component !== 'header' && item.component !== 'body') ||
      typeof item.position !== 'number' ||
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
  value: unknown,
  position: number,
  tenant: Tenant,
  open: Set<string>,
): FollowupRule {
  const item = object(value);
  const enabled = +booleanInput(item.enabled ?? true, 'Estado do passo');
  const delay = item.delay_minutes;
  if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 1 || delay > 43_200)
    throw new CrmInputError('Escolha um tempo de espera entre 1 minuto e 30 dias.');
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
  if (
    !Array.isArray(weekdays) ||
    !weekdays.length ||
    weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
  ) {
    throw new CrmInputError('Escolha os dias de envio.');
  }
  const start = timeOfDay(item.active_hours_start ?? '09:00', 'Horário inicial');
  const end = timeOfDay(item.active_hours_end ?? '18:00', 'Horário final');
  if (start >= end)
    throw new CrmInputError('O horário final precisa ser posterior ao inicial, no mesmo dia.');
  const stageIds = item.allowed_stage_ids ?? [];
  if (
    !Array.isArray(stageIds) ||
    stageIds.length > 30 ||
    stageIds.some((id) => typeof id !== 'string' || !open.has(id))
  ) {
    throw new CrmInputError('Selecione estágios abertos do workspace.');
  }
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
  const input = await readInput(request);
  if (!Array.isArray(input.steps) || input.steps.length > 5)
    throw new CrmInputError('Informe até cinco passos de follow-up.');
  const open = new Set(
    (await crmStages(env.DB, tenant.id))
      .filter((stage) => stage.kind === 'open')
      .map((stage) => stage.id),
  );
  const rules = input.steps.map((value, position) => validateRule(value, position, tenant, open));
  if (rules.some((rule) => rule.message_mode === 'meta_template')) {
    const token = await connectedFollowupToken(tenant, env);
    const templates = await listMetaTemplates(env, tenant.waba_id!, token);
    for (const step of rules.filter((rule) => rule.message_mode === 'meta_template')) {
      const template = templates.find(
        (item) => item.name === step.template_name && item.language === step.template_language,
      );
      if (!templateMatches(template, JSON.parse(step.template_params_json)))
        throw new CrmInputError('Selecione um modelo aprovado e preencha todas as variáveis.');
    }
  }
  const layout = (items: FollowupRule[]) =>
    JSON.stringify(
      items.map(({ id: _, ...rule }) =>
        Object.fromEntries(Object.entries(rule).sort(([a], [b]) => a.localeCompare(b))),
      ),
    );
  const previous = await followupRules(env.DB, tenant.id);
  if (layout(previous) === layout(rules)) return jsonResponse(await followupConfig(env, tenant));

  const db = env.DB;
  const allowed = [
    ...new Set(rules.flatMap((rule) => JSON.parse(rule.allowed_stage_ids_json) as string[])),
  ];
  const statements = [
    db
      .prepare(`INSERT INTO crm_assert(ok) SELECT EXISTS(SELECT 1 FROM tenants WHERE id=?1 AND active=1 AND waba_id IS ?2
      AND coalesce(json_extract(modules_json,'$.followup'),0)=1)
      AND NOT EXISTS(SELECT 1 FROM json_each(?3) WHERE value NOT IN (SELECT id FROM crm_stages WHERE tenant_id=?1 AND kind='open'))
      AND coalesce((SELECT json_group_array(id) FROM (SELECT id FROM followup_rules WHERE tenant_id=?1 ORDER BY position)),'[]')=?4`)
      .bind(
        tenant.id,
        tenant.waba_id,
        JSON.stringify(allowed),
        JSON.stringify(previous.map((rule) => rule.id)),
      ),
    db
      .prepare(`UPDATE followup_jobs SET status=CASE WHEN sending_at IS NULL THEN 'canceled' ELSE status END,
      stop_after_send=1,cancel_reason='configuration_changed',updated_at=?2 WHERE tenant_id=?1 AND status IN ('pending','processing')`)
      .bind(tenant.id, Date.now()),
    db.prepare('DELETE FROM followup_rules WHERE tenant_id=?1').bind(tenant.id),
    ...rules.map((rule) =>
      db
        .prepare(`INSERT INTO followup_rules(id,tenant_id,position,enabled,delay_minutes,window_mode,message_mode,
      message_body,template_name,template_language,template_waba_id,template_params_json,allowed_stage_ids_json,active_hours_start,
      active_hours_end,active_days_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)`)
        .bind(
          rule.id,
          tenant.id,
          rule.position,
          rule.enabled,
          rule.delay_minutes,
          rule.window_mode,
          rule.message_mode,
          rule.message_body,
          rule.template_name,
          rule.template_language,
          rule.template_waba_id,
          rule.template_params_json,
          rule.allowed_stage_ids_json,
          rule.active_hours_start,
          rule.active_hours_end,
          rule.active_days_json,
        ),
    ),
  ];
  await db.batch(statements);
  return jsonResponse(await followupConfig(env, tenant));
}

async function followupAudit(db: D1Database, tenantId: string) {
  const query = `SELECT j.id,j.conversation_id,j.step_position,j.scheduled_for,j.next_attempt_at,j.status,j.cancel_reason,j.attempts,j.last_error,
    j.sent_message_id,j.updated_at,c.contact_name FROM followup_jobs j JOIN conversations c ON c.id=j.conversation_id AND c.tenant_id=j.tenant_id
    WHERE j.tenant_id=?1`;
  const [upcoming, recent] = await Promise.all([
    db
      .prepare(
        query +
          " AND j.status IN ('pending','processing') ORDER BY j.next_attempt_at,j.id LIMIT 30",
      )
      .bind(tenantId)
      .all(),
    db
      .prepare(
        query +
          " AND j.status IN ('sent','failed','canceled') ORDER BY j.updated_at DESC,j.id LIMIT 30",
      )
      .bind(tenantId)
      .all(),
  ]);
  return { upcoming: upcoming.results, recent: recent.results };
}

export async function workspaceCrmRoutes(
  request: Request,
  env: Env,
  url: URL,
  tenant: Tenant,
  canManage: boolean,
) {
  const path = url.pathname;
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
    return jsonResponse({ error: 'Acesso exclusivo à administração do workspace.' }, 403);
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
      return jsonResponse(await replaceStages(env.DB, tenant.id, await readInput(request)));
    if (path === crm[2] && request.method === 'PUT')
      return jsonResponse({
        lost_reasons: await replaceLostReasons(
          env.DB,
          tenant.id,
          (await readInput(request)).lost_reasons,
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
    const body: Input = await readInput(request);
    const recordSale = 'record_sale' in body && booleanInput(body.record_sale, 'Registro de venda');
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
