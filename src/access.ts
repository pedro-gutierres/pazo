import type { BotConfig, Env, Tenant } from './types';
import { getTenantById, isConfiguredPhoneNumberId, isCrucialConfigComplete } from './db';
import { effectivePlan } from './plans';
import { resolveAttendance } from './channel-config';
import type { SupportedChannel } from './channels';
import { parseWorkspaceModules } from './workspace-modules';

export function tenantConfig(tenant: Tenant): BotConfig {
  try {
    const config: unknown = JSON.parse(tenant.bot_config || '{}');
    if (config && typeof config === 'object' && !Array.isArray(config)) return config as BotConfig;
  } catch {}
  return { clinic_name: '' };
}

export function commercialAccess(tenant: Tenant, now = Date.now(), channel: SupportedChannel = 'whatsapp', instagramConnected = false) {
  const modules = parseWorkspaceModules(tenant);
  const config = tenantConfig(tenant);
  const attendance = resolveAttendance(config, channel, modules.agenda);
  const readiness = {
    training: isCrucialConfigComplete(config, modules),
    conversion: attendance.objective === 'sell_link' ? Boolean(attendance.conversion_url) : undefined,
    whatsapp: isConfiguredPhoneNumberId(tenant.phone_number_id)
      && Boolean(tenant.access_token_enc && tenant.whatsapp_diagnosed_at),
    agenda: !modules.agenda || Boolean(tenant.agenda_ready_at && tenant.schedule_mode),
  };
  const ready = readiness.training && readiness.agenda && readiness.conversion !== false
    && (channel === 'instagram' ? instagramConnected : readiness.whatsapp);
  const active = tenant.active === 1;
  const enabled = tenant.operational_enabled === 1;
  const plan = effectivePlan(tenant, now);
  return {
    plan,
    status: plan === 'free' ? 'free' : 'active',
    operational_enabled: enabled,
    can_operate: active && enabled && ready,
    ready,
    can_prepare: active,
    can_read_history: active,
    readiness,
    modules,
    businessNiche: tenant.business_niche || 'general',
    schedule_mode: tenant.schedule_mode ?? null,
  };
}

export async function canStillOperate(env: Env, tenantId: string, requiresAgenda = false) {
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) return false;
  const access = commercialAccess(tenant);
  return access.can_operate && (!requiresAgenda || access.modules.agenda);
}
