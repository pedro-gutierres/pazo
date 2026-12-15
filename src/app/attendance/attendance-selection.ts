import * as v from 'valibot';
import {
  asAttendanceRule,
  DEFAULT_ATTENDANCE_PROFILE_ID,
  getAttendanceProfile,
  pauseAccountIdsStatement,
  readAttendanceSelection,
  type AttendanceSelection,
  type AttendanceSelectionInput,
} from '../../attendance';
import { ruleVersion, validateEffectiveRule } from '../../rules';
import { AppError } from '../../shared/errors';
import type { Tenant } from '../../shared/types';
import { readProfileSelection, commitAttendanceChanges } from './attendance-selection-repo';
import { guardedAttendanceImpact } from './connection-impact';
import { getVertical } from '../runtime/verticals-registry';

export { attendanceSelectionJsonSql, readProfileSelection } from './attendance-selection-repo';
export { readAttendanceSelection };

export async function getAttendanceSelection(
  db: D1Database,
  tenant: Tenant,
  attendanceId = DEFAULT_ATTENDANCE_PROFILE_ID,
) {
  const profile = await getAttendanceProfile(db, tenant.id, attendanceId);
  if (!profile || profile.archived_at) {
    throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
  }
  const selection = await readProfileSelection(db, tenant.id, tenant.vertical, attendanceId);
  return selection && (selection.vertical === 'agenda' || selection.vertical === 'store')
    ? { ...selection, attendanceId }
    : selection;
}

export async function saveAttendanceSelection(
  db: D1Database,
  tenant: Tenant,
  selection: AttendanceSelectionInput,
  userId: number,
): Promise<AttendanceSelection> {
  if (selection.vertical !== tenant.vertical)
    throw new AppError(409, undefined, 'O tipo de negócio mudou. Atualize a página.');
  const attendanceId = selection.attendanceId ?? DEFAULT_ATTENDANCE_PROFILE_ID;
  const profile = await getAttendanceProfile(db, tenant.id, attendanceId);
  if (!profile || profile.archived_at) {
    throw new AppError(404, 'PROFILE_NOT_FOUND', 'Atendimento não encontrado.');
  }
  const verticalDef = getVertical(selection.vertical);
  if (!verticalDef.attendance.writeSelectionStatement)
    throw new AppError(400, undefined, 'Este tipo de negócio não usa seleção compartilhada.');
  if (!v.safeParse(verticalDef.attendanceSchema, selection).success)
    throw new AppError(400, undefined, 'Revise as ofertas selecionadas antes de salvar.');
  await validateEffectiveRule(db, tenant, asAttendanceRule(selection));

  const { preview, assertCurrent } = await guardedAttendanceImpact(db, tenant, {
    action: 'selection_put',
    attendanceId,
    expectedRevision: selection.updated_at,
    selection:
      selection.vertical === 'agenda'
        ? {
            vertical: 'agenda',
            service_ids: selection.service_ids,
            delay_tolerance: selection.delay_tolerance ?? '',
            allow_catalog_actions: selection.allow_catalog_actions,
          }
        : {
            vertical: 'store',
            products: selection.products,
            allow_catalog_actions: selection.allow_catalog_actions,
          },
  });
  if (
    (preview.requiresPause || selection.impactId !== undefined) &&
    selection.impactId !== preview.impactId
  ) {
    throw new AppError(
      409,
      'IMPACT_REVIEW_REQUIRED',
      'Isso mudou em outra tela. Confira antes de continuar.',
      undefined,
      { impact: preview },
    );
  }

  const version = ruleVersion(selection.updated_at ?? undefined);
  const statement = verticalDef.attendance.writeSelectionStatement(db, {
    tenantId: tenant.id,
    attendanceId,
    selection,
    version,
    previous: selection.updated_at,
    expectedCatalog: tenant.catalog_snapshot,
  });

  // Pausa somente as contas conectadas e ligadas vinculadas a ESTE atendimento (não toca outros perfis).
  const pauseIds = preview.affectedAccounts
    .filter((a) => a.willPause)
    .map((a) => a.channelAccountId);
  const statements: D1PreparedStatement[] = [statement];
  if (pauseIds.length > 0) {
    statements.push(pauseAccountIdsStatement(db, tenant.id, pauseIds, true));
  }
  const [, saved] = await commitAttendanceChanges(db, [assertCurrent(userId), ...statements]);
  if (!saved?.meta.changes)
    throw new AppError(409, undefined, 'As ofertas mudaram. Atualize a página antes de salvar.');
  const { impactId: _impactId, ...savedSelection } = selection;
  return savedSelection.vertical === 'agenda'
    ? {
        ...savedSelection,
        attendanceId,
        updated_at: version,
        delay_tolerance: savedSelection.delay_tolerance ?? '',
      }
    : { ...savedSelection, attendanceId, updated_at: version };
}
