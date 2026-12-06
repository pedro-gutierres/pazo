import * as v from 'valibot';
import {
  asAttendanceRule,
  pauseChannelAiAfterStatement,
  readAttendanceSelection,
  type AttendanceSelection,
  type AttendanceSelectionInput,
} from '../attendance';
import { ruleVersion, validateEffectiveRule } from '../rules';
import { AppError } from '../shared/errors';
import type { Tenant } from '../shared/types';
import { saveBusinessAttendance } from './attendance-selection-repo';
import { getVertical } from './verticals-registry';

export { attendanceSelectionJsonSql } from './attendance-selection-repo';
export { readAttendanceSelection };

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
  await validateEffectiveRule(db, tenant, asAttendanceRule(selection));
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
