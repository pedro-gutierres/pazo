import { upsertAgendaServiceDetailStatement } from '../agenda';
import type { StoredCatalogItem } from '../shared/types';
import { upsertStoreProductDetailStatement } from '../verticals/store';

/**
 * Monta as peças de gravação do detalhe do item do catálogo na vertical dona,
 * sempre condicionadas à `revision` gravada em `catalog_items` no mesmo `batch`.
 */
export function buildCatalogDetailStatements(
  db: D1Database,
  tenantId: string,
  item: StoredCatalogItem,
  revision: string,
): D1PreparedStatement[] {
  if (!item.kind || item.kind === 'service') {
    return [
      upsertAgendaServiceDetailStatement(db, tenantId, item.id, revision, {
        duration: item.duration ?? null,
        modality: item.modality ?? null,
        advancePayment: item.advance_payment === true,
        paymentMethods: item.payment_methods ?? null,
        paymentInstructions: item.payment_instructions ?? null,
      }),
    ];
  }
  return [
    upsertStoreProductDetailStatement(db, tenantId, item.id, revision, {
      checkoutUrl: item.checkout_url ?? null,
      noCheckoutUrl: item.no_checkout_url === true,
      paymentInstructions: item.payment_instructions ?? null,
      fulfillment: item.fulfillment ?? null,
    }),
  ];
}
