import * as v from 'valibot';
import { listProfessionals } from '../agenda';
import { pauseChannelAiAfterStatement } from '../attendance';
import { catalogReady } from '../catalog';
import {
  loadChannelRule,
  loadWorkspaceRules,
  ruleVersion,
  validateEffectiveRule,
  type ResolvedRule,
} from '../rules';
import { AppError } from '../shared/errors';
import type { SupportedChannel, Tenant } from '../shared/types';
import {
  businessAttendanceId,
  type AttendanceSelection,
  type AttendanceSelectionInput,
} from './attendance-selection-contract';
import { readAttendanceSelection, saveBusinessAttendance } from './attendance-selection-repo';
import { getVertical } from './verticals-registry';

export { attendanceSelectionJsonSql, readAttendanceSelection } from './attendance-selection-repo';

function asRule(selection: AttendanceSelection): ResolvedRule {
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
  const rule = asRule(selection);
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

export async function saveAttendanceSelection(
  db: D1Database,
  tenant: Tenant,
  selection: AttendanceSelectionInput,
): Promise<AttendanceSelection> {
  if (selection.vertical !== tenant.vertical)
    throw new AppError(409, undefined, 'O tipo de negócio mudou. Atualize a página.');
  const verticalDef = getVertical(selection.vertical);
  if (!verticalDef.attendance.writeSelectionStatement)
    throw new AppError(400, undefined, 'Este tipo de negócio não usa seleção compartilhada.');
  if (!v.safeParse(verticalDef.attendanceSchema, selection).success)
    throw new AppError(400, undefined, 'Revise as ofertas selecionadas antes de salvar.');
  await validateEffectiveRule(db, tenant, asRule(selection));
  const version = ruleVersion(selection.updated_at ?? undefined);
  const statement = verticalDef.attendance.writeSelectionStatement(db, {
    tenantId: tenant.id,
    selection,
    version,
    previous: selection.updated_at,
    expectedCatalog: tenant.catalog_snapshot,
  });
  const saved = await saveBusinessAttendance(db, [
    statement,
    pauseChannelAiAfterStatement(db, tenant.id, { whatsapp: true, instagram: 'all' }),
  ]);
  if (!saved)
    throw new AppError(409, undefined, 'As ofertas mudaram. Atualize a página antes de salvar.');
  return selection.vertical === 'agenda'
    ? { ...selection, updated_at: version, delay_tolerance: selection.delay_tolerance ?? '' }
    : { ...selection, updated_at: version };
}
