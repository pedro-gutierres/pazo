import { listProfessionals } from '../../agenda';
import { catalogReady } from '../../catalog';
import { loadConsultiveRuleForProfile, type ResolvedRule } from '../../rules';
import type { SupportedChannel, Tenant } from '../../shared/types';
import { verticalUsesChannelRules } from '../../shared/vertical-contract';
import { DEFAULT_ATTENDANCE_PROFILE_ID } from './attendance-profile-contract';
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
  _channel: SupportedChannel,
  attendanceId = DEFAULT_ATTENDANCE_PROFILE_ID,
) {
  return verticalUsesChannelRules(tenant.vertical)
    ? loadConsultiveRuleForProfile(db, tenant.id, attendanceId)
    : loadBusinessAttendance(db, tenant);
}

export async function loadWorkspaceAttendance(db: D1Database, tenant: Tenant) {
  const selection = verticalUsesChannelRules(tenant.vertical)
    ? await loadConsultiveRuleForProfile(db, tenant.id, DEFAULT_ATTENDANCE_PROFILE_ID)
    : await loadBusinessAttendance(db, tenant);
  return { whatsapp: selection, instagram: selection };
}
