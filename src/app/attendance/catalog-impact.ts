import {
  attendanceConflict,
  attendanceWriteGuard,
  pauseAccountIdsStatement,
} from '../../attendance';
import type { CatalogEntry } from '../../catalog';
import { AppError } from '../../shared/errors';
import type { Tenant } from '../../shared/types';
import { computeAttendanceImpact, sha256Hex } from './connection-impact';
import { getVertical } from '../runtime/verticals-registry';

const commercialFields = [
  'kind',
  'checked',
  'price_cents',
  'price_type',
  'currency',
  'duration',
  'modality',
  'checkout_url',
  'no_checkout_url',
  'fulfillment',
  'payment_instructions',
  'deposit_percent',
  'payment_methods',
  'professional_ids',
] as const;

export async function reviewCatalogChange(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  before: CatalogEntry,
  after: CatalogEntry,
  impactId?: string,
) {
  const changes: Record<string, unknown> = {};
  for (const field of commercialFields) {
    const oldValue = before[field] ?? null;
    const newValue = after[field] ?? null;
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) changes[field] = newValue;
  }
  if (!Object.keys(changes).length) return;
  const selection = getVertical(tenant.vertical).attendance.selectionSql('t.id', 'ap.id');
  const allProfiles = `SELECT json_group_array(json_array(ap.id,ap.revision,(${selection})) ORDER BY ap.id)
    FROM attendance_profiles ap WHERE ap.tenant_id=t.id AND ap.archived_at IS NULL`;
  const guard = await attendanceWriteGuard(db, tenant, 'default', null, null, allProfiles, true);
  if (!guard.snapshot) throw attendanceConflict();
  const preview = await computeAttendanceImpact(db, tenant, {
    action: 'catalog_item_patch',
    itemId: before.id,
    changes,
  });
  preview.impactId = await sha256Hex([preview.impactId, guard.snapshot]);
  if ((preview.requiresPause || impactId !== undefined) && impactId !== preview.impactId) {
    throw new AppError(
      409,
      'IMPACT_REVIEW_REQUIRED',
      'Confira as conexões antes de alterar a oferta.',
      undefined,
      { impact: preview },
    );
  }
  const ids = preview.affectedAccounts.filter((a) => a.willPause).map((a) => a.channelAccountId);
  return {
    guard: guard.statement(userId),
    pause: ids.length ? pauseAccountIdsStatement(db, tenant.id, ids, true) : undefined,
  };
}
