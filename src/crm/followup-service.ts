import { listConnectedWhatsAppAccounts } from '../channels';
import type { FollowupConfigInput, FollowupStepInput } from './crm-contract';
import { crmStages, CrmInputError, requiredText, type StageKind } from './crm-repo';
import type { FollowupRule, TemplateVariable } from './followup-contract';
import { followupAudit, followupRules, replaceFollowupRules } from './followup-repo';
import {
  connectedFollowupToken,
  FollowupProviderError,
  listMetaTemplates,
  templateMatches,
} from './followup-whatsapp';
import type { Env, Tenant, WhatsAppAccount } from '../shared/types';

function timeOfDay(value: unknown, label: string) {
  const time = requiredText(value, 5, label);
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new CrmInputError(label + ' inválido.');
  return time;
}

function mapTemplateVariables(value: NonNullable<FollowupStepInput['template_params']>) {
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

function validateFollowupRule(
  item: FollowupStepInput,
  position: number,
  wabaId: string | null,
  stages: ReadonlyMap<string, StageKind>,
): FollowupRule {
  const enabled = +(item.enabled ?? true);
  const delay = item.delay_minutes;
  if (delay === undefined || !Number.isInteger(delay) || delay < 1 || delay > 43_200) {
    throw new CrmInputError('Escolha um atraso de 1 a 43.200 minutos.');
  }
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
  if (start >= end) {
    throw new CrmInputError('O horário final precisa ser posterior ao inicial, no mesmo dia.');
  }
  const stageIds = item.allowed_stage_ids ?? [];
  if (stageIds.length > 30 || stageIds.some((id) => !id.trim())) {
    throw new CrmInputError('Selecione estágios abertos do negócio.');
  }
  if (stageIds.some((id) => !stages.has(id))) {
    throw new CrmInputError('Estágio não encontrado.', 404);
  }
  if (stageIds.some((id) => stages.get(id) !== 'open')) {
    throw new CrmInputError('Selecione estágios abertos do negócio.');
  }
  const template = messageMode === 'meta_template';
  const message = template
    ? null
    : requiredText(
        item.message_body,
        messageMode === 'fixed' ? 1000 : 400,
        messageMode === 'fixed' ? 'Texto' : 'Instrução',
      );
  if (messageMode === 'fixed' && message?.replace(/\{\{(?:nome|negocio)\}\}/g, '').includes('{{')) {
    throw new CrmInputError('Use apenas {{nome}} e {{negocio}}.');
  }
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
    template_waba_id: template ? wabaId : null,
    template_params_json: JSON.stringify(
      template ? mapTemplateVariables(item.template_params ?? []) : [],
    ),
    allowed_stage_ids_json: JSON.stringify([...new Set(stageIds)].sort()),
    active_hours_start: start,
    active_hours_end: end,
    active_days_json: JSON.stringify([...new Set(weekdays)].sort()),
  };
}

function publicFollowupRule(rule: FollowupRule) {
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

function canonicalRuleLayout(items: FollowupRule[]) {
  return JSON.stringify(
    items.map(({ id: _, ...rule }) =>
      Object.fromEntries(Object.entries(rule).sort(([a], [b]) => a.localeCompare(b))),
    ),
  );
}

export async function getFollowupConfig(db: D1Database, tenantId: string) {
  const [rules, stages] = await Promise.all([followupRules(db, tenantId), crmStages(db, tenantId)]);
  return {
    steps: rules.map(publicFollowupRule),
    stages: stages.filter((stage) => stage.kind === 'open'),
  };
}

async function resolveFollowupWhatsAppAccount(
  db: D1Database,
  tenantId: string,
  channelAccountId?: number,
): Promise<WhatsAppAccount | null> {
  const accounts = await listConnectedWhatsAppAccounts(db, tenantId);
  if (channelAccountId !== undefined) {
    return accounts.find((item) => item.account_id === channelAccountId) ?? null;
  }
  const withWaba = accounts.filter((item) => item.waba_id);
  const wabas = new Set(withWaba.map((item) => item.waba_id));
  if (wabas.size > 1) {
    throw new CrmInputError(
      'Escolha o WhatsApp para consultar e validar modelos aprovados fora da janela de 24h.',
    );
  }
  return withWaba[0] ?? accounts[0] ?? null;
}

export async function saveFollowupConfig(env: Env, tenant: Tenant, input: FollowupConfigInput) {
  if (!input.steps || input.steps.length > 5) {
    throw new CrmInputError('Informe até cinco passos de follow-up.');
  }
  const [stages, previous] = await Promise.all([
    crmStages(env.DB, tenant.id),
    followupRules(env.DB, tenant.id),
  ]);
  const stageKinds = new Map(stages.map(({ id, kind }) => [id, kind]));
  const savedIds = new Set(previous.map(({ id }) => id));
  const needsTemplate = input.steps.some((item) => item.message_mode === 'meta_template');
  const account = needsTemplate
    ? await resolveFollowupWhatsAppAccount(env.DB, tenant.id, input.channel_account_id)
    : null;
  const wabaId = account?.waba_id ?? null;
  const rules = input.steps.map((item, position) => {
    if (item.id !== undefined && !savedIds.has(requiredText(item.id, 100, 'ID do passo'))) {
      throw new CrmInputError('Passo de follow-up não encontrado.', 404);
    }
    return validateFollowupRule(item, position, wabaId, stageKinds);
  });
  if (needsTemplate) {
    const token = await connectedFollowupToken(account, env);
    if (!wabaId) {
      throw new CrmInputError('Selecione um template aprovado e mapeie todas as variáveis.');
    }
    const templates = await listMetaTemplates(env, wabaId, token);
    for (const step of rules.filter((rule) => rule.message_mode === 'meta_template')) {
      const template = templates.find(
        (item) => item.name === step.template_name && item.language === step.template_language,
      );
      if (!templateMatches(template, JSON.parse(step.template_params_json))) {
        throw new CrmInputError('Selecione um template aprovado e mapeie todas as variáveis.');
      }
    }
  }
  if (canonicalRuleLayout(previous) === canonicalRuleLayout(rules)) {
    return getFollowupConfig(env.DB, tenant.id);
  }
  await replaceFollowupRules(env.DB, { id: tenant.id, waba_id: wabaId }, previous, rules);
  return getFollowupConfig(env.DB, tenant.id);
}

export async function listFollowupTemplates(env: Env, tenant: Tenant, channelAccountId?: number) {
  const accounts = await listConnectedWhatsAppAccounts(env.DB, tenant.id);
  if (channelAccountId !== undefined) {
    const selected = accounts.find((item) => item.account_id === channelAccountId) ?? null;
    const token = await connectedFollowupToken(selected, env);
    return { templates: await listMetaTemplates(env, selected?.waba_id ?? '', token) };
  }
  const byWaba = new Map<string, WhatsAppAccount>();
  for (const item of accounts) {
    if (item.waba_id && !byWaba.has(item.waba_id)) byWaba.set(item.waba_id, item);
  }
  if (!byWaba.size) {
    throw new FollowupProviderError(
      'whatsapp_not_connected',
      'terminal',
      'Conecte uma conta do WhatsApp com acesso aos modelos aprovados.',
    );
  }
  const seen = new Set<string>();
  const templates: Awaited<ReturnType<typeof listMetaTemplates>> = [];
  for (const [wabaId, item] of byWaba) {
    const token = await connectedFollowupToken(item, env);
    for (const template of await listMetaTemplates(env, wabaId, token)) {
      const key = `${template.name}:${template.language}`;
      if (seen.has(key)) continue;
      seen.add(key);
      templates.push(template);
    }
  }
  return { templates };
}

export function getFollowupJobs(db: D1Database, tenantId: string) {
  return followupAudit(db, tenantId);
}
