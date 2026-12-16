import { EXPR, type TenantScopeException } from './exception-types';

export const BILLING_EXCEPTIONS: TenantScopeException[] = [
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      "UPDATE plan_offer_migrations SET status='accepted',accepted_at=?2,accepted_by=?3 WHERE id=?1 AND status='offered'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason:
      'acceptMigration carrega openMigration(env, tenant.id) e confere row.id === id sob lock do negócio.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      'SELECT * FROM billing_reviews WHERE resolved_at IS NULL ORDER BY created_at DESC LIMIT 100',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Listagem administrativa global protegida por requireSuperAdmin.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      'UPDATE billing_reviews SET resolved_at=CURRENT_TIMESTAMP WHERE id=?1 AND resolved_at IS NULL',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Resolução superadmin de revisão de cobrança por id PRIMARY KEY.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet: "UPDATE plan_offer_migrations SET status='deferred' WHERE id=?1 AND status='review'",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Resolução superadmin de migração de oferta em revisão por id PRIMARY KEY.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet: 'UPDATE plan_offer_migrations SET status=?2 WHERE id=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations atualiza status da migração por id sob lock do negócio.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      "UPDATE plan_offer_migrations SET status='notice_pending',effective_at=?2,accept_by=?3,email_to=?4",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations reagenda aviso de migração adiada por id.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      'UPDATE plan_offer_migrations SET notice_started_at=COALESCE(notice_started_at,?2) WHERE id=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations registra início do disparo de aviso por id.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet: 'UPDATE plan_offer_migrations SET notice_id=?2,notice_sent_at=?3 WHERE id=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations grava identificador do aviso enviado por id.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet: "UPDATE plan_offer_migrations SET status='offered',notice_delivered_at=?2 WHERE id=?1",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations confirma entrega do aviso por id.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet: "UPDATE plan_offer_migrations SET status='canceled' WHERE id=?1",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations encerra migração não aceita no vencimento por id.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      'UPDATE users SET auto_renew=0,renewal_canceled_at=?2 WHERE id=COALESCE(?1,(SELECT owner_user_id FROM tenants WHERE id=?4)) AND stripe_subscription_id=?3',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcileOfferMigrations atualiza renovação do titular owner_user_id da assinatura.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet:
      "UPDATE plan_offer_migrations SET status='review' WHERE id=?1 AND status IN ('offered','canceled')",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flagMigrationReview encaminha migração pendente para revisão na reconciliação.',
  },
  {
    file: 'src/billing/offer-migrations-repo.ts',
    snippet: 'SELECT * FROM plan_offer_migrations WHERE id=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason:
      'reconcileOfferMigrations relê a migração por id sob withBillingLock(env, row.tenant_id).',
  },
  {
    file: 'src/billing/plans-repo.ts',
    snippet:
      "UPDATE users SET plan_tier='free',plan_offer_id=NULL,commercial_status='free',auto_renew=0 WHERE id=COALESCE(?2,(SELECT owner_user_id FROM tenants WHERE id=?1))",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason:
      'Rebaixa a conta do titular owner_user_id resolvido a partir de tenant.id sob lock de cobrança.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet: 'UPDATE plan_changes SET undo_requested=1 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'change foi localizada antes por openChange(env, tenant.id, userId).',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet: "UPDATE plan_changes SET status='superseded' WHERE id=?1 AND status='applied'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'undoChange atua sobre change já carregada para tenant.id.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      'UPDATE users SET auto_renew=0,renewal_canceled_at=?3 WHERE id=COALESCE(?2,(SELECT owner_user_id FROM tenants WHERE id=?1))',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'finishRenewalCancellation atualiza owner_user_id resolvido do próprio tenant.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      "UPDATE plan_changes SET status='applied',stripe_schedule_id=COALESCE(?2,stripe_schedule_id) WHERE id=?1 AND status='prepared'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'applyPlanChange atualiza change.id já vinculada ao tenant.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      'UPDATE users SET auto_renew=?3,renewal_canceled_at=?4 WHERE id=COALESCE(?2,(SELECT owner_user_id FROM tenants WHERE id=?1))',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'applyPlanChange atualiza owner_user_id resolvido do próprio tenant.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      'UPDATE users SET auto_renew=1,renewal_canceled_at=NULL WHERE id=COALESCE(?2,(SELECT owner_user_id FROM tenants WHERE id=?1))',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'changeRenewal atualiza owner_user_id resolvido do próprio tenant.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      'UPDATE users SET renewal_canceled_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND auto_renew=0',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'reconcilePlanChanges marca renewal_canceled_at no titular owner_user_id do tenant.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      "UPDATE plan_changes SET status='completed' WHERE plan_tier='free' AND status='applied'",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcilePlanChanges conclui mudanças vencidas para Free em todos os negócios.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet:
      "UPDATE checkout_intents SET transaction_id=?2,status=?3 WHERE id=?1 AND status='pending' AND transaction_id IS NULL",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcilePlanChanges reconcilia intenções de checkout pendentes sob withBillingLock.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet: "SELECT * FROM plan_changes WHERE status='prepared' ORDER BY created_at LIMIT 5",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcilePlanChanges busca mudanças preparadas para aplicar na Stripe.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet: "UPDATE plan_changes SET status='failed' WHERE id=?1 AND status='prepared'",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcilePlanChanges marca falha em mudança vencida não confirmada.',
  },
  {
    file: 'src/billing/plan-changes-repo.ts',
    snippet: "SELECT * FROM plan_changes WHERE status='applied' AND undo_requested=1 LIMIT 5",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'reconcilePlanChanges processa pedidos pendentes de reversão de mudança.',
  },
  {
    file: 'src/billing/plans-repo.ts',
    snippet: `SELECT o.* FROM users u JOIN plan_offers o ON o.id=${EXPR} WHERE u.id=?1`,
    category: 'chave globalmente única no schema',
    reason: 'Carrega oferta do titular por users.id PRIMARY KEY.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet:
      'UPDATE users SET billing_lock_token=?2,billing_lock_until=?3 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND billing_lock_until<=?4',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'acquireTenantBillingLock adquire lock de cobrança na conta do titular do negócio.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet:
      'UPDATE users SET billing_lock_until=0,billing_lock_token=NULL WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND billing_lock_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'releaseTenantBillingLock libera lock de cobrança conferindo billing_lock_token.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet:
      'UPDATE users SET billing_recheck_at=?2 WHERE id=(SELECT owner_user_id FROM tenants WHERE id=?1) AND billing_recheck_at<=?3',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'claimTenantRenewalRecheck agenda nova verificação na conta do titular do negócio.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet: 'SELECT price_id,expected_amount FROM plan_changes WHERE subscription_id=?1',
    category: 'webhook da Stripe',
    reason: 'Valida fatura paga contra mudança agendada da subscription_id da Stripe.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet:
      'SELECT transaction_id FROM billing_payments WHERE subscription_id=?1 AND starts_at<?3 AND ends_at>?2',
    category: 'webhook da Stripe',
    reason: 'Verifica pagamento sobreposto da mesma subscription_id no webhook da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: 'UPDATE users SET paid_access_revoked=EXISTS(',
    category: 'webhook da Stripe',
    reason: 'Atualiza revogação por reembolso ou disputa via paid_transaction_id da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: 'SELECT transaction_id FROM billing_payments WHERE transaction_id IN (?1,?2,?3)',
    category: 'webhook da Stripe',
    reason: 'Localiza pagamento pelos identificadores de transação da Stripe.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet: "UPDATE checkout_intents SET status='failed' WHERE id=?1 AND status='pending'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'existing foi carregada para tenant.id sob lock antes de encerrar a intenção anterior.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet: 'SELECT email FROM users WHERE id=?1',
    category: 'chave globalmente única no schema',
    reason: 'Lê e-mail do titular por users.id PRIMARY KEY ao abrir sessão de checkout.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet:
      "UPDATE checkout_intents SET status='failed' WHERE id=?1 AND transaction_id IS NULL AND status='pending'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Cancela intenção recém-criada para tenant.id quando a criação da sessão falha.',
  },
  {
    file: 'src/billing/stripe-checkout-repo.ts',
    snippet: 'UPDATE checkout_intents SET transaction_id=?2 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Vincula session.id à intenção recém-criada para tenant.id.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: 'SELECT * FROM checkout_intents WHERE id=?1',
    category: 'webhook da Stripe',
    reason:
      'Localiza intenção de checkout referenciada nos metadados da Stripe e valida intent.tenant_id.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: 'SELECT * FROM checkout_intents WHERE transaction_id=?1',
    category: 'webhook da Stripe',
    reason: 'Localiza intenção de checkout pelo ID da sessão da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: 'SELECT event_id FROM billing_events WHERE event_id=?1',
    category: 'webhook da Stripe',
    reason: 'Deduplica eventos da Stripe por billing_events.event_id PRIMARY KEY.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet:
      'UPDATE users SET paid_transaction_id=?2 WHERE id=COALESCE(?1,(SELECT owner_user_id FROM tenants WHERE id=?6)) AND stripe_subscription_id=?3',
    category: 'webhook da Stripe',
    reason: 'Registra transação paga na conta do titular durante evento da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet:
      'UPDATE users SET commercial_status=?2,plan_status=?3,stripe_customer_id=?4,stripe_subscription_id=?5',
    category: 'webhook da Stripe',
    reason: 'Sincroniza estado comercial da assinatura da Stripe na conta do titular.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: "UPDATE checkout_intents SET status='completed' WHERE id=?1 AND ?2 IS NOT NULL",
    category: 'webhook da Stripe',
    reason: 'Conclui intenção de checkout já validada contra o negócio no evento da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet:
      "UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND status IN ('prepared','applied') AND plan_tier=?2",
    category: 'webhook da Stripe',
    reason: 'Conclui mudança de plano associada à assinatura da Stripe do titular.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet:
      "UPDATE plan_changes SET status='completed' WHERE user_id=?1 AND plan_tier='free' AND status='applied'",
    category: 'webhook da Stripe',
    reason: 'Conclui transição vencida para Free do titular ao processar evento da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet: 'SELECT event_id FROM stripe_webhook_inbox WHERE environment=?1',
    category: 'webhook da Stripe',
    reason: 'Fila de entrada de webhooks da Stripe pendentes por ambiente.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet:
      "UPDATE stripe_webhook_inbox SET status='processing',attempts=attempts+1,lease_until=?3,lease_token=?4",
    category: 'webhook da Stripe',
    reason: 'Adquire lease de processamento por event_id PRIMARY KEY na inbox da Stripe.',
  },
  {
    file: 'src/billing/stripe-events-repo.ts',
    snippet:
      'UPDATE stripe_webhook_inbox SET status=?3,last_error_code=?4,next_attempt_at=?5,lease_token=NULL,lease_until=0',
    category: 'webhook da Stripe',
    reason: 'Finaliza item da inbox da Stripe por event_id e lease_token.',
  },
];
