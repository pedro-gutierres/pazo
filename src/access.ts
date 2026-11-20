import type { BotConfig, Env, Tenant } from './types';
import { getTenantById, isConfiguredPhoneNumberId } from './db';
import { bookableOffers, businessSetup } from './business-rules';
import { effectivePlan } from './plans';
import { resolveAttendance } from './channel-config';
import type { SupportedChannel } from './channels';
import { parseWorkspaceModules } from './workspace-modules';
import type { InstagramAccount } from './repositories/instagram-accounts';

type AttendanceBlocker = 'first_offer' | 'business_info' | 'objective' | 'agenda_setup' | 'bookable_offer'
  | 'agenda' | 'purchase_link' | 'whatsapp_connection' | 'instagram_connection';

function hasPreparedAgenda(tenant: Tenant) {
  return Boolean(tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request');
}

export function tenantConfig(tenant: Tenant): BotConfig {
  try {
    const config: unknown = JSON.parse(tenant.bot_config || '{}');
    if (config && typeof config === 'object' && !Array.isArray(config)) return config as BotConfig;
  } catch {}
  return { clinic_name: '' };
}

export function commercialAccess(tenant: Tenant, now = Date.now(), channel: SupportedChannel = 'whatsapp', instagram?: InstagramAccount | null) {
  const modules = parseWorkspaceModules(tenant);
  const config = tenantConfig(tenant);
  const attendance = resolveAttendance(config, channel, modules.agenda);
  const requiresAgenda = attendance.objective === 'schedule';
  const setup = businessSetup(config);
  const hasBookableOffer = !requiresAgenda || bookableOffers(config).length > 0;
  const objectiveConfigured = config.channels?.[channel]?.objective === attendance.objective;
  const connected = channel === 'instagram'
    ? instagram?.status === 'connected' && Boolean(instagram.access_token_enc?.trim())
    : isConfiguredPhoneNumberId(tenant.phone_number_id) && Boolean(tenant.access_token_enc?.trim())
      && !['disconnected', 'error'].includes(tenant.wa_health_status ?? 'unknown');
  const blockers: AttendanceBlocker[] = [];
  if (!setup.has_offer) blockers.push('first_offer');
  if (!setup.has_business_info) blockers.push('business_info');
  if (!objectiveConfigured) blockers.push('objective');
  if (requiresAgenda && !modules.agenda) blockers.push('agenda_setup');
  if (!hasBookableOffer) blockers.push('bookable_offer');
  if (requiresAgenda && modules.agenda && !hasPreparedAgenda(tenant)) blockers.push('agenda');
  if (attendance.objective === 'sell_link' && !attendance.conversion_url) blockers.push('purchase_link');
  const can_simulate = blockers.length === 0;
  const readiness = {
    training: setup.has_offer && setup.has_business_info && hasBookableOffer,
    conversion: attendance.objective === 'sell_link' ? Boolean(attendance.conversion_url) : undefined,
    whatsapp: channel === 'whatsapp' && connected && Boolean(tenant.whatsapp_diagnosed_at),
    agenda: !requiresAgenda || (modules.agenda && hasPreparedAgenda(tenant)),
  };
  if (channel === 'instagram' ? !connected : !readiness.whatsapp) {
    blockers.push(channel === 'instagram' ? 'instagram_connection' : 'whatsapp_connection');
  }
  const ready = blockers.length === 0;
  const active = tenant.active === 1;
  const enabled = channel === 'instagram' ? instagram?.ai_enabled === 1 && instagram.status === 'connected' : tenant.whatsapp_ai_enabled === 1;
  const plan = effectivePlan(tenant, now);
  return {
    plan,
    status: plan === 'free' ? 'free' : 'active',
    enabled,
    connected,
    setup,
    objective_configured: objectiveConfigured,
    can_simulate,
    can_operate: active && enabled && ready,
    ready,
    can_prepare: active,
    can_read_history: active,
    readiness,
    objective: attendance.objective,
    requires_agenda: requiresAgenda,
    blockers,
    modules,
    schedule_mode: tenant.schedule_mode ?? null,
  };
}

export async function canStillOperate(env: Env, tenantId: string, requiresAgenda = false) {
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) return false;
  const access = commercialAccess(tenant);
  return access.can_operate && (!requiresAgenda || (access.modules.agenda && hasPreparedAgenda(tenant)));
}
