import { listProfessionals } from '../agenda';
import { catalogReady } from '../catalog';
import { loadChannelRule, loadWorkspaceRules, type ResolvedRule } from '../rules';
import type { SupportedChannel, Tenant } from '../shared/types';
import { verticalUsesChannelRules } from '../shared/vertical-contract';
import {
  businessAttendanceId,
  type BusinessAttendanceSnapshot,
} from './attendance-selection-contract';

export function readAttendanceSelection(
  snapshot?: string | null,
): BusinessAttendanceSnapshot | null {
  return snapshot ? (JSON.parse(snapshot) as BusinessAttendanceSnapshot) : null;
}

export function asAttendanceRule(selection: BusinessAttendanceSnapshot): ResolvedRule {
  const info = {
    id: businessAttendanceId,
    updated_at: selection.updated_at ?? '',
    professional_active: false,
    allow_catalog_actions: selection.allow_catalog_actions,
  };
  switch (selection.vertical) {
    case 'agenda':
      return {
        ...info,
        name: 'Atendimento da Agenda',
        steps: { service_ids: selection.service_ids, delay_tolerance: selection.delay_tolerance },
      };
    case 'store':
      return {
        ...info,
        name: 'Atendimento da Loja',
        steps: { products: selection.products },
      };
    case 'orders':
      return {
        ...info,
        name: 'Atendimento de Pedidos',
        steps: { ...selection },
      };
    case 'quotes':
      return {
        ...info,
        name: 'Atendimento de Orçamentos',
        steps: { ...selection },
      };
  }
}

export async function loadBusinessAttendance(db: D1Database, tenant: Tenant) {
  const selection = readAttendanceSelection(tenant.attendance_selection_snapshot);
  if (!selection) return null;
  const rule = asAttendanceRule(selection);
  const professionals =
    selection.vertical === 'agenda' ? await listProfessionals(db, tenant.id, true) : undefined;
  rule.catalog_ready = catalogReady(tenant.catalog, rule, professionals);
  return rule;
}

export async function loadChannelAttendance(
  db: D1Database,
  tenant: Tenant,
  channel: SupportedChannel,
) {
  return verticalUsesChannelRules(tenant.vertical)
    ? loadChannelRule(db, tenant.id, tenant.channels, channel)
    : loadBusinessAttendance(db, tenant);
}

export async function loadWorkspaceAttendance(db: D1Database, tenant: Tenant) {
  if (verticalUsesChannelRules(tenant.vertical))
    return loadWorkspaceRules(db, tenant.id, tenant.channels);
  const selection = await loadBusinessAttendance(db, tenant);
  return { whatsapp: selection, instagram: selection };
}
