import { listProfessionals } from '../agenda';
import { catalogReady } from '../catalog';
import { loadChannelRule, loadWorkspaceRules, type ResolvedRule } from '../rules';
import type { SupportedChannel, Tenant } from '../shared/types';
import { businessAttendanceId, type AttendanceSelection } from './attendance-selection-contract';

export function readAttendanceSelection(snapshot?: string | null): AttendanceSelection | null {
  return snapshot ? (JSON.parse(snapshot) as AttendanceSelection) : null;
}

export function asAttendanceRule(selection: AttendanceSelection): ResolvedRule {
  const info = {
    id: businessAttendanceId,
    updated_at: selection.updated_at ?? '',
    professional_active: false,
    allow_catalog_actions: selection.allow_catalog_actions,
  };
  return selection.vertical === 'agenda'
    ? {
        ...info,
        name: 'Atendimento da Agenda',
        steps: { service_ids: selection.service_ids, delay_tolerance: selection.delay_tolerance },
      }
    : {
        ...info,
        name: 'Atendimento da Loja',
        steps: { products: selection.products },
      };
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
  return tenant.vertical === 'consultive'
    ? loadChannelRule(db, tenant.id, tenant.channels, channel)
    : loadBusinessAttendance(db, tenant);
}

export async function loadWorkspaceAttendance(db: D1Database, tenant: Tenant) {
  if (tenant.vertical === 'consultive') return loadWorkspaceRules(db, tenant.id, tenant.channels);
  const selection = await loadBusinessAttendance(db, tenant);
  return { whatsapp: selection, instagram: selection };
}
