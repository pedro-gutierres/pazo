import * as v from 'valibot';
import type { QuotesAttendanceConfig } from '../../shared/quotes-contract';
import {
  VERTICAL_CLIENT_REGISTRY,
  type VerticalDefinition,
  type VerticalPromptContext,
} from '../../shared/vertical-contract';
import {
  quotesCatalogReferenceSql,
  quotesConfiguredSql,
  quoteServiceDetailStatements,
  quotesSelectionJsonSql,
  quotesSummary,
} from './quotes-repo';
import {
  applyQuoteAction,
  getQuotesAttendanceState,
  listWorkspaceQuotes,
  runQuoteFollowUps,
  saveQuotesAttendanceConfig,
  seedQuotesAttendanceStatement,
  settleQuoteCharge,
  quotePaymentSubject,
  type QuoteActionResult,
  type QuoteDelivery,
} from './quotes-service';
import { executeQuotesTool, QUOTES_AI_TOOLS } from './quotes-tools';

export {
  applyQuoteAction,
  getQuotesAttendanceState,
  listWorkspaceQuotes,
  quotesSummary,
  runQuoteFollowUps,
  saveQuotesAttendanceConfig,
  seedQuotesAttendanceStatement,
  settleQuoteCharge,
  quotePaymentSubject,
  type QuoteActionResult,
  type QuoteDelivery,
};

function buildQuotesPromptInstructions(ctx: VerticalPromptContext): string {
  const cfg = ctx.attendanceConfig as Partial<QuotesAttendanceConfig>;
  const item = ctx.vocabulary.catalogItemSingular;
  const lines = [
    `Este negócio fecha por orçamento: o responsável avalia cada caso e manda o valor. Seu papel é entender o que o ${ctx.vocabulary.customerSingular} precisa, coletar as informações e acompanhar a resposta.`,
    '- Chame ver_servicos_orcamento no começo para saber os serviços, as perguntas de coleta e se já existe orçamento em andamento nesta conversa.',
    `- Faça as perguntas de coleta do ${item} uma ou duas por vez, em tom de conversa. Peça fotos ou referência quando fizer sentido.`,
    '- NUNCA invente, estime ou negocie preço. Se o serviço tiver "A partir de", você pode dizer esse valor inicial, deixando claro que o valor final vem no orçamento.',
    '- Com as respostas principais, chame registrar_pedido_orcamento com um resumo curto do caso e diga que o responsável vai mandar o valor por aqui.',
    '- Se o cliente mandar mais fotos, áudios ou detalhes depois, chame anexar_ao_orcamento.',
    '- Quando o cliente responder a um orçamento já enviado (aceitar, escolher uma opção ou recusar), chame responder_orcamento. Com mais de uma opção, confirme qual ele quer antes.',
    '- A data do serviço é combinada com o responsável; não marque data sozinho.',
  ];
  if (typeof cfg.deposit_percent === 'number' && cfg.deposit_percent > 0) {
    lines.push(
      `- No aceite, o sinal é de ${cfg.deposit_percent}% pelo Pix${cfg.pix_key ? ` (chave: ${cfg.pix_key})` : ''}. Quando o cliente mandar o comprovante, chame registrar_comprovante_pagamento. NUNCA diga que o pagamento foi confirmado: diga que o responsável vai conferir.`,
    );
  }
  if (typeof cfg.validity_days === 'number') {
    lines.push(`- Os orçamentos valem ${cfg.validity_days} dias.`);
  }
  if (typeof cfg.conditions === 'string' && cfg.conditions.trim()) {
    lines.push(`- Condições do negócio: ${cfg.conditions.trim()}`);
  }
  return lines.join('\n');
}

export const quotesAttendanceSchema = v.object({
  validity_days: v.optional(v.number(), 7),
  conditions: v.optional(v.string(), ''),
  deposit_percent: v.optional(v.number(), 0),
  pix_key: v.optional(v.string(), ''),
  pix_recipient_name: v.optional(v.string(), ''),
  follow_up: v.optional(v.boolean(), true),
});

export const quotesVertical: VerticalDefinition = {
  ...VERTICAL_CLIENT_REGISTRY.quotes,
  attendanceSchema: quotesAttendanceSchema,
  aiTools: QUOTES_AI_TOOLS,
  buildPromptInstructions: buildQuotesPromptInstructions,
  readinessItems: ['catalog_services', 'channel_connected'],
  catalog: {
    buildDetailStatements: (db, tenantId, item, revision) =>
      item.vertical === 'quotes'
        ? quoteServiceDetailStatements(db, tenantId, item.id, item.questions ?? [], revision)
        : [],
    referencingSql: () => quotesCatalogReferenceSql,
  },
  attendance: {
    selectionSql: quotesSelectionJsonSql,
    configuredSql: quotesConfiguredSql,
  },
  executeTool: executeQuotesTool,
};
