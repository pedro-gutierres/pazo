import type { ServiceModality } from '../shared/types';

export interface AgendaServiceDetailInput {
  duration?: string | null;
  modality?: ServiceModality | null;
  depositPercent?: number;
  paymentMethods?: readonly string[] | null;
  paymentInstructions?: string | null;
  returnAfterDays?: number | null;
}

/**
 * Peça de gravação do dono (`agenda`): grava ou atualiza os detalhes de serviço em
 * `agenda_service_details` no mesmo `batch` de `catalog_items`, condicionado à `revision`.
 */
export function upsertAgendaServiceDetailStatement(
  db: D1Database,
  tenantId: string,
  itemId: string,
  revision: string,
  detail: AgendaServiceDetailInput,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO agenda_service_details(
         tenant_id, item_id, duration, modality, deposit_percent, payment_methods_json, payment_instructions,
         return_after_days
       )
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?9
       WHERE EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?1 AND id=?2 AND revision=?8)
       ON CONFLICT(tenant_id, item_id) DO UPDATE SET
         duration=excluded.duration,
         modality=excluded.modality,
         deposit_percent=excluded.deposit_percent,
         payment_methods_json=excluded.payment_methods_json,
         payment_instructions=excluded.payment_instructions,
         return_after_days=excluded.return_after_days`,
    )
    .bind(
      tenantId,
      itemId,
      detail.duration ?? null,
      detail.modality ?? null,
      detail.depositPercent ?? 0,
      detail.paymentMethods ? JSON.stringify(detail.paymentMethods) : null,
      detail.paymentInstructions ?? null,
      revision,
      detail.returnAfterDays ?? null,
    );
}
