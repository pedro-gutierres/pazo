import type { ServiceModality } from '../shared/types';

export interface AgendaServiceDetailInput {
  duration?: string | null;
  modality?: ServiceModality | null;
  advancePayment?: boolean;
  paymentMethods?: readonly string[] | null;
  paymentInstructions?: string | null;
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
         tenant_id, item_id, duration, modality, advance_payment, payment_methods_json, payment_instructions
       )
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
       WHERE EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?1 AND id=?2 AND revision=?8)
       ON CONFLICT(tenant_id, item_id) DO UPDATE SET
         duration=excluded.duration,
         modality=excluded.modality,
         advance_payment=excluded.advance_payment,
         payment_methods_json=excluded.payment_methods_json,
         payment_instructions=excluded.payment_instructions`,
    )
    .bind(
      tenantId,
      itemId,
      detail.duration ?? null,
      detail.modality ?? null,
      detail.advancePayment === true ? 1 : 0,
      detail.paymentMethods ? JSON.stringify(detail.paymentMethods) : null,
      detail.paymentInstructions ?? null,
      revision,
    );
}
