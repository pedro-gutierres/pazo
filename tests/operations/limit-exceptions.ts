// Todo `LIMIT` acima de 1 que não pagina nem informa o total, com o motivo (AGENTS.md).
export const LIMIT_EXCEPTIONS: ReadonlyArray<{
  file: string;
  limit: number;
  occurrences: number;
  reason: string;
}> = [
  {
    file: 'src/app/workspace/home-charts-repo.ts',
    limit: 3,
    occurrences: 2,
    reason: 'Os três mais pedidos no Início: é um ranking, não uma lista.',
  },
  {
    file: 'src/attendance/owner/owner-questions-repo.ts',
    limit: 10,
    occurrences: 1,
    reason: 'Casos graves no Início, do mais antigo; ao resolver um, o próximo aparece.',
  },
  {
    file: 'src/integrations/integration-connections-repo.ts',
    limit: 20,
    occurrences: 1,
    reason: 'Uma conta do Mercado Pago liga poucos negócios; o aviso de pagamento confere cada um.',
  },
  {
    file: 'src/payments/provider-charges-repo.ts',
    limit: 50,
    occurrences: 1,
    reason: 'Lote por minuto dos links vencidos; o resto vence no minuto seguinte.',
  },
  {
    file: 'src/agenda/calendar-changes-repo.ts',
    limit: 50,
    occurrences: 1,
    reason:
      'Lote por minuto das mudanças da agenda para o Google; o resto fica para o minuto seguinte.',
  },
  {
    file: 'src/integrations/integration-events-repo.ts',
    limit: 20,
    occurrences: 1,
    reason: 'Lote por minuto dos avisos das integrações; o resto fica para o minuto seguinte.',
  },
  {
    file: 'src/integrations/integration-jobs-repo.ts',
    limit: 20,
    occurrences: 1,
    reason:
      'Lote por minuto das chamadas de saída das integrações; o resto fica para o minuto seguinte.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    limit: 5,
    occurrences: 5,
    reason: 'Lote de rotina periódica de reconciliação de planos.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    limit: 5,
    occurrences: 1,
    reason: 'Lote de reprocessamento da inbox de webhooks da Stripe.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    limit: 5,
    occurrences: 1,
    reason: 'Lote de rotina periódica de sincronização de sessões Stripe.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    limit: 100,
    occurrences: 2,
    reason:
      'Listas administrativas de migrações de oferta e revisões pendentes (/api/admin/billing).',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    limit: 10,
    occurrences: 1,
    reason: 'Lote de rotina periódica de envio de avisos de migração.',
  },
  {
    file: 'src/channels/core/dead-letters-repo.ts',
    limit: 10,
    occurrences: 1,
    reason:
      'Amostra recente de falhas em fila no painel de superadmin (acompanhada da contagem total).',
  },
  {
    file: 'src/channels/core/reply-context-repo.ts',
    limit: 20,
    occurrences: 1,
    reason: 'Janela de contexto das últimas 20 mensagens enviada ao motor de IA.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    limit: 101,
    occurrences: 1,
    reason: 'Paginação N+1 das mensagens do WhatsApp.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    limit: 100,
    occurrences: 2,
    reason: 'Janela das 100 mensagens mais recentes e seus anexos no Instagram.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    limit: 51,
    occurrences: 1,
    reason: 'Paginação N+1 da lista de conversas por canal.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    limit: 12,
    occurrences: 1,
    reason: 'Lote de rotina de sincronização/alertas de coexistência WhatsApp.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    limit: 200,
    occurrences: 1,
    reason: 'Lote de rotina de limpeza de batches expirados de importação.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    limit: 30,
    occurrences: 1,
    reason: 'Busca incremental de contatos (autocomplete com filtro digitado).',
  },
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    limit: 1000,
    occurrences: 2,
    reason: 'Lote de rotina de purga de tentativas e requisições antigas de simulação.',
  },
  {
    file: 'src/support/support-repo.ts',
    limit: 100,
    occurrences: 1,
    reason: 'Lote de rotina de purga de conversas antigas do suporte.',
  },
  {
    file: 'src/support/support-repo.ts',
    limit: 1000,
    occurrences: 1,
    reason: 'Lote de rotina de purga de tentativas antigas do suporte.',
  },
  {
    file: 'src/crm/tracking-repo.ts',
    limit: 10,
    occurrences: 1,
    reason: 'Vendas recentes na conversa, acompanhadas do total em count(*).',
  },
  {
    file: 'src/crm/crm-repo.ts',
    limit: 50,
    occurrences: 1,
    reason: 'Paginação com OFFSET do pipeline do Funil.',
  },
  {
    file: 'src/crm/tracking-settings-repo.ts',
    limit: 30,
    occurrences: 1,
    reason: 'Histórico recente de entregas de integração com total em count(*) OVER ().',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    limit: 8,
    occurrences: 1,
    reason: 'Janela de contexto das últimas 8 mensagens para geração de follow-up.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    limit: 100,
    occurrences: 1,
    reason: 'Lote de rotina de recuperação de leases expirados do follow-up.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    limit: 15,
    occurrences: 1,
    reason: 'Lote de rotina de disparo da fila de follow-up.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    limit: 1000,
    occurrences: 1,
    reason: 'Lote de rotina de purga de jobs antigos de follow-up.',
  },
  {
    file: 'src/crm/followup-repo.ts',
    limit: 30,
    occurrences: 1,
    reason: 'Auditoria recente do follow-up com total em count(*) OVER ().',
  },
  {
    file: 'src/payments/charges-repo.ts',
    limit: 100,
    occurrences: 1,
    reason: 'Lista de pagamentos informados pendentes com total em count(*) OVER ().',
  },
  {
    file: 'src/verticals/orders/orders-repo.ts',
    limit: 100,
    occurrences: 2,
    reason:
      'Lista de pedidos do negócio (com ou sem filtro de status) acompanhada de count(*) OVER ().',
  },
  {
    file: 'src/verticals/quotes/quotes-repo.ts',
    limit: 300,
    occurrences: 1,
    reason: 'Lista de orçamentos do negócio acompanhada de count(*) OVER () e aviso na tela.',
  },
  {
    file: 'src/verticals/quotes/quotes-repo.ts',
    limit: 5,
    occurrences: 1,
    reason: 'Orçamentos em andamento de uma conversa, lidos pela IA (uma conversa tem poucos).',
  },
  {
    file: 'src/verticals/quotes/quotes-repo.ts',
    limit: 20,
    occurrences: 1,
    reason: 'Teto de fotos e áudios recentes ligados de uma vez a um orçamento.',
  },
  {
    file: 'src/verticals/quotes/quotes-repo.ts',
    limit: 50,
    occurrences: 1,
    reason: 'Lote da rotina de retomada de orçamentos; o restante sai na próxima rodada.',
  },
  {
    file: 'src/crm/integration-deliveries-repo.ts',
    limit: 1000,
    occurrences: 1,
    reason: 'Lote de rotina de purga de entregas antigas de integração.',
  },
];
