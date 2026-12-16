import { parseRequiredChannel } from '../../channels';
import {
  businessSetup,
  parseWorkspaceModules,
  tenantConfig,
  workspaceSettingsMissing,
  type AttendanceBlocker,
  type SecondaryVerticalReadiness,
} from '../../account';
import { loadChannelAttendance } from '../../attendance';
import { effectivePlan } from '../../billing';
import { bookableCatalogServices, catalogPendingCodes, catalogSelection } from '../../catalog';
import { loadEffectiveAccountAttendance } from '../attendance/connection-impact';
import {
  loadConnection,
  type InstagramAccount,
  type SupportedChannel,
  whatsappAccountFrom,
} from '../../channels';
import { isServiceBooking, resolveAttendance, ruleMeeting, type ResolvedRule } from '../../rules';
import {
  BUSINESS_PRESETS,
  businessVerticals,
  catalogItemPage,
  OFFER_PAGE_TABS,
} from '../../shared/business-presets';
import {
  connectionTarget,
  readinessTarget,
  sortReadinessIssues,
  type ReadinessIssue,
} from '../../shared/readiness-contract';
import type { Env, Tenant, WhatsAppAccount } from '../../shared/types';
import { getClientVertical } from '../../shared/vertical-contract';
import { getTenantById } from './tenant-repo';

export function hasPreparedAgenda(tenant: Tenant) {
  return Boolean(
    tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request',
  );
}

function hasCatalogProducts(tenant: Tenant) {
  return tenant.catalog.some(
    (item) => item.checked !== false && item.kind !== 'service' && Boolean(item.name?.trim()),
  );
}

/** Prontidão dos motores secundários do modelo sem bloquear o motor principal. */
function buildSecondaryReadiness(tenant: Tenant): SecondaryVerticalReadiness[] {
  return businessVerticals(tenant)
    .slice(1)
    .map((addon) => {
      const def = getClientVertical(addon);
      const pending: string[] = [];
      let actionTab = 'atendimento';
      if (addon === 'agenda') {
        if (bookableCatalogServices(tenant.catalog).length === 0) {
          pending.push('Cadastre pelo menos um serviço agendável');
          actionTab = OFFER_PAGE_TABS.services;
        }
        if (!hasPreparedAgenda(tenant)) {
          pending.push('Prepare os horários da equipe na Agenda');
          actionTab = 'agenda';
        }
      } else if (addon === 'store') {
        if (!hasCatalogProducts(tenant)) {
          pending.push('Cadastre pelo menos um produto no catálogo');
          actionTab = OFFER_PAGE_TABS.products;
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

function buildReadinessIssues(input: {
  tenant: Tenant;
  channel: SupportedChannel;
  rule: ResolvedRule | null | undefined;
  requiresAgenda: boolean;
  requiresCatalog: boolean;
  hasBusinessInfo: boolean;
  hasPreparedAgendaFlag: boolean;
  closerReady: boolean;
  connectionReady: boolean;
  secondaryReadiness: SecondaryVerticalReadiness[];
}): ReadinessIssue[] {
  const { tenant, channel, rule, requiresAgenda, requiresCatalog, secondaryReadiness } = input;
  const config = tenantConfig(tenant);
  const issues: ReadinessIssue[] = [];

  if (!config.business_name?.trim() && !config.solo_profile_name?.trim()) {
    issues.push({
      code: 'identity',
      blocks: ['simulate', 'activate'],
      scope: 'business',
      target: readinessTarget('workspace-settings', {
        section: 'identity',
        field: 'cfgBusinessName',
      }),
    });
  }

  const recipe = tenant.preset_id ? BUSINESS_PRESETS[tenant.preset_id] : null;
  const primaryPage = recipe?.offerPages[0];
  const primaryTab = primaryPage ? OFFER_PAGE_TABS[primaryPage.page] : 'servicos';
  const needsPrimaryOffer =
    requiresCatalog ||
    tenant.vertical === 'agenda' ||
    tenant.vertical === 'store' ||
    tenant.vertical === 'orders' ||
    tenant.vertical === 'quotes';

  if (primaryPage && needsPrimaryOffer) {
    const primaryActive = tenant.catalog.filter(
      (item) =>
        item.checked !== false && catalogItemPage(tenant.preset_id, item) === primaryPage.page,
    );
    const primaryIncomplete = primaryActive.filter((item) => catalogPendingCodes(item).length > 0);
    const primaryEligible = primaryActive.filter((item) => catalogPendingCodes(item).length === 0);
    const selectedIds = catalogSelection(rule) ?? [];

    if (selectedIds.length > 0 && rule?.catalog_ready === false) {
      const invalidId = selectedIds.find((id) => {
        const found = tenant.catalog.find((item) => item.id === id);
        return !found || found.checked === false || catalogPendingCodes(found).length > 0;
      });
      if (invalidId) {
        const found = tenant.catalog.find((item) => item.id === invalidId);
        issues.push({
          code: 'offer_incomplete',
          blocks: ['simulate', 'activate'],
          scope: 'offer',
          incompleteCount: 1,
          reasonCodes: found
            ? found.checked === false
              ? ['disabled']
              : catalogPendingCodes(found)
            : ['missing'],
          target: readinessTarget(primaryTab, { itemId: invalidId }),
        });
      } else {
        issues.push({
          code: 'professional',
          blocks: ['simulate', 'activate'],
          scope: 'person',
          target: readinessTarget(primaryTab, {
            itemId: selectedIds[0],
            section: 'professionals',
          }),
        });
      }
    } else if (primaryActive.length === 0) {
      issues.push({
        code: 'offer_missing',
        blocks: ['simulate', 'activate'],
        scope: 'offer',
        target: readinessTarget(primaryTab, {
          field: primaryPage.page === 'services' ? 'createService' : 'createProduct',
        }),
      });
    } else if (primaryEligible.length === 0) {
      const firstIncomplete = primaryIncomplete[0]!;
      issues.push({
        code: 'offer_incomplete',
        blocks: ['simulate', 'activate'],
        scope: 'offer',
        incompleteCount: primaryIncomplete.length,
        reasonCodes: catalogPendingCodes(firstIncomplete),
        target: readinessTarget(primaryTab, { itemId: firstIncomplete.id }),
      });
    }
  }

  if (requiresAgenda && !input.hasPreparedAgendaFlag) {
    issues.push({
      code: 'schedule',
      blocks: ['simulate', 'activate'],
      scope: 'person',
      target: readinessTarget('agenda'),
    });
  }

  if (!rule) {
    issues.push({
      code: 'selection',
      blocks: ['simulate', 'activate'],
      scope: 'attendance',
      target: readinessTarget('atendimento', { section: 'offers' }),
    });
  }

  if (!input.closerReady) {
    issues.push({
      code: 'operation',
      blocks: ['simulate', 'activate'],
      scope: 'attendance',
      target: readinessTarget('atendimento', { section: 'rule' }),
    });
  } else if (!input.hasBusinessInfo) {
    issues.push({
      code: 'operation',
      blocks: ['simulate', 'activate'],
      scope: 'business',
      target: readinessTarget('workspace-settings', { section: 'operation' }),
    });
  }

  if (!input.connectionReady) {
    issues.push({
      code: 'connection',
      blocks: ['activate'],
      scope: 'connection',
      channel,
      target: connectionTarget(channel),
    });
  }

  // Recomendações (não bloqueiam teste nem ativação e não deixam o menu em alerta).
  if (!config.business_description?.trim()) {
    issues.push({
      code: 'description',
      blocks: [],
      scope: 'business',
      target: readinessTarget('workspace-settings', {
        section: 'identity',
        field: 'cfgBusinessDesc',
      }),
    });
  }
  for (const sec of secondaryReadiness) {
    if (!sec.ready) {
      issues.push({
        code: 'secondary',
        blocks: [],
        scope: 'offer',
        target: readinessTarget(sec.actionTab),
      });
    }
  }

  return sortReadinessIssues(issues);
}

export function commercialAccess(
  tenant: Tenant,
  now = Date.now(),
  channel: SupportedChannel,
  instagram?: InstagramAccount | null,
  rule?: ResolvedRule | null,
  whatsapp?: WhatsAppAccount | null,
) {
  parseRequiredChannel(channel);
  const modules = parseWorkspaceModules(tenant);
  const config = tenantConfig(tenant);
  const attendance = resolveAttendance(rule, modules.agenda);
  const requiresAgenda = attendance.requiresAgenda;
  const requiresCatalog = isServiceBooking(rule);
  const setup = businessSetup(config, tenant.catalog);
  const settings_missing = workspaceSettingsMissing(config);
  // Pedidos e Orçamentos só atendem com algo cadastrado na própria página de ofertas.
  const needsOwnOffers = tenant.vertical === 'orders' || tenant.vertical === 'quotes';
  const hasBookableOffer = !requiresCatalog || bookableCatalogServices(tenant.catalog).length > 0;
  const hasOwnOffers =
    !needsOwnOffers ||
    tenant.catalog.some(
      (item) =>
        item.checked !== false && item.vertical === tenant.vertical && Boolean(item.name?.trim()),
    );
  const closerReady = !ruleMeeting(rule) || rule?.professional_active === true;
  const activeWhatsApp = whatsapp !== undefined ? whatsapp : tenant.whatsapp;
  const connected =
    channel === 'instagram'
      ? instagram?.status === 'connected' && Boolean(instagram.access_token_enc?.trim())
      : Boolean(activeWhatsApp?.access_token_enc?.trim()) &&
        !['disconnected', 'error'].includes(activeWhatsApp?.health_status ?? 'unknown');
  const blockers: AttendanceBlocker[] = [];
  if (!rule) blockers.push('rule');
  if (!setup.has_business_info) blockers.push('business_info');
  if (requiresAgenda && !modules.agenda) blockers.push('agenda_setup');
  if (!hasBookableOffer) blockers.push('bookable_offer');
  if (!hasOwnOffers) blockers.push('offer_catalog');
  if (rule?.catalog_ready === false) blockers.push('catalog_items');
  if (requiresAgenda && modules.agenda && !hasPreparedAgenda(tenant)) blockers.push('agenda');
  if (!closerReady) blockers.push('closer_professional');
  const can_simulate = blockers.length === 0;
  const readiness = {
    training:
      Boolean(rule) &&
      setup.has_business_info &&
      hasBookableOffer &&
      hasOwnOffers &&
      closerReady &&
      rule?.catalog_ready !== false,
    whatsapp: channel === 'whatsapp' && connected && Boolean(activeWhatsApp?.diagnosed_at),
    agenda: !requiresAgenda || (modules.agenda && hasPreparedAgenda(tenant)),
  };
  const secondary_readiness = buildSecondaryReadiness(tenant);
  const connectionReady = channel === 'instagram' ? connected : readiness.whatsapp;
  if (!connectionReady) {
    blockers.push(channel === 'instagram' ? 'instagram_connection' : 'whatsapp_connection');
  }
  const issues = buildReadinessIssues({
    tenant,
    channel,
    rule,
    requiresAgenda: requiresAgenda && modules.agenda,
    requiresCatalog,
    hasBusinessInfo: setup.has_business_info,
    hasPreparedAgendaFlag: hasPreparedAgenda(tenant),
    closerReady,
    connectionReady,
    secondaryReadiness: secondary_readiness,
  });
  const ready = blockers.length === 0;
  const active = tenant.active === 1;
  const enabled =
    channel === 'instagram'
      ? instagram?.ai_enabled === 1 && instagram.status === 'connected'
      : activeWhatsApp?.ai_enabled === 1;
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
    issues,
    modules,
    team_structure: config.team_structure ?? null,
    offerings: config.offerings ?? [],
    settings_missing,
    schedule_mode: tenant.schedule_mode ?? null,
  };
}

export async function canStillOperate(
  env: Env,
  tenantId: string,
  requiresAgenda = false,
  accountId?: number | null,
) {
  const tenant = await getTenantById(env.DB, tenantId);
  if (!tenant) return false;
  if (accountId !== undefined) {
    if (!accountId) return false;
    const connection = await loadConnection(env.DB, {
      tenantId,
      channelAccountId: accountId,
      channel: 'whatsapp',
    });
    if (!connection) return false;
    const effective = await loadEffectiveAccountAttendance(env.DB, tenant, 'whatsapp', accountId);
    const access = commercialAccess(
      tenant,
      Date.now(),
      'whatsapp',
      null,
      effective.rule,
      whatsappAccountFrom(connection),
    );
    return (
      access.can_operate &&
      (!requiresAgenda || (access.modules.agenda && hasPreparedAgenda(tenant)))
    );
  }
  const access = await loadCommercialAccess(env.DB, tenant, 'whatsapp');
  return (
    access.can_operate && (!requiresAgenda || (access.modules.agenda && hasPreparedAgenda(tenant)))
  );
}

export async function loadCommercialAccess(
  db: D1Database,
  tenant: Tenant,
  channel: SupportedChannel,
  instagram?: InstagramAccount | null,
) {
  const rule = await loadChannelAttendance(db, tenant, channel);
  return commercialAccess(tenant, Date.now(), channel, instagram, rule);
}
