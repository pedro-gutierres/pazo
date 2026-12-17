import { EXPR, type TenantScopeException } from './exception-types';

export const OTHER_EXCEPTIONS: TenantScopeException[] = [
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
    snippet: 'UPDATE users SET name = ?1 WHERE id = ?2',
    category: 'chave globalmente única no schema',
    reason: 'A própria pessoa troca o nome, pelo users.id PRIMARY KEY da sessão.',
  },
  {
    file: 'src/account/team-access-repo.ts',
    snippet: 'JOIN users o ON o.id = at.owner_user_id AND o.active = 1 WHERE m.user_id = ?1',
    category: 'chave globalmente única no schema',
    reason: 'Equipes em que a pessoa participa; confere só se a conta dona está ativa.',
  },
  {
    file: 'src/account/workspaces-repo.ts',
    snippet: 'UPDATE tenants SET active=1 WHERE slug=?1 AND owner_user_id=?2 AND active=0',
    category: 'chave globalmente única no schema',
    reason: 'Traz de volta o negócio da própria conta; lê o plano dela pelo users.id PRIMARY KEY.',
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
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    snippet: `SELECT payload_hash,status,lease_until,reply FROM attendance_simulation_requests WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 AND user_id=?2 AND request_id=?3.',
  },
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    snippet: `UPDATE attendance_simulation_requests SET status='pending',lease=?4,lease_until=?5,updated_at=?6 WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 na retomada de simulação.',
  },
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    snippet: `UPDATE attendance_simulation_requests SET status='completed',updated_at=?5,reply=?6 WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 ao concluir simulação.',
  },
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    snippet: `UPDATE attendance_simulation_requests SET status='failed',updated_at=?5 WHERE ${EXPR}`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'REQUEST_KEY exige tenant_id=?1 ao marcar falha na simulação.',
  },
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    snippet: 'DELETE FROM attendance_simulation_attempts WHERE rowid IN',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeExpiredSimulationData limpa tentativas antigas de simulação em lote.',
  },
  {
    file: 'src/attendance/simulation/simulation-repo.ts',
    snippet: 'DELETE FROM attendance_simulation_requests WHERE rowid IN',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'purgeExpiredSimulationData limpa requisições antigas de simulação em lote.',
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
    file: 'src/attendance/owner/owner-questions-repo.ts',
    snippet:
      'SELECT u.email, u.slug AS owner_slug, t.slug AS workspace_slug, t.name AS workspace_name FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason:
      'graveNoticeTarget lê o titular owner_user_id do próprio tenant para o e-mail de caso grave.',
  },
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
  {
    file: 'src/rules/rules-repo.ts',
    snippet: 'AS professional_active FROM rules r',
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'Fragmento rowWithProfessional usado em findRule com WHERE r.tenant_id=?1 AND r.id=?2.',
  },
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
