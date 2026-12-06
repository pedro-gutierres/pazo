export interface StoreProductDetailInput {
  checkoutUrl?: string | null;
  noCheckoutUrl?: boolean;
  paymentInstructions?: string | null;
  fulfillment?: string | null;
}

/**
 * Peça de gravação do dono (`store`): grava ou atualiza os detalhes de produto em
 * `store_product_details` no mesmo `batch` de `catalog_items`, condicionado à `revision`.
 */
export function upsertStoreProductDetailStatement(
  db: D1Database,
  tenantId: string,
  itemId: string,
  revision: string,
  detail: StoreProductDetailInput,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO store_product_details(
         tenant_id, item_id, checkout_url, no_checkout_url, payment_instructions, fulfillment
       )
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE EXISTS (SELECT 1 FROM catalog_items WHERE tenant_id=?1 AND id=?2 AND revision=?7)
       ON CONFLICT(tenant_id, item_id) DO UPDATE SET
         checkout_url=excluded.checkout_url,
         no_checkout_url=excluded.no_checkout_url,
         payment_instructions=excluded.payment_instructions,
         fulfillment=excluded.fulfillment`,
    )
    .bind(
      tenantId,
      itemId,
      detail.checkoutUrl ?? null,
      detail.noCheckoutUrl === true ? 1 : 0,
      detail.paymentInstructions ?? null,
      detail.fulfillment ?? null,
      revision,
    );
}
