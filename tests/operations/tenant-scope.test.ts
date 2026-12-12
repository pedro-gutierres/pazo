import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

const EXPR = '$' + '{...}';

type ExceptionCategory =
  | 'rotina de manutenção ou fila sobre todos os negócios'
  | 'webhook da Stripe'
  | 'aviso de integração que chega sem o negócio'
  | 'linha localizada antes por negócio e atualizada por ID interno ou lease_token'
  | 'chave globalmente única no schema'
  | 'SQL dinâmico cujo WHERE já inclui tenant_id';

interface TenantScopeException {
  file: string;
  snippet: string;
  category: ExceptionCategory;
  reason: string;
  occurrences?: number;
}

interface SqlLiteral {
  text: string;
  line: number;
}

interface AuditFinding {
  file: string;
  line: number;
  tables: string[];
  sql: string;
}

const REGEX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'instanceof',
  'in',
  'of',
  'await',
  'yield',
  'new',
  'else',
  'do',
  'as',
  'satisfies',
]);

const SQL_START = /^\s*(?:SELECT|UPDATE|DELETE|WITH)\b/i;
const TABLE_REFERENCE =
  /\b(?:FROM|JOIN|UPDATE(?:\s+OR\s+(?:IGNORE|REPLACE|ROLLBACK|ABORT|FAIL))?)\s+(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?[`"[]?([a-zA-Z_][a-zA-Z0-9_]*)[`"\]]?/gi;

const EXCEPTIONS: TenantScopeException[] = [
  // src/integrations/
  {
    file: 'src/integrations/integration-connections-repo.ts',
    snippet: 'SELECT * FROM integration_connections WHERE provider=?1 AND external_account_id=?2',
    category: 'aviso de integração que chega sem o negócio',
    reason:
      'O aviso do Mercado Pago só traz a conta do vendedor; a cobrança confere o negócio depois.',
  },
  {
    file: 'src/integrations/integration-events-repo.ts',
    snippet: "SELECT id FROM integration_events WHERE status='pending' AND next_attempt_at<=?1",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Lote por minuto dos avisos das integrações de todos os negócios.',
  },
  {
    file: 'src/integrations/integration-events-repo.ts',
    snippet: 'UPDATE integration_events SET lease_until=?3,attempts=attempts+1 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Reserva o aviso escolhido pelo lote pelo id PRIMARY KEY.',
  },
  {
    file: 'src/integrations/integration-events-repo.ts',
    snippet: 'UPDATE integration_events SET status=?2,last_error_code=?3,finished_at=?4',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Encerra o aviso reservado pelo id PRIMARY KEY.',
  },
  {
    file: 'src/integrations/integration-events-repo.ts',
    snippet:
      'UPDATE integration_events SET last_error_code=?2,next_attempt_at=?3,lease_until=0 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Reagenda o aviso reservado pelo id PRIMARY KEY.',
  },
  {
    file: 'src/integrations/integration-events-repo.ts',
    snippet: 'DELETE FROM integration_events WHERE finished_at IS NOT NULL AND finished_at<?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Limpeza do histórico antigo de avisos de todos os negócios.',
  },
  {
    file: 'src/agenda/calendar-changes-repo.ts',
    snippet: 'DELETE FROM agenda_calendar_changes WHERE id IN (SELECT value FROM json_each(?1))',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Cron de minuto apaga as anotações do lote que acabou de levar ao Google, pelo id.',
  },
  {
    file: 'src/agenda/external-busy-repo.ts',
    snippet: 'DELETE FROM agenda_external_busy WHERE day<?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Cron de hora apaga o ocupado do Google de dias que já passaram, de todos os negócios.',
  },
  {
    file: 'src/integrations/integration-jobs-repo.ts',
    snippet: "SELECT id FROM integration_jobs WHERE status='pending' AND next_attempt_at<=?1",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Lote por minuto das chamadas de saída de todos os negócios.',
  },
  {
    file: 'src/integrations/integration-jobs-repo.ts',
    snippet: 'UPDATE integration_jobs SET lease_until=?3,attempts=attempts+1,rerun=0 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Reserva a chamada escolhida pelo lote pelo id PRIMARY KEY.',
  },
  {
    file: 'src/integrations/integration-jobs-repo.ts',
    snippet: "UPDATE integration_jobs SET status=CASE WHEN rerun=1 THEN 'pending' ELSE ?2 END",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Encerra a chamada reservada pelo id PRIMARY KEY.',
  },
  {
    file: 'src/integrations/integration-jobs-repo.ts',
    snippet:
      'UPDATE integration_jobs SET last_error_code=?2,next_attempt_at=?3,lease_until=0 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Reagenda a chamada reservada pelo id PRIMARY KEY.',
  },
  {
    file: 'src/integrations/integration-jobs-repo.ts',
    snippet: 'DELETE FROM integration_jobs WHERE finished_at IS NOT NULL AND finished_at<?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Limpeza do histórico antigo de chamadas de todos os negócios.',
  },
  {
    file: 'src/integrations/integration-oauth-states-repo.ts',
    snippet: 'DELETE FROM oauth_states WHERE expires_at<=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Remove estados OAuth vencidos de todos os negócios.',
    occurrences: 2,
  },
  {
    file: 'src/integrations/integration-oauth-states-repo.ts',
    snippet: 'SELECT * FROM oauth_states WHERE state_hash=?1 AND provider=?2',
    category: 'chave globalmente única no schema',
    reason:
      'state_hash é PRIMARY KEY; o negócio vem do próprio state (retorno do serviço sem sessão).',
  },
  {
    file: 'src/integrations/integration-oauth-states-repo.ts',
    snippet: 'UPDATE oauth_states SET pending_tokens_enc=?3 WHERE state_hash=?1',
    category: 'chave globalmente única no schema',
    reason: 'state_hash é PRIMARY KEY; o negócio vem do próprio state.',
  },
  {
    file: 'src/integrations/integration-oauth-states-repo.ts',
    snippet: 'UPDATE oauth_states SET consumed_at=?4 WHERE state_hash=?1',
    category: 'chave globalmente única no schema',
    reason: 'state_hash é PRIMARY KEY e o consumo exige o mesmo user_id que criou o state.',
  },
  {
    file: 'src/integrations/integration-oauth-states-repo.ts',
    snippet: 'UPDATE oauth_states SET pending_tokens_enc=NULL WHERE state_hash=?1',
    category: 'chave globalmente única no schema',
    reason: 'state_hash é PRIMARY KEY; limpa o token pendente do state já consumido.',
  },
  // src/account/
  {
    file: 'src/account/team-invites-repo.ts',
    snippet:
      'FROM team_invites i JOIN users u ON u.id = i.invited_by_user_id WHERE i.team_id = ?1 AND i.token_hash = ?2',
    category: 'chave globalmente única no schema',
    reason:
      'Convite localizado por token_hash UNIQUE e usuário convidador por users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/team-invites-repo.ts',
    snippet: 'UPDATE users SET slug = ?1 WHERE id = ?2',
    category: 'chave globalmente única no schema',
    reason: 'Atualiza slug da conta de usuário pelo users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/team-repo.ts',
    snippet: 'FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ?1',
    category: 'chave globalmente única no schema',
    reason: 'Lista membros da equipe da conta juntando users pelo users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet: 'SELECT * FROM users WHERE email = ?1',
    category: 'chave globalmente única no schema',
    reason: 'Busca conta de usuário por users.email UNIQUE.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet: 'SELECT * FROM users WHERE id = ?1',
    category: 'chave globalmente única no schema',
    reason: 'Busca conta de usuário por users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet:
      'UPDATE users SET password_hash = ?1, session_version = session_version + 1 WHERE id = ?2',
    category: 'chave globalmente única no schema',
    reason: 'Atualiza senha da conta pelo users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet: 'UPDATE users SET email = ?1, session_version = session_version + 1 WHERE id = ?2',
    category: 'chave globalmente única no schema',
    reason: 'Atualiza e-mail da conta pelo users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet: 'UPDATE users SET session_version = session_version + 1 WHERE id = ?1',
    category: 'chave globalmente única no schema',
    reason: 'Invalida sessões da conta pelo users.id PRIMARY KEY.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet:
      'UPDATE users SET password_hash = ?1, session_version = session_version + 1 WHERE email = ?2',
    category: 'chave globalmente única no schema',
    reason: 'Redefine senha da conta por users.email UNIQUE.',
  },
  {
    file: 'src/account/users-repo.ts',
    snippet: 'UPDATE users SET slug = ?1 WHERE id = ?2',
    category: 'chave globalmente única no schema',
    reason: 'Define slug da conta pelo users.id PRIMARY KEY.',
  },

  // src/agenda/
  {
    file: 'src/agenda/attendance-outcome-repo.ts',
    snippet: "UPDATE appointments SET status='completed',payment_status=NULL",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason:
      'concludeForgottenAttendance encerra atendimentos sem confirmação após 14 dias em todos os negócios.',
  },
  {
    file: 'src/agenda/professionals-repo.ts',
    snippet: `UPDATE agenda_schedules SET ${EXPR} WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'updateProfessional monta where iniciando com person_id e tenant_id obrigatórios.',
  },

  // src/attendance/
  {
    file: 'src/attendance/simulation-repo.ts',
    snippet: `SELECT payload_hash,status,lease_until,reply FROM attendance_simulation_requests WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 AND user_id=?2 AND request_id=?3.',
  },
  {
    file: 'src/attendance/simulation-repo.ts',
    snippet: `UPDATE attendance_simulation_requests SET status='pending',lease=?4,lease_until=?5,updated_at=?6 WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 na retomada de simulação.',
  },
  {
    file: 'src/attendance/simulation-repo.ts',
    snippet: `UPDATE attendance_simulation_requests SET status='completed',updated_at=?5,reply=?6 WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 ao concluir simulação.',
  },
  {
    file: 'src/attendance/simulation-repo.ts',
    snippet: `UPDATE attendance_simulation_requests SET status='failed',updated_at=?5 WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 ao marcar falha na simulação.',
  },
  {
    file: 'src/attendance/simulation-repo.ts',
    snippet: 'DELETE FROM attendance_simulation_attempts WHERE rowid IN',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeExpiredSimulationData limpa tentativas antigas de simulação em lote.',
  },
  {
    file: 'src/attendance/simulation-repo.ts',
    snippet: 'DELETE FROM attendance_simulation_requests WHERE rowid IN',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeExpiredSimulationData limpa requisições antigas de simulação em lote.',
  },

  // src/billing/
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
    file: 'src/agenda/returns-repo.ts',
    snippet:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: o trecho guarda o SQL como está no código.
      "UPDATE agenda_returns SET status='canceled' WHERE (status='checkin_sent' AND julianday(checkin_sent_at) < julianday(?1) - ${...}) OR (status='consented' AND due_on < date(?1, '-${...} days'))",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason:
      'expireReturns encerra, uma vez por dia, "como foi?" sem resposta e retornos vencidos de todos os negócios.',
  },
  {
    file: 'src/attendance/owner-questions-repo.ts',
    snippet:
      'SELECT u.email, u.slug AS owner_slug, t.slug AS workspace_slug, t.name AS workspace_name FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason:
      'graveNoticeTarget lê o titular owner_user_id do próprio tenant para o e-mail de caso grave.',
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

  // src/channels/
  {
    file: 'src/channels/core/ai-auto-resume-repo.ts',
    snippet:
      'UPDATE conversations SET ai_paused=0,handoff_reason=NULL,handoff_at=NULL,ai_resume_at=NULL',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason:
      'resumeUnansweredHandoffs reativa IA após 12h sem resposta humana em todos os negócios.',
  },
  {
    file: 'src/channels/core/ai-auto-resume-repo.ts',
    snippet: `UPDATE conversations SET ai_resume_at=NULL WHERE ${EXPR}`,
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'resumeUnansweredHandoffs limpa ai_resume_at vencido quando a equipe já respondeu.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    snippet: 'UPDATE conversations SET contact_id=COALESCE(contact_id,?3)',
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'Subconsulta match filtra conversations por tenant_id=?1 AND channel_account_id=?2.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    snippet: `SELECT ${EXPR} FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id WHERE c.id=(${EXPR})`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'Subconsulta match filtra conversations por tenant_id=?1 AND channel_account_id=?2.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    snippet: 'SELECT status FROM messages WHERE channel_account_id=?1 AND external_message_id=?2',
    category: 'chave globalmente única no schema',
    reason: 'idx_messages_external garante unicidade de (channel_account_id, external_message_id).',
  },
  {
    file: 'src/channels/core/conversations-repo.ts',
    snippet:
      'SELECT body, media_key, media_mime, media_type FROM messages WHERE wa_message_id = ?1',
    category: 'chave globalmente única no schema',
    reason: 'messages.wa_message_id possui restrição UNIQUE no schema.',
  },
  {
    file: 'src/channels/core/conversations-repo.ts',
    snippet:
      'UPDATE messages SET body = ?2, media_key = ?3, media_mime = ?4, media_type = ?5 WHERE wa_message_id = ?1',
    category: 'chave globalmente única no schema',
    reason: 'messages.wa_message_id possui restrição UNIQUE no schema.',
  },
  {
    file: 'src/channels/core/conversations-repo.ts',
    snippet: "UPDATE messages SET status = 'answered' WHERE wa_message_id = ?1",
    category: 'chave globalmente única no schema',
    reason: 'messages.wa_message_id possui restrição UNIQUE no schema.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: "UPDATE channel_accounts SET access_token_enc=NULL,health_status='disconnected'",
    category: 'chave globalmente única no schema',
    reason:
      'Aviso da Meta pela WABA: idx_connected_channel_account torna o número conectado único entre negócios.',
  },
  {
    file: 'src/channels/instagram/instagram-accounts-repo.ts',
    snippet:
      "FROM channel_accounts WHERE channel='instagram' AND external_account_id=?1 AND status='connected'",
    category: 'chave globalmente única no schema',
    reason:
      'idx_connected_channel_account garante conta Instagram conectada única por external_account_id.',
  },
  {
    file: 'src/channels/instagram/instagram-echo-repo.ts',
    snippet:
      "SELECT id FROM messages WHERE channel_account_id=?1 AND external_message_id=?2 AND wa_origin='business_app'",
    category: 'chave globalmente única no schema',
    reason: 'idx_messages_external garante unicidade de (channel_account_id, external_message_id).',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet:
      "UPDATE whatsapp_sync SET status='failed',updated_at=?1 WHERE (status='pending' AND deadline<=?1)",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Rotina que expira sincronizações de Coexistência vencidas em todos os negócios.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'SELECT done FROM whatsapp_import_batches WHERE object_key=?1',
    category: 'chave globalmente única no schema',
    reason: 'object_key é PRIMARY KEY de whatsapp_import_batches e inclui tenant_id no caminho.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'UPDATE whatsapp_import_batches SET lease_until=?2,lease_token=?3 WHERE object_key=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Consumidor da fila pazo-whatsapp-import adquire lease por object_key PRIMARY KEY.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'SELECT 1 AS busy FROM whatsapp_import_batches WHERE object_key=?1 AND done=0',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Consumidor da fila verifica lote em processamento por object_key PRIMARY KEY.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet:
      'UPDATE whatsapp_import_batches SET position=?3 WHERE object_key=?1 AND lease_token=?2',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Consumidor da fila avança posição do lote com object_key e lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'UPDATE whatsapp_import_batches SET done=1 WHERE object_key=?1 AND lease_token=?2',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Consumidor da fila conclui lote com object_key e lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet:
      'UPDATE whatsapp_import_batches SET lease_until=0,lease_token=NULL WHERE object_key=?1 AND lease_token=?2',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Consumidor da fila libera lease do lote com object_key e lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'DELETE FROM whatsapp_signup_attempts WHERE expires_at<=?1 AND lease_until<=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeWhatsAppSignupData limpa tentativas de conexão expiradas.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'SELECT object_key FROM whatsapp_import_batches WHERE expires_at<=?1 LIMIT 200',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeWhatsAppSignupData seleciona lotes expirados para limpeza.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-coexistence-repo.ts',
    snippet: 'DELETE FROM whatsapp_import_batches WHERE object_key=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeWhatsAppSignupData apaga lote expirado por object_key PRIMARY KEY.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-health-repo.ts',
    snippet:
      'UPDATE whatsapp_health_alerts SET finished_at=?1 WHERE finished_at IS NULL AND created_at<=?2',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushWhatsAppAlerts encerra alertas antigos pendentes em todos os negócios.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-health-repo.ts',
    snippet: 'UPDATE whatsapp_health_alerts SET lease_until=?2,attempts=attempts+1 WHERE id=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushWhatsAppAlerts adquire lease de envio por id PRIMARY KEY.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-health-repo.ts',
    snippet:
      'UPDATE whatsapp_health_alerts SET finished_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushWhatsAppAlerts conclui alerta enviado conferindo id e lease_until.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-health-repo.ts',
    snippet:
      'UPDATE whatsapp_health_alerts SET next_attempt_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushWhatsAppAlerts reagenda tentativa conferindo id e lease_until.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-inbound-repo.ts',
    snippet:
      'UPDATE conversations SET last_inbound_msg_id=(SELECT id FROM messages WHERE conversation_id=?1 AND external_message_id=?2), reply_scheduled_for=?3 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'conversation já foi localizada para tenantId antes de atualizar por conversation.id.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-inbound-repo.ts',
    snippet: `SELECT ${EXPR} FROM messages WHERE conversation_id=?1 AND external_message_id=?2`,
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Lê a mensagem recém-gravada na conversation já validada para tenantId.',
    occurrences: 2,
  },
  {
    file: 'src/channels/whatsapp/whatsapp-inbound-repo.ts',
    snippet: 'UPDATE messages SET media_lease_token=?2,media_lease_until=?3 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'claimMedia adquire lease sobre messages.id já localizado no negócio.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-inbound-repo.ts',
    snippet:
      'UPDATE messages SET media_lease_until=NULL,media_lease_token=NULL WHERE id=?1 AND media_lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'releaseMedia libera lease conferindo messages.id e media_lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-inbound-repo.ts',
    snippet:
      'UPDATE messages SET body=?3,media_key=?4,media_mime=?5,media_type=?6,audio_unavailable=?7,media_prepared=1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'completeMedia grava mídia conferindo messages.id e media_lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-replies-repo.ts',
    snippet:
      'UPDATE conversations SET handoff_reason=?7,handoff_at=?6,ai_paused=1,reply_scheduled_for=NULL',
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'pauseGuard exige id=?1 AND tenant_id=?4 e ownsRun().',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-replies-repo.ts',
    snippet: `UPDATE conversations SET reply_scheduled_for=NULL WHERE id=?1 AND last_inbound_msg_id=?2 AND ${EXPR}`,
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Limpa agendamento da conversa validada exigindo ownsRun() com lease_token ativo.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-signup-repo.ts',
    snippet: 'UPDATE whatsapp_signup_attempts SET token_enc=?3,phone_number_id=?4',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'attempt adquirida com tenant_id=?2 e atualizada por id e lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-signup-repo.ts',
    snippet:
      'DELETE FROM whatsapp_signup_attempts WHERE phone_number_id=?1 AND expires_at<=?2 AND lease_until<=?2',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Remove tentativas expiradas e sem lease antes de vincular phone_number_id.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-signup-repo.ts',
    snippet: 'UPDATE whatsapp_signup_attempts SET subscribed=1 WHERE id=?1 AND lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'attempt adquirida para tenant.id e atualizada por id e lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-signup-repo.ts',
    snippet: 'UPDATE whatsapp_signup_attempts SET registered=1 WHERE id=?1 AND lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'attempt adquirida para tenant.id e atualizada por id e lease_token.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-signup-repo.ts',
    snippet: 'DELETE FROM whatsapp_signup_attempts WHERE id=?1 AND lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Remove attempt do próprio tenant.id por id e lease_token ao concluir ou falhar.',
    occurrences: 2,
  },
  {
    file: 'src/channels/whatsapp/whatsapp-signup-repo.ts',
    snippet:
      'UPDATE whatsapp_signup_attempts SET lease_until=0,lease_token=NULL WHERE id=?1 AND lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Libera lease da attempt do próprio tenant.id por id e lease_token.',
  },

  // src/crm/
  {
    file: 'src/crm/crm-repo.ts',
    snippet: `UPDATE conversations SET crm_stage_id=?4,stage_updated_at=datetime('now') WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'occupants inicia com tenant_id=?1 ao realocar estágio removido.',
  },
  {
    file: 'src/crm/crm-repo.ts',
    snippet: `UPDATE conversations SET ${EXPR} WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'guard inicia com tenant_id=?1, id=?2 e channel=?3.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet:
      "UPDATE followup_jobs SET status='processing',lease_token=?2,lease_until=?3,updated_at=?4",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'Consumidor de follow-up adquire lease do job vencido por id PRIMARY KEY.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet: "UPDATE followup_jobs SET status=CASE WHEN stop_after_send=1 AND ?3='pending'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'settle atualiza job em processamento exigindo id e lease_token.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet:
      "UPDATE followup_jobs SET status='sent',sent_message_id=?3,updated_at=?4,lease_token=NULL",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'saveSent conclui envio do job exigindo id e lease_token.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet:
      "UPDATE followup_jobs SET rendered_body=?3 WHERE id=?1 AND lease_token=?2 AND status='processing'",
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'contextualText salva texto gerado no job exigindo id e lease_token.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet:
      'UPDATE followup_jobs SET attempts=attempts+1 WHERE id=?1 AND lease_token=?2 AND sending_at IS NULL',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Contabiliza tentativa de preparação exigindo id e lease_token.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet: "UPDATE followup_jobs SET status='failed',last_error='delivery_uncertain'",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'processFollowups marca envios com lease vencido como delivery_uncertain.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet:
      "SELECT id FROM followup_jobs WHERE status IN ('pending','processing') AND sending_at IS NULL",
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'processFollowups seleciona próximos jobs vencidos em todos os negócios.',
  },
  {
    file: 'src/crm/followup-processing-repo.ts',
    snippet: 'DELETE FROM followup_jobs WHERE id IN(SELECT id FROM followup_jobs',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeFollowups remove jobs finalizados há mais de 30 dias.',
  },
  {
    file: 'src/crm/integration-deliveries-repo.ts',
    snippet: 'SELECT 1 AS valid FROM integration_deliveries WHERE id=?1 AND lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Confere lease_token ativo da entrega antes do envio externo.',
  },
  {
    file: 'src/crm/integration-deliveries-repo.ts',
    snippet: 'UPDATE integration_deliveries SET attempts=attempts+1,lease_until=?2,lease_token=?3',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'processDelivery adquire lease da entrega pendente por id PRIMARY KEY.',
  },
  {
    file: 'src/crm/integration-deliveries-repo.ts',
    snippet: 'UPDATE integration_deliveries SET status=?3,http_status=?4,error_code=?5',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'processDelivery registra desfecho da entrega exigindo id e lease_token.',
  },
  {
    file: 'src/crm/integration-deliveries-repo.ts',
    snippet: 'DELETE FROM integration_deliveries WHERE id IN (',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeIntegrationDeliveries remove entregas concluídas há mais de 30 dias.',
  },

  // src/rules/
  {
    file: 'src/rules/rules-repo.ts',
    snippet: 'AS professional_active FROM rules r',
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'Fragmento rowWithProfessional usado em findRule com WHERE r.tenant_id=?1 AND r.id=?2.',
  },

  // src/support/
  {
    file: 'src/support/support-repo.ts',
    snippet:
      'FROM support_threads th JOIN users u ON u.id=th.user_id WHERE th.user_id=?1 AND th.id=?2',
    category: 'chave globalmente única no schema',
    reason: 'Suporte da plataforma filtra conversa pela conta do usuário (users.id PRIMARY KEY).',
  },
  {
    file: 'src/support/support-repo.ts',
    snippet:
      'FROM support_threads th JOIN users u ON u.id=th.user_id WHERE th.user_id=?1 AND th.updated_at>?2',
    category: 'chave globalmente única no schema',
    reason: 'Suporte da plataforma lista conversas pela conta do usuário (users.id PRIMARY KEY).',
  },
];

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function loadTenantTables(schemaPath: string): Set<string> {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(fs.readFileSync(schemaPath, 'utf8'));
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const withTenantId = new Set<string>();
    for (const { name } of tables) {
      const cols = db.prepare(`PRAGMA table_info(${name})`).all() as { name: string }[];
      if (cols.some((col) => col.name === 'tenant_id')) {
        withTenantId.add(name.toLowerCase());
      }
    }
    return withTenantId;
  } finally {
    db.close();
  }
}

function extractLiterals(source: string): SqlLiteral[] {
  const literals: SqlLiteral[] = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  let canRegex = true;

  function scanRegex() {
    i++;
    let inClass = false;
    while (i < len) {
      const ch = source[i];
      if (ch === '\n') break;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '[') inClass = true;
      else if (ch === ']') inClass = false;
      else if (ch === '/' && !inClass) {
        i++;
        while (i < len && /[a-z]/i.test(source[i])) i++;
        break;
      }
      i++;
    }
    canRegex = false;
  }

  function scanQuote(quote: string) {
    const startLine = line;
    i++;
    let val = '';
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] === '\n') line++;
        val += ch + (source[i + 1] || '');
        i += 2;
        continue;
      }
      if (ch === quote) {
        i++;
        break;
      }
      if (ch === '\n') line++;
      val += ch;
      i++;
    }
    literals.push({ text: val, line: startLine });
    canRegex = false;
  }

  function scanTemplate() {
    const startLine = line;
    i++;
    let val = '';
    while (i < len) {
      const ch = source[i];
      if (ch === '\\') {
        if (source[i + 1] === '\n') line++;
        val += ch + (source[i + 1] || '');
        i += 2;
        continue;
      }
      if (ch === '`') {
        i++;
        break;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        val += EXPR;
        canRegex = true;
        scanTokens(true);
        continue;
      }
      if (ch === '\n') line++;
      val += ch;
      i++;
    }
    literals.push({ text: val, line: startLine });
    canRegex = false;
  }

  function scanTokens(inInterpolation: boolean) {
    let depth = 1;
    while (i < len) {
      const ch = source[i];
      if (ch === '\n') {
        line++;
        i++;
        continue;
      }
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '/') {
        i += 2;
        while (i < len && source[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
          if (source[i] === '\n') line++;
          i++;
        }
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        scanQuote(ch);
        continue;
      }
      if (ch === '`') {
        scanTemplate();
        continue;
      }
      if (ch === '/' && canRegex) {
        scanRegex();
        continue;
      }
      if (inInterpolation) {
        if (ch === '{') {
          depth++;
          canRegex = true;
          i++;
          continue;
        }
        if (ch === '}') {
          depth--;
          i++;
          if (depth === 0) return;
          canRegex = false;
          continue;
        }
      }
      if (/[a-zA-Z_$]/.test(ch)) {
        let word = '';
        while (i < len && /[a-zA-Z0-9_$]/.test(source[i])) word += source[i++];
        canRegex = REGEX_KEYWORDS.has(word);
        continue;
      }
      if (/[0-9]/.test(ch)) {
        while (i < len && /[0-9a-fA-FxXoObBn_.]/.test(source[i])) i++;
        canRegex = false;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}') {
        canRegex = false;
        i++;
        continue;
      }
      if ((ch === '+' && source[i + 1] === '+') || (ch === '-' && source[i + 1] === '-')) {
        canRegex = false;
        i += 2;
        continue;
      }
      if (ch === '!' && !canRegex) {
        i++;
        continue;
      }
      canRegex = true;
      i++;
    }
  }

  scanTokens(false);
  return literals;
}

function listBackendFiles(rootDir: string, clientDir: string): string[] {
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (path.resolve(full) === path.resolve(clientDir)) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        files.push(path.relative(process.cwd(), full).replaceAll(path.sep, '/'));
      }
    }
  }
  walk(rootDir);
  return files.sort();
}

function auditSources(
  files: { file: string; source: string }[],
  tenantTables: Set<string>,
  exceptions: TenantScopeException[],
) {
  const hits = new Map<TenantScopeException, number>(exceptions.map((entry) => [entry, 0]));
  const unapproved: AuditFinding[] = [];
  const ambiguous: { finding: AuditFinding; matches: TenantScopeException[] }[] = [];

  for (const { file, source } of files) {
    for (const literal of extractLiterals(source)) {
      if (!SQL_START.test(literal.text)) continue;
      const cleanSql = literal.text.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
      const touched = new Set<string>();
      for (const match of cleanSql.matchAll(TABLE_REFERENCE)) {
        const table = match[1].toLowerCase();
        if (tenantTables.has(table)) touched.add(table);
      }
      if (!touched.size || /\btenant_id\b/i.test(cleanSql)) continue;

      const normalizedSql = normalizeWhitespace(literal.text);
      const finding: AuditFinding = {
        file,
        line: literal.line,
        tables: [...touched].sort(),
        sql: normalizedSql,
      };
      const matched = exceptions.filter(
        (entry) =>
          entry.file === file && normalizedSql.includes(normalizeWhitespace(entry.snippet)),
      );
      if (matched.length === 0) {
        unapproved.push(finding);
      } else if (matched.length > 1) {
        ambiguous.push({ finding, matches: matched });
      } else {
        hits.set(matched[0], (hits.get(matched[0]) ?? 0) + 1);
      }
    }
  }

  const mismatchedCounts = exceptions
    .map((entry) => ({
      entry,
      expected: entry.occurrences ?? 1,
      actual: hits.get(entry) ?? 0,
    }))
    .filter(({ expected, actual }) => actual !== expected);

  return { unapproved, ambiguous, mismatchedCounts };
}

test('Consultas SQL em tabelas com tenant_id filtram por negócio ou têm exceção revisada', () => {
  const tenantTables = loadTenantTables(path.resolve('migrations/0001_schema.sql'));
  assert.equal(tenantTables.size, 75);
  for (const required of [
    'agenda_config',
    'agenda_returns',
    'agenda_attendance',
    'agenda_schedules',
    'agenda_service_details',
    'appointments',
    'attendance_settings',
    'attendance_owner_questions',
    'attendance_grave_cases',
    'business_addons',
    'business_people',
    'catalog_items',
    'contact_addresses',
    'contacts',
    'store_attendance',
    'store_product_details',
    'orders_attendance',
    'order_option_groups',
    'order_options',
    'order_delivery_zones',
    'orders',
    'order_items',
    'order_drafts',
    'quotes_attendance',
    'quote_service_details',
    'quotes',
    'quote_options',
    'quote_media',
    'channel_settings',
    'consultive_channel_rules',
    'conversations',
    'rules',
    'messages',
    'followup_jobs',
    'integration_connections',
    'integration_events',
    'integration_jobs',
  ]) {
    assert.ok(tenantTables.has(required), `Tabela esperada ausente: ${required}`);
  }

  const backendFiles = listBackendFiles(path.resolve('src'), path.resolve('src/client')).map(
    (file) => ({
      file,
      source: fs.readFileSync(file, 'utf8'),
    }),
  );
  const { unapproved, ambiguous, mismatchedCounts } = auditSources(
    backendFiles,
    tenantTables,
    EXCEPTIONS,
  );

  assert.deepEqual(
    unapproved,
    [],
    `Consultas sem tenant_id fora da lista de exceções:\n${unapproved
      .map((item) => `- ${item.file}:${item.line} [${item.tables.join(', ')}] => ${item.sql}`)
      .join('\n')}`,
  );
  assert.deepEqual(
    ambiguous,
    [],
    `Consultas que casaram com mais de uma exceção:\n${ambiguous
      .map(({ finding, matches }) => `- ${finding.file}:${finding.line} (${matches.length} itens)`)
      .join('\n')}`,
  );
  assert.deepEqual(
    mismatchedCounts,
    [],
    `Exceções obsoletas ou com contagem divergente:\n${mismatchedCounts
      .map(
        ({ entry, expected, actual }) =>
          `- ${entry.file} (${entry.snippet}): esperado ${expected}, encontrado ${actual}`,
      )
      .join('\n')}`,
  );
});

test('Detector acusa consulta sem tenant_id em SELECT, UPDATE, DELETE e WITH e ignora INSERT', () => {
  const tenantTables = loadTenantTables(path.resolve('migrations/0001_schema.sql'));
  const fakeVar = 'tenant_id_fake';
  const synthetic = [
    {
      file: 'src/agenda/probe.ts',
      source: `
        const q1 = 'SELECT id FROM appointments WHERE id = ?1';
        const q2 = \`UPDATE conversations SET contact_name = ?1 WHERE id = \${${fakeVar}}\`;
        const q3 = "DELETE FROM rules WHERE id = ?1";
        const q4 = 'WITH pending AS (SELECT id FROM messages WHERE status = "received") SELECT * FROM pending';
        const q5 = 'INSERT INTO appointments (tenant_id, patient_name, scheduled_at) VALUES (?1, ?2, ?3)';
        const ok = 'SELECT id FROM appointments WHERE tenant_id = ?1 AND id = ?2';
      `,
    },
  ];
  const { unapproved } = auditSources(synthetic, tenantTables, []);
  assert.equal(unapproved.length, 4);
  assert.deepEqual(
    unapproved.map((item) => item.tables),
    [['appointments'], ['conversations'], ['rules'], ['messages']],
  );
});

test('Detector falha quando uma exceção fica obsoleta ou muda de contagem', () => {
  const tenantTables = loadTenantTables(path.resolve('migrations/0001_schema.sql'));
  const result = auditSources(
    [
      {
        file: 'src/agenda/probe.ts',
        source: 'const ok = "SELECT id FROM appointments WHERE tenant_id = ?1";',
      },
    ],
    tenantTables,
    [
      {
        file: 'src/agenda/probe.ts',
        snippet: 'SELECT id FROM appointments WHERE id = ?1',
        category: 'chave globalmente única no schema',
        reason: 'Exceção de teste para verificar detecção de sobras.',
      },
    ],
  );
  assert.equal(result.unapproved.length, 0);
  assert.equal(result.mismatchedCounts.length, 1);
  assert.equal(result.mismatchedCounts[0].actual, 0);
});
