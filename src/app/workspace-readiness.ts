import {
  businessSetup,
  parseWorkspaceModules,
  tenantConfig,
  workspaceSettingsMissing,
} from '../account';
import { loadChannelAttendance } from '../attendance';
import { effectivePlan } from '../billing';
import { bookableCatalogServices } from '../catalog';
import type { InstagramAccount, SupportedChannel } from '../channels';
import { isServiceBooking, resolveAttendance, ruleMeeting, type ResolvedRule } from '../rules';
import type { Env, Tenant } from '../shared/types';
import { getTenantById } from './tenant-repo';

type AttendanceBlocker =
  | 'business_info'
  | 'rule'
  | 'agenda_setup'
  | 'bookable_offer'
  | 'agenda'
  | 'catalog_items'
  | 'closer_professional'
  | 'whatsapp_connection'
  | 'instagram_connection';

function hasPreparedAgenda(tenant: Tenant) {
  return Boolean(
    tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request',
  );
}

export function commercialAccess(
  tenant: Tenant,
  now = Date.now(),
  channel: SupportedChannel = 'whatsapp',
  instagram?: InstagramAccount | null,
  rule?: ResolvedRule | null,
) {
  const modules = parseWorkspaceModules(tenant);
  const config = tenantConfig(tenant);
  const attendance = resolveAttendance(rule, modules.agenda);
  const requiresAgenda = attendance.requiresAgenda;
  const requiresCatalog = isServiceBooking(rule);
  const setup = businessSetup(config, tenant.catalog);
  const settings_missing = workspaceSettingsMissing(config, modules);
  const hasBookableOffer = !requiresCatalog || bookableCatalogServices(tenant.catalog).length > 0;
  const closerReady = !ruleMeeting(rule) || rule?.professional_active === true;
  const connected =
    channel === 'instagram'
      ? instagram?.status === 'connected' && Boolean(instagram.access_token_enc?.trim())
      : Boolean(tenant.whatsapp?.access_token_enc?.trim()) &&
        !['disconnected', 'error'].includes(tenant.whatsapp?.health_status ?? 'unknown');
  const blockers: AttendanceBlocker[] = [];
  if (!rule) blockers.push('rule');
  if (!setup.has_business_info) blockers.push('business_info');
  if (requiresAgenda && !modules.agenda) blockers.push('agenda_setup');
  if (!hasBookableOffer) blockers.push('bookable_offer');
  if (rule?.catalog_ready === false) blockers.push('catalog_items');
  if (requiresAgenda && modules.agenda && !hasPreparedAgenda(tenant)) blockers.push('agenda');
  if (!closerReady) blockers.push('closer_professional');
  const can_simulate = blockers.length === 0;
  const readiness = {
    training:
      Boolean(rule) &&
      setup.has_business_info &&
      hasBookableOffer &&
      closerReady &&
      rule?.catalog_ready !== false,
    whatsapp: channel === 'whatsapp' && connected && Boolean(tenant.whatsapp?.diagnosed_at),
    agenda: !requiresAgenda || (modules.agenda && hasPreparedAgenda(tenant)),
  };
  if (channel === 'instagram' ? !connected : !readiness.whatsapp) {
    blockers.push(channel === 'instagram' ? 'instagram_connection' : 'whatsapp_connection');
  }
  const ready = blockers.length === 0;
  const active = tenant.active === 1;
  const enabled =
    channel === 'instagram'
      ? instagram?.ai_enabled === 1 && instagram.status === 'connected'
      : tenant.whatsapp?.ai_enabled === 1;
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
    rule: rule ?? null,
    requires_catalog: requiresCatalog,
    requires_agenda: requiresAgenda,
    blockers,
    modules,
    team_structure: config.team_structure ?? null,
    offerings: config.offerings ?? [],
    settings_missing,
    schedule_mode: tenant.schedule_mode ?? null,
  };
}

export async function canStillOperate(env: Env, tenantId: string, requiresAgenda = false) {
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) return false;
  const access = await loadCommercialAccess(env.DB, tenant);
  return (
    access.can_operate && (!requiresAgenda || (access.modules.agenda && hasPreparedAgenda(tenant)))
  );
}

export async function loadCommercialAccess(
  db: D1Database,
  tenant: Tenant,
  channel: SupportedChannel = 'whatsapp',
  instagram?: InstagramAccount | null,
) {
  const rule = await loadChannelAttendance(db, tenant, channel);
  return commercialAccess(tenant, Date.now(), channel, instagram, rule);
}
