import { pauseChannelAiAfterStatement, writeAttendanceSettings } from '../attendance';
import { saveBusinessAttendance } from './attendance-selection-repo';
import { listProfessionals, writeAgendaAttendanceSelection } from '../agenda';
import { catalogReady } from '../catalog';
import {
  loadChannelRule,
  loadWorkspaceRules,
  ruleVersion,
  unlinkImportedChannelRulesStatement,
  validateEffectiveRule,
  type ResolvedRule,
} from '../rules';
import { AppError } from '../shared/errors';
import type { SupportedChannel, Tenant } from '../shared/types';
import { writeStoreAttendanceSelection } from '../verticals/store';
import {
  businessAttendanceId,
  type AttendanceSelection,
  type AttendanceSelectionInput,
  type AttendanceSelectionResponse,
} from './attendance-selection-contract';
import {
  applyAttendanceOfferPreferences,
  availableAttendanceSources,
  chooseAttendanceSource,
  importAttendancePreferences,
  suggestedAttendanceSelection,
} from './attendance-preferences';
import { readAttendanceSelection } from './attendance-selection-repo';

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
  return (
    (await loadBusinessAttendance(db, tenant)) ??
    loadChannelRule(db, tenant.id, tenant.channels, channel)
  );
}

export async function loadWorkspaceAttendance(db: D1Database, tenant: Tenant) {
  const selection = await loadBusinessAttendance(db, tenant);
  return selection
    ? { whatsapp: selection, instagram: selection }
    : loadWorkspaceRules(db, tenant.id, tenant.channels);
}

export async function describeAttendanceSelection(
  db: D1Database,
  tenant: Tenant,
): Promise<AttendanceSelectionResponse> {
  const selection = readAttendanceSelection(tenant.attendance_selection_snapshot);
  if (selection) return { selection };
  const sources = await availableAttendanceSources(db, tenant);
  if (!sources.length) return { selection: null };
  return {
    selection: null,
    sources: sources.map((candidate) => ({
      ...candidate.source,
      suggestion: suggestedAttendanceSelection(tenant, candidate),
    })),
  };
}

export async function saveAttendanceSelection(
  db: D1Database,
  tenant: Tenant,
  { source: requested, ...submitted }: AttendanceSelectionInput,
): Promise<AttendanceSelection> {
  const selectionType = submitted.vertical;
  if (selectionType !== tenant.vertical)
    throw new AppError(409, undefined, 'O tipo de negócio mudou. Atualize a página.');
  if (requested && submitted.updated_at !== null)
    throw new AppError(409, undefined, 'As preferências já foram escolhidas. Atualize a página.');
  const firstSelection = submitted.updated_at === null && !tenant.attendance_selection_snapshot;
  const source = firstSelection
    ? chooseAttendanceSource(await availableAttendanceSources(db, tenant), requested)
    : undefined;
  const selection = applyAttendanceOfferPreferences(submitted, source?.rule);
  await validateEffectiveRule(db, tenant, asRule(selection));
  const version = ruleVersion(selection.updated_at ?? undefined);
  const input = {
    tenantId: tenant.id,
    allowCatalogActions: selection.allow_catalog_actions,
    version,
    previous: selection.updated_at,
    expectedCatalog: tenant.catalog_snapshot,
    importGuard: firstSelection
      ? {
          channels: tenant.channels_snapshot,
          settings: tenant.attendance_settings_snapshot ?? null,
          source: source?.source,
        }
      : undefined,
  };
  const statement =
    selection.vertical === 'agenda'
      ? writeAgendaAttendanceSelection(db, {
          ...input,
          serviceIds: selection.service_ids,
          delayTolerance: selection.delay_tolerance || null,
        })
      : writeStoreAttendanceSelection(db, { ...input, products: selection.products });
  const statements = [statement];
  if (source)
    statements.push(
      writeAttendanceSettings(db, tenant.id, importAttendancePreferences(tenant, source.rule), true)
        .statement,
    );
  statements.push(
    pauseChannelAiAfterStatement(db, tenant.id, { whatsapp: true, instagram: 'all' }),
  );
  if (firstSelection) statements.push(unlinkImportedChannelRulesStatement(db, tenant.id, version));
  const saved = await saveBusinessAttendance(db, statements);
  if (!saved)
    throw new AppError(409, undefined, 'As ofertas mudaram. Atualize a página antes de salvar.');
  return selection.vertical === 'agenda'
    ? { ...selection, updated_at: version, delay_tolerance: selection.delay_tolerance ?? '' }
    : { ...selection, updated_at: version };
}
