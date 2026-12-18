import * as v from 'valibot';
import {
  VERTICAL_CLIENT_REGISTRY,
  type VerticalDefinition,
  type VerticalPromptContext,
} from '../../shared/vertical-contract';
import {
  copyStoreSelectionStatement,
  readStoreSelectionForProfile,
  storeCatalogReferenceSql,
  storeConfiguredSql,
  storeSelectionJsonSql,
  writeStoreAttendanceSelection,
} from './store-attendance-repo';
import {
  upsertStoreProductDetailStatement,
  type StoreProductDetailInput,
} from './store-catalog-repo';

export {
  copyStoreSelectionStatement,
  readStoreSelectionForProfile,
  upsertStoreProductDetailStatement,
  writeStoreAttendanceSelection,
  type StoreProductDetailInput,
};

export const storeAttendanceSchema = v.object({
  products: v.optional(v.array(v.object({ id: v.string(), guidance: v.optional(v.string()) })), []),
  allow_catalog_actions: v.optional(v.boolean(), false),
});

export type StoreAttendanceConfig = v.InferOutput<typeof storeAttendanceSchema>;

function buildStorePromptInstructions(ctx: VerticalPromptContext): string {
  const voice = ctx.isTeam
    ? 'Apresente os produtos em nome da loja e ajude na escolha.'
    : 'Apresente os produtos como parte do time de atendimento e ajude na escolha.';
  return `${voice} Envie o link ou as instruções de pagamento do ${ctx.vocabulary.catalogItemSingular} escolhido e registre quando o pagamento for informado.`;
}

export const storeVertical: VerticalDefinition = {
  ...VERTICAL_CLIENT_REGISTRY.store,
  attendanceSchema: storeAttendanceSchema,
  aiTools: [
    {
      name: 'obter_link_compra',
      description: 'Obtém o link ou as instruções de compra do produto.',
    },
    {
      name: 'registrar_pagamento_informado',
      description: 'Registra pagamento informado pelo cliente para conferência.',
      silent: true,
    },
  ],
  buildPromptInstructions: buildStorePromptInstructions,
  readinessItems: ['catalog_products', 'channel_connected'],
  catalog: {
    buildDetailStatements: (db, tenantId, item, revision) => [
      upsertStoreProductDetailStatement(db, tenantId, item.id, revision, {
        checkoutUrl: item.checkout_url ?? null,
        noCheckoutUrl: item.no_checkout_url === true,
        paymentInstructions: item.payment_instructions ?? null,
        fulfillment: item.fulfillment ?? null,
      }),
    ],
    referencingSql: () => storeCatalogReferenceSql,
  },
  attendance: {
    copySelection: copyStoreSelectionStatement,
    selectionSql: storeSelectionJsonSql,
    configuredSql: storeConfiguredSql,
    writeSelectionStatement: (db, input) => {
      const parsed = v.parse(storeAttendanceSchema, input.selection);
      return writeStoreAttendanceSelection(db, {
        tenantId: input.tenantId,
        attendanceId: input.attendanceId,
        products: parsed.products,
        allowCatalogActions: parsed.allow_catalog_actions,
        version: input.version,
        previous: input.previous,
        expectedCatalog: input.expectedCatalog,
      });
    },
  },
};
export { eraseStoreBusiness } from './store-erase-repo';
