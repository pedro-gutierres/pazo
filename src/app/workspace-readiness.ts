import {
  businessSetup,
  parseWorkspaceModules,
  tenantConfig,
  workspaceSettingsMissing,
  type AttendanceBlocker,
  type SecondaryVerticalReadiness,
} from '../account';
import { loadChannelAttendance } from '../attendance';
import { effectivePlan } from '../billing';
import { bookableCatalogServices } from '../catalog';
import type { InstagramAccount, SupportedChannel } from '../channels';
import { isServiceBooking, resolveAttendance, ruleMeeting, type ResolvedRule } from '../rules';
import type { Env, Tenant } from '../shared/types';
import { getClientVertical, isVerticalId, type VerticalId } from '../shared/vertical-contract';
import { getTenantById } from './tenant-repo';

function hasPreparedAgenda(tenant: Tenant) {
  return Boolean(
    tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request',
  );
}

function hasOrdersMenuItems(tenant: Tenant) {
  return tenant.catalog.some(
    (item) => item.checked !== false && item.kind !== 'service' && Boolean(item.name?.trim()),
  );
}

/** Prontidão das verticais secundárias em `business_addons` sem bloquear a vertical principal. */
function buildSecondaryReadiness(tenant: Tenant): SecondaryVerticalReadiness[] {
  const primary = tenant.vertical ?? 'agenda';
  const addons = (tenant.addons ?? []).filter(
    (addon): addon is VerticalId => isVerticalId(addon) && addon !== primary,
  );
  return addons.map((addon) => {
    const def = getClientVertical(addon);
    const pending: string[] = [];
    let actionTab = 'atendimento';
    if (addon === 'orders') {
      if (!hasOrdersMenuItems(tenant)) {
        pending.push('Cadastre pelo menos um item no cardápio');
        actionTab = 'catalogo/produtos';
      }
      if (!tenant.addon_attendance_snapshots?.orders) {
        pending.push('Revise as preferências de pedidos em Atendimento');
      }
    } else if (addon === 'agenda') {
      if (bookableCatalogServices(tenant.catalog).length === 0) {
        pending.push('Cadastre pelo menos um serviço agendável');
        actionTab = 'catalogo/servicos';
      }
      if (!hasPreparedAgenda(tenant)) {
        pending.push('Prepare os horários da equipe na Agenda');
        actionTab = 'agenda';
      }
    } else if (addon === 'store') {
      if (!hasOrdersMenuItems(tenant)) {
        pending.push('Cadastre pelo menos um produto no catálogo');
        actionTab = 'catalogo/produtos';
      }
    }
    return {
      addon,
      label: def.name,
      ready: pending.length === 0,
      pending,
      actionTab,
    };
  });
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
  const isOrdersPrimary = tenant.vertical === 'orders';
  const hasBookableOffer = !requiresCatalog || bookableCatalogServices(tenant.catalog).length > 0;
  const hasOrdersMenu = !isOrdersPrimary || hasOrdersMenuItems(tenant);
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
  if (!hasOrdersMenu) blockers.push('orders_catalog');
  if (rule?.catalog_ready === false) blockers.push('catalog_items');
  if (requiresAgenda && modules.agenda && !hasPreparedAgenda(tenant)) blockers.push('agenda');
  if (!closerReady) blockers.push('closer_professional');
  const can_simulate = blockers.length === 0;
  const readiness = {
    training:
      Boolean(rule) &&
      setup.has_business_info &&
      hasBookableOffer &&
      hasOrdersMenu &&
      closerReady &&
      rule?.catalog_ready !== false,
    whatsapp: channel === 'whatsapp' && connected && Boolean(tenant.whatsapp?.diagnosed_at),
    agenda: !requiresAgenda || (modules.agenda && hasPreparedAgenda(tenant)),
  };
  const secondary_readiness = buildSecondaryReadiness(tenant);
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
    secondary_readiness,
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
