import * as v from 'valibot';
import {
  VERTICAL_CLIENT_REGISTRY,
  type VerticalDefinition,
  type VerticalPromptContext,
} from '../../shared/vertical-contract';

export {
  upsertStoreProductDetailStatement,
  type StoreProductDetailInput,
} from './store-catalog-repo';
export {
  getStoreAttendance,
  upsertStoreAttendance,
  type StoreAttendanceRecord,
} from './store-attendance-repo';

export const storeAttendanceSchema = v.object({
  featured_product_ids: v.optional(v.array(v.string()), []),
  allow_catalog_actions: v.optional(v.boolean(), true),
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
      name: 'report_payment_claim',
      description: 'Registra pagamento informado pelo cliente para conferência.',
    },
  ],
  buildPromptInstructions: buildStorePromptInstructions,
  readinessItems: ['catalog_products', 'channel_connected'],
};
