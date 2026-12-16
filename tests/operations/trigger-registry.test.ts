import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { BUSINESS_DOMAINS } from './business-domains';

type TriggerCategory = 'guard' | 'atomic_behavior';

/**
 * Registro obrigatório dos gatilhos de `migrations/0001_schema.sql` (ver docs/adr/0003-gatilhos-do-banco.md).
 * Todo gatilho do schema deve constar aqui com domínio dono, categoria e motivo;
 * gatilhos removidos do schema precisam sair deste registro no mesmo commit.
 */
const DB_TRIGGER_REGISTRY: Record<
  string,
  { domain: string; category: TriggerCategory; reason: string }
> = {
  // Travas de integridade, concorrência e isolamento (guard)
  plan_usage_limit: {
    domain: 'billing',
    category: 'guard',
    reason: 'Trava atômica de cota mensal (conta, sub-cota do workspace e carência).',
  },
  crm_stage_workspace_insert: {
    domain: 'crm',
    category: 'guard',
    reason: 'Impede vincular conversa a etapa de Funil de outro negócio no INSERT.',
  },
  crm_stage_workspace_update: {
    domain: 'crm',
    category: 'guard',
    reason: 'Impede vincular conversa a etapa de Funil de outro negócio no UPDATE.',
  },
  attendance_simulation_attempt_limit: {
    domain: 'attendance',
    category: 'guard',
    reason: 'Trava atômica de concorrência e rate limit do simulador de atendimento.',
  },
  attendance_simulation_validate: {
    domain: 'attendance',
    category: 'guard',
    reason: 'Exige usuário dono ou admin ativo no momento da reserva da simulação.',
  },
  appointment_insert_guard: {
    domain: 'agenda',
    category: 'guard',
    reason: 'Trava atômica de intervalo, profissional ativo e conflito ao criar agendamento.',
  },
  appointment_professional_required_on_insert: {
    domain: 'agenda',
    category: 'guard',
    reason: 'Exige profissional pertencente ao mesmo negócio no INSERT de agendamento.',
  },
  appointment_professional_required_on_update: {
    domain: 'agenda',
    category: 'guard',
    reason: 'Impede mover agendamento para profissional de outro negócio ou inexistente.',
  },
  appointment_update_guard: {
    domain: 'agenda',
    category: 'guard',
    reason: 'Trava atômica de intervalo, profissional ativo e conflito ao remarcar/reativar.',
  },
  block_professional_guard: {
    domain: 'agenda',
    category: 'guard',
    reason: 'Exige profissional ativo do mesmo negócio ao criar bloqueio de agenda.',
  },
  workspace_webhooks_limit: {
    domain: 'crm',
    category: 'guard',
    reason: 'Trava atômica do limite máximo de 5 webhooks por negócio.',
  },
  support_chat_attempt_limit: {
    domain: 'support',
    category: 'guard',
    reason: 'Trava atômica de concorrência e rate limit de 12/min no suporte da plataforma.',
  },
  attendance_assert_edit: {
    domain: 'attendance',
    category: 'guard',
    reason: 'Aborta o lote quando o destino ou o acesso muda depois da revisão.',
  },
  crm_assert_edit: {
    domain: 'crm',
    category: 'guard',
    reason: 'Asserção atômica em lotes db.batch para abortar edições concorrentes.',
  },

  // Comportamentos atômicos na mesma gravação (atomic_behavior)
  crm_seed_workspace: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Cria etapas padrão e configurações do Funil automaticamente para todo novo negócio.',
  },
  followup_workspace_guard: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Cancela follow-ups pendentes ao desativar o negócio ou sem IA no WhatsApp.',
  },
  followup_addon_removed: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Cancela follow-ups pendentes ao remover a ferramenta followup em business_addons.',
  },
  followup_whatsapp_account_guard: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Cancela follow-ups pendentes ao pausar a IA, desconectar ou trocar o WhatsApp.',
  },
  tracking_workspace_disabled: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Falha entregas de rastreamento pendentes ao desativar o negócio.',
  },
  tracking_addon_added: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Cria a configuração do rastreamento, ligada por padrão, ao incluir tracking.',
  },
  tracking_addon_removed: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Falha entregas de rastreamento pendentes ao remover tracking em business_addons.',
  },
  channel_health_alert: {
    domain: 'channels',
    category: 'atomic_behavior',
    reason:
      'Enfileira alerta ao dono na transição atômica para disconnected de um canal conectado.',
  },
  crm_record_inbound: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason:
      'Registra entrada no Funil, âncora de follow-up, opt-out e cancela follow-ups no inbound.',
  },
  crm_reopen_lost_on_inbound: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Reabre lead perdido em novo ciclo quando o contato volta a enviar mensagem.',
  },
  crm_record_outbound: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Atualiza last_outbound_at em toda mensagem enviada exceto envio manual human_*.',
  },
  channel_cancel_reply_on_business_app_echo: {
    domain: 'channels',
    category: 'atomic_behavior',
    reason: 'Cancela resposta pendente da IA quando a equipe responde pelo celular.',
  },
  followup_conversation_guard: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason:
      'Cancela follow-ups pendentes ao pausar conversa, opt-out, sem consentimento ou etapa inelegível.',
  },
  channel_cancel_paused_replies: {
    domain: 'channels',
    category: 'atomic_behavior',
    reason:
      'Ao pausar a IA ou desconectar a conta do canal, cancela respostas pendentes e libera cota.',
  },
  channel_revoke_ai_connection: {
    domain: 'channels',
    category: 'atomic_behavior',
    reason:
      'Desliga a IA e avança a versão ao desconectar, trocar a conta, a WABA ou perder a conexão.',
  },
  attendance_simulation_reserve: {
    domain: 'attendance',
    category: 'atomic_behavior',
    reason: 'Registra tentativa na reserva idempotente de simulação acionando o limite.',
  },
  attendance_simulation_retry: {
    domain: 'attendance',
    category: 'atomic_behavior',
    reason: 'Registra tentativa ao renovar lease de simulação pendente.',
  },
  attendance_claude_alert: {
    domain: 'attendance',
    category: 'atomic_behavior',
    reason: 'Enfileira alerta operacional na abertura de novo incidente do circuit breaker.',
  },
  crm_booking_stage: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason:
      'Move conversa de origem para Agendado (abrindo novo ciclo se ganha/perdida) em todo agendamento.',
  },
  agenda_schedule_added: {
    domain: 'agenda',
    category: 'atomic_behavior',
    reason:
      'Invalida agenda_config.agenda_ready_at como rede de segurança ao adicionar expediente.',
  },
  agenda_schedule_removed: {
    domain: 'agenda',
    category: 'atomic_behavior',
    reason: 'Invalida agenda_config.agenda_ready_at como rede de segurança ao remover expediente.',
  },
  appointment_calendar_change_on_insert: {
    domain: 'agenda',
    category: 'atomic_behavior',
    reason:
      'Anota em agenda_calendar_changes o agendamento criado em negócio ligado ao Google (todos os caminhos de escrita).',
  },
  appointment_calendar_change_on_update: {
    domain: 'agenda',
    category: 'atomic_behavior',
    reason:
      'Anota em agenda_calendar_changes o agendamento remarcado, cancelado ou trocado de pessoa em negócio ligado ao Google.',
  },
  appointment_calendar_change_on_delete: {
    domain: 'agenda',
    category: 'atomic_behavior',
    reason:
      'Anota em agenda_calendar_changes o agendamento apagado, para o evento do Google sair também.',
  },
  attendance_default_profile: {
    domain: 'attendance',
    category: 'atomic_behavior',
    reason:
      'Garante o perfil de atendimento padrão (default) em todo negócio inserido para integridade das FKs compostas.',
  },
  agenda_schedule_changed: {
    domain: 'agenda',
    category: 'atomic_behavior',
    reason:
      'Invalida agenda_config.agenda_ready_at ao alterar expediente, pausa, horários ou escopo.',
  },
  business_person_active_changed: {
    domain: 'account',
    category: 'atomic_behavior',
    reason:
      'Invalida agenda_config.agenda_ready_at quando uma pessoa do negócio é ativada ou pausada.',
  },
  tracking_appointment_confirmed: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Emite evento appointment.confirmed na transição atômica para confirmado.',
  },
  tracking_appointment_created: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Emite appointment.created (e confirmed quando aplicável) e CAPI LeadSubmitted.',
  },
  crm_charge_new_cycle: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Abre novo ciclo no Funil quando um cliente já ganho informa novo pagamento.',
  },
  crm_charge_informed_new_cycle: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Abre novo ciclo no Funil quando uma cobrança pendente muda para informed.',
  },
  crm_sale_stage: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Recalcula deal_value_cents do ciclo e move conversa aberta para Fechado.',
  },
  tracking_conversion_recorded: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Emite conversion.recorded e CAPI Purchase na mesma gravação da venda.',
  },
  crm_qualifying_stage: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Move lead inicial (ou abre novo ciclo de ganho) para Qualificando na evidência da IA.',
  },
  tracking_capi_channel_disabled: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Falha entregas CAPI pendentes do canal que o dono desligou.',
  },
  tracking_custom_pixel_changed: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Impede que eventos pendentes sigam para outro pixel ou usem uma nova chave.',
  },
  tracking_capi_disconnected: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Falha entregas CAPI pendentes ao trocar a conexão ou credencial de origem.',
  },
  tracking_webhook_destination_changed: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Falha entregas webhook pendentes ao alterar URL ou desativar webhook.',
  },
  tracking_capture_inbound: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason:
      'Grava atribuição inbound, checa versão de regras e dispara eventos de lead atomicamente.',
  },
  tracking_route_event: {
    domain: 'crm',
    category: 'atomic_behavior',
    reason: 'Distribui evento de rastreamento para webhooks ativos e Meta CAPI na mesma gravação.',
  },
  support_chat_answered: {
    domain: 'support',
    category: 'atomic_behavior',
    reason: 'Persiste resposta do assistente em support_messages ao concluir requisição.',
  },
  support_chat_inserted: {
    domain: 'support',
    category: 'atomic_behavior',
    reason: 'Persiste pergunta do usuário em support_messages atomicamente com a requisição.',
  },
  support_chat_reserve: {
    domain: 'support',
    category: 'atomic_behavior',
    reason: 'Valida thread/usuário ativo e registra tentativa na reserva idempotente do suporte.',
  },
  support_chat_retry: {
    domain: 'support',
    category: 'atomic_behavior',
    reason: 'Registra tentativa ao renovar lease de requisição pendente do suporte.',
  },
  support_message_activity: {
    domain: 'support',
    category: 'atomic_behavior',
    reason:
      'Atualiza support_threads.updated_at para toda mensagem inserida pelos gatilhos do suporte.',
  },
};

test('Catraca de arquitetura: todo gatilho do schema está registrado (ADR 0003)', () => {
  const schema = fs.readFileSync('migrations/0001_schema.sql', 'utf8');
  const schemaTriggers = new Set(
    Array.from(schema.matchAll(/CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_]+)/gi))
      .map((match) => match[1])
      .filter((name): name is string => Boolean(name)),
  );
  const registeredNames = new Set(Object.keys(DB_TRIGGER_REGISTRY));
  const missing = [...schemaTriggers].filter((name) => !registeredNames.has(name)).sort();
  const extra = [...registeredNames].filter((name) => !schemaTriggers.has(name)).sort();

  assert.deepEqual(
    missing,
    [],
    `Gatilhos em migrations/0001_schema.sql fora de DB_TRIGGER_REGISTRY (registre e atualize docs/adr/0003-gatilhos-do-banco.md):\n  ${missing.join('\n  ')}`,
  );
  assert.deepEqual(
    extra,
    [],
    `Gatilhos em DB_TRIGGER_REGISTRY que não existem mais em migrations/0001_schema.sql:\n  ${extra.join('\n  ')}`,
  );
  for (const [name, meta] of Object.entries(DB_TRIGGER_REGISTRY)) {
    assert.ok(
      BUSINESS_DOMAINS.has(meta.domain),
      `Gatilho ${name}: domínio dono '${meta.domain}' não está em BUSINESS_DOMAINS.`,
    );
    assert.ok(meta.reason.trim().length >= 10, `Gatilho ${name}: motivo curto demais.`);
  }
});
