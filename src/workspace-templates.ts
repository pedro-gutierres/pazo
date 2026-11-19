import { authenticateAccount, authorizeWorkspace } from './api-auth';
import { tenantConfig } from './access';
import { BUSINESS_FIELDS, CHANNEL_FIELDS } from './channel-config';
import { jsonResponse } from './http';
import { isSuperAdminAuthorized } from './auth';
import { parseWorkspaceModules, type BusinessNiche } from './workspace-modules';
import type { BotConfig, ChannelAttendanceConfig, Env, Tenant } from './types';

type Template = {
  id: string;
  name: string;
  description: string | null;
  business_niche: BusinessNiche;
  modules_json: string;
  bot_config_json: string;
  created_at: string;
};

const localBusinessFields = [
  'clinic_name', 'doctor_name', 'doctor_cro', 'address', 'parking', 'hours', 'schedule_days',
  'holiday_service', 'emergency_contact',
] as const;
const localChannelFields = ['conversion_url', 'voice_id'] as const;
const localBusiness = new Set<string>(localBusinessFields);
const localChannel = new Set<string>(localChannelFields);

function pick(source: object, keys: readonly string[]) {
  return Object.fromEntries(Object.entries(source).filter(([key]) => keys.includes(key)));
}

function channelEntries(cfg: Partial<BotConfig>) {
  return Object.entries(cfg.channels || {}).filter(([channel, settings]) =>
    /^[a-z][a-z0-9_-]*$/.test(channel) && settings && typeof settings === 'object' && !Array.isArray(settings));
}

function snapshot(config: BotConfig): Partial<BotConfig> {
  const business = pick(config, BUSINESS_FIELDS.filter(key => !localBusiness.has(key)));
  // Service data is portable. Keep the documented shape even if old rows contain extra properties.
  for (const key of ['procedure_items','custom_procedures'] as const) {
    if (Array.isArray(business[key])) {
      business[key] = business[key].filter(item => item && typeof item === 'object').map(item =>
        pick(item, ['name','category','duration','price','note','checked']));
    }
  }
  if (business.initial_consultation && typeof business.initial_consultation === 'object') {
    business.initial_consultation = pick(business.initial_consultation, ['duration','price','details']);
  }
  return {
    ...business,
    channels: Object.fromEntries(channelEntries(config).map(([channel, settings]) =>
      [channel, pick(settings!, CHANNEL_FIELDS.filter(key => !localChannel.has(key)))])),
  };
}

export function templateConfig(template: Template, name: string, destination?: BotConfig): BotConfig {
  const portable = snapshot(JSON.parse(template.bot_config_json));
  const channels: Record<string, ChannelAttendanceConfig> = Object.fromEntries(channelEntries(portable).map(([channel, settings]) => [channel, settings!]));
  if (destination) {
    for (const [channel, settings] of channelEntries(destination)) {
      const local = pick(settings!, localChannelFields);
      if (Object.keys(local).length) channels[channel] = { ...channels[channel], ...local };
    }
  }
  return { ...portable, ...pick(destination || {}, localBusinessFields), channels, clinic_name: name };
}

function templateSummary(template: Omit<Template, 'bot_config_json'>) {
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    businessNiche: template.business_niche,
    modules: parseWorkspaceModules(template),
    createdAt: template.created_at,
  };
}

export function getWorkspaceTemplate(db: D1Database, userId: number, id: string) {
  return db.prepare('SELECT * FROM workspace_templates WHERE owner_user_id=?1 AND id=?2')
    .bind(userId, id).first<Template>();
}

export async function applyWorkspaceTemplate(env: Env, tenant: Tenant, userId: number, request: Request) {
  const input = await request.json() as { templateId?: unknown } | null;
  if (typeof input?.templateId !== 'string' || !input.templateId) return jsonResponse({ error: 'Informe o template.' }, 400);
  const template = await getWorkspaceTemplate(env.DB, userId, input.templateId);
  if (!template) return jsonResponse({ error: 'Template não encontrado.' }, 404);
  const modules = parseWorkspaceModules(template);
  const result = await env.DB.prepare(`UPDATE tenants SET bot_config=?1,business_niche=?2,modules_json=?3,
      operational_enabled=0,agenda_ready_at=NULL
    WHERE id=?4 AND active=1 AND bot_config IS ?5 AND modules_json IS ?6
      AND EXISTS (SELECT 1 FROM workspace_templates WHERE id=?7 AND owner_user_id=?8)
      AND (owner_user_id=?8 OR EXISTS (SELECT 1 FROM workspace_members
        WHERE workspace_id=?4 AND user_id=?8 AND role IN ('owner','admin')))`)
    .bind(JSON.stringify(templateConfig(template, tenant.name, tenantConfig(tenant))), template.business_niche,
      JSON.stringify(modules), tenant.id, tenant.bot_config, tenant.modules_json ?? null, template.id, userId).run();
  if (!result.meta.changes) return jsonResponse({ error: 'O negócio mudou. Atualize e tente novamente.' }, 409);
  return jsonResponse({ success: true });
}

export async function handleTemplateRoutes(request: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (path !== '/api/templates' && !path.startsWith('/api/templates/')) return null;
  const account = await authenticateAccount(request, env);
  if ('response' in account) return account.response;
  const user = account.user;
  if (isSuperAdminAuthorized(user.email, user.role, env)) return jsonResponse({ error: 'Acesso exclusivo à administração da plataforma.' }, 403);

  if (path === '/api/templates' && request.method === 'GET') {
    const { results } = await env.DB.prepare(`SELECT id,name,description,business_niche,modules_json,created_at
      FROM workspace_templates WHERE owner_user_id=?1 ORDER BY created_at DESC,id`)
      .bind(user.id).all<Omit<Template, 'bot_config_json'>>();
    return jsonResponse({ templates: results.map(templateSummary) }, 200, { 'Cache-Control': 'no-store' });
  }
  if (path === '/api/templates' && request.method === 'POST') {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body.sourceWorkspaceSlug !== 'string' || !body.sourceWorkspaceSlug.trim()
      || typeof body.name !== 'string' || !body.name.trim() || body.name.length > 120
      || (body.description != null && (typeof body.description !== 'string' || body.description.length > 500))) {
      return jsonResponse({ error: 'Informe negócio, nome (até 120 caracteres) e descrição opcional (até 500).' }, 400);
    }
    const source = await authorizeWorkspace(env.DB, body.sourceWorkspaceSlug, user.id);
    if ('response' in source) return source.response;
    if (!source.canManageWorkspace) return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    const template: Template = {
      id: crypto.randomUUID(), name: body.name.trim(), description: body.description?.trim() || null,
      business_niche: source.tenant.business_niche || 'general',
      modules_json: JSON.stringify(parseWorkspaceModules(source.tenant)),
      bot_config_json: JSON.stringify(snapshot(tenantConfig(source.tenant))), created_at: new Date().toISOString(),
    };
    await env.DB.prepare(`INSERT INTO workspace_templates
        (id,owner_user_id,name,description,business_niche,modules_json,bot_config_json,created_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8)`)
      .bind(template.id, user.id, template.name, template.description, template.business_niche,
        template.modules_json, template.bot_config_json, template.created_at).run();
    return jsonResponse({ template: templateSummary(template) }, 201);
  }
  const match = /^\/api\/templates\/([a-zA-Z0-9-]+)$/.exec(path);
  if (match && request.method === 'DELETE') {
    const result = await env.DB.prepare('DELETE FROM workspace_templates WHERE owner_user_id=?1 AND id=?2')
      .bind(user.id, match[1]).run();
    if (!result.meta.changes) return jsonResponse({ error: 'Template não encontrado.' }, 404);
    return jsonResponse({ success: true });
  }
  return jsonResponse({ error: 'Rota não encontrada.' }, 404);
}
