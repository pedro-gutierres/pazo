import { EXPR, type TenantScopeException } from './exception-types';

export const CHANNELS_EXCEPTIONS: TenantScopeException[] = [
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
    file: 'src/channels/whatsapp/whatsapp-conversations-repo.ts',
    snippet: 'UPDATE conversations SET contact_id=COALESCE(contact_id,?3)',
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'Subconsulta match filtra conversations por tenant_id=?1 AND channel_account_id=?2.',
  },
  {
    file: 'src/channels/whatsapp/whatsapp-conversations-repo.ts',
    snippet: `SELECT ${EXPR} FROM conversations c LEFT JOIN contacts ct ON ct.id=c.contact_id WHERE c.id=(${EXPR})`,
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'Subconsulta match filtra conversations por tenant_id=?1 AND channel_account_id=?2.',
  },
  {
    file: 'src/channels/core/channel-conversations-repo.ts',
    snippet: 'SELECT status FROM messages WHERE channel_account_id=?1 AND external_message_id=?2',
    category: 'chave globalmente única no schema',
    reason:
      'idx_messages_account_external garante unicidade de (channel_account_id, external_message_id).',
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
      "SELECT id FROM messages WHERE channel_account_id=?1 AND external_message_id=?2 AND message_origin='business_app'",
    category: 'chave globalmente única no schema',
    reason:
      'idx_messages_account_external garante unicidade de (channel_account_id, external_message_id).',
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
    file: 'src/channels/core/operational-alerts-repo.ts',
    snippet:
      'UPDATE operational_alerts SET finished_at=?1 WHERE finished_at IS NULL AND created_at<=?2',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushOperationalAlerts encerra alertas antigos pendentes em todos os negócios.',
  },
  {
    file: 'src/channels/core/operational-alerts-repo.ts',
    snippet: 'UPDATE operational_alerts SET lease_until=?2,attempts=attempts+1 WHERE id=?1',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushOperationalAlerts adquire lease de envio por id PRIMARY KEY.',
  },
  {
    file: 'src/channels/core/operational-alerts-repo.ts',
    snippet:
      'UPDATE operational_alerts SET finished_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushOperationalAlerts conclui alerta enviado conferindo id e lease_until.',
  },
  {
    file: 'src/channels/core/operational-alerts-repo.ts',
    snippet:
      'UPDATE operational_alerts SET next_attempt_at=?2,lease_until=0 WHERE id=?1 AND lease_until=?3',
    category: 'rotina de manutenção ou fila sobre todos os negócios',
    reason: 'flushOperationalAlerts reagenda tentativa conferindo id e lease_until.',
  },
  {
    file: 'src/channels/core/inbound-messages-repo.ts',
    snippet: `SELECT ${EXPR} FROM messages WHERE conversation_id=?1 AND external_message_id=?2`,
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'Lê a mensagem recém-gravada na conversation já validada para tenantId.',
  },
  {
    file: 'src/channels/core/inbound-messages-repo.ts',
    snippet: 'UPDATE messages SET media_lease_token=?2,media_lease_until=?3 WHERE id=?1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'claimMedia adquire lease sobre messages.id já localizado no negócio.',
  },
  {
    file: 'src/channels/core/inbound-messages-repo.ts',
    snippet:
      'UPDATE messages SET media_lease_until=NULL,media_lease_token=NULL WHERE id=?1 AND media_lease_token=?2',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'releaseMedia libera lease conferindo messages.id e media_lease_token.',
  },
  {
    file: 'src/channels/core/inbound-messages-repo.ts',
    snippet:
      'UPDATE messages SET body=?3,media_key=?4,media_mime=?5,media_type=?6,audio_unavailable=?7,media_prepared=1',
    category: 'linha localizada antes por negócio e atualizada por ID interno ou lease_token',
    reason: 'completeMedia grava mídia conferindo messages.id e media_lease_token.',
  },
  {
    file: 'src/channels/core/channel-reply-runs-repo.ts',
    snippet:
      'UPDATE conversations SET handoff_reason=?7,handoff_at=?6,ai_paused=1,reply_scheduled_for=NULL',
    category: 'SQL dinâmico cujo WHERE já inclui tenant_id',
    reason: 'pauseGuard exige id=?1 AND tenant_id=?4 e ownsRun().',
  },
  {
    file: 'src/channels/core/channel-reply-runs-repo.ts',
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
];
