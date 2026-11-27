import type { BotConfig, Env, Tenant } from '../shared/types';
import { getTenantById, isConfiguredPhoneNumberId } from '../db';
import { businessSetup, workspaceSettingsMissing } from '../shared/business-rules';
import { bookableCatalogServices } from '../catalog/catalog';
import { effectivePlan } from '../billing/plans';
import type { SupportedChannel } from '../channels/channels';
import { parseWorkspaceModules } from './workspace-modules';
import { resolveAttendance, funnelMeeting, isServiceBooking, type ResolvedFunnel } from '../funnels/contract';
import { loadChannelFunnel } from '../funnels/repository';
import type { InstagramAccount } from '../channels/instagram-accounts-repo';

type AttendanceBlocker = 'business_info' | 'funnel' | 'agenda_setup' | 'bookable_offer'
  | 'agenda' | 'catalog_items' | 'closer_professional' | 'whatsapp_connection' | 'instagram_connection';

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

export function commercialAccess(tenant: Tenant, now = Date.now(), channel: SupportedChannel = 'whatsapp', instagram?: InstagramAccount | null, funnel?: ResolvedFunnel | null) {
  const modules = parseWorkspaceModules(tenant);
  const config = tenantConfig(tenant);
  const attendance = resolveAttendance(funnel, modules.agenda);
  const requiresAgenda = attendance.requiresAgenda;
  const requiresCatalog = isServiceBooking(funnel);
  const setup = businessSetup(config);
  const settings_missing = workspaceSettingsMissing(config, modules);
  const hasBookableOffer = !requiresCatalog || bookableCatalogServices(config).length > 0;
  const closerReady = !funnelMeeting(funnel) || funnel?.professional_active === true;
  const connected = channel === 'instagram'
    ? instagram?.status === 'connected' && Boolean(instagram.access_token_enc?.trim())
    : isConfiguredPhoneNumberId(tenant.phone_number_id) && Boolean(tenant.access_token_enc?.trim())
      && !['disconnected', 'error'].includes(tenant.wa_health_status ?? 'unknown');
  const blockers: AttendanceBlocker[] = [];
  if (!funnel) blockers.push('funnel');
  if (!setup.has_business_info) blockers.push('business_info');
  if (requiresAgenda && !modules.agenda) blockers.push('agenda_setup');
  if (!hasBookableOffer) blockers.push('bookable_offer');
  if (funnel?.catalog_ready === false) blockers.push('catalog_items');
  if (requiresAgenda && modules.agenda && !hasPreparedAgenda(tenant)) blockers.push('agenda');
  if (!closerReady) blockers.push('closer_professional');
  const can_simulate = blockers.length === 0;
  const readiness = {
    training: Boolean(funnel) && setup.has_business_info && hasBookableOffer && closerReady && funnel?.catalog_ready !== false,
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
    can_simulate,
    can_operate: active && enabled && ready,
    ready,
    can_prepare: active,
    can_read_history: active,
    readiness,
    funnel: funnel ?? null,
    requires_catalog: requiresCatalog,
    requires_agenda: requiresAgenda,
    blockers,
    modules,
    team_structure: config.team_structure ?? null,
    settings_missing,
    schedule_mode: tenant.schedule_mode ?? null,
  };
}

export async function canStillOperate(env: Env, tenantId: string, requiresAgenda = false) {
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) return false;
  const access = await loadCommercialAccess(env.DB, tenant);
  return access.can_operate && (!requiresAgenda || (access.modules.agenda && hasPreparedAgenda(tenant)));
}

export async function loadCommercialAccess(db: D1Database, tenant: Tenant, channel: SupportedChannel = 'whatsapp', instagram?: InstagramAccount | null) {
  const funnel = await loadChannelFunnel(db, tenant.id, tenantConfig(tenant), channel);
  return commercialAccess(tenant, Date.now(), channel, instagram, funnel);
}
