# ADR 0003 — Gatilhos do Banco de Dados (D1 / SQLite)

- **Status:** Aceito
- **Data:** 2026-12-05

## Contexto

O schema consolidado em `migrations/0001_schema.sql` concentra **59 gatilhos** (`CREATE TRIGGER`). Parte deles atua como trava de integridade ou concorrência (abortando gravações inválidas em ambiente distribuído), enquanto outra parte executa efeitos colaterais de domínio (mudança de etapa no Funil, geração de eventos de rastreamento, cancelamento de filas, alertas operacionais).

No Cloudflare D1 não existem transações interativas multi-viagem (`BEGIN` … chamadas JS … `COMMIT`): a unidade atômica é uma única instrução SQL ou um único `db.batch([...])`. Por isso, efeitos que precisam acontecer na mesma gravação que a tabela de origem — ou que dependem de valores `OLD` vs `NEW` em atualizações condicionais — historicamente foram colocados em gatilhos.

O risco de manter gatilhos sem inventário é o "comportamento invisível": quem lê apenas o código TypeScript não percebe que um `INSERT` em `conversation_conversions` move o lead para a etapa ganha, ou que pausar a IA em `channel_accounts` cancela respostas e libera cotas automaticamente.

## Decisão

Estabelecemos três categorias explícitas para cada gatilho do schema e um **registro automatizado obrigatório** em `tests/operations/architecture.test.ts` (`DB_TRIGGER_REGISTRY`). Todo gatilho presente em `migrations/0001_schema.sql` precisa constar no registro (com domínio dono, categoria e motivo), e qualquer gatilho removido precisa sair do registro no mesmo commit.

### Critérios de classificação

1. **Trava (`guard` — fica no banco):** usa `RAISE(ABORT, ...)` para impor invariantes de isolamento entre negócios, limites/cotas, conflitos de agenda ou consistência de lotes `db.batch` sob concorrência.
2. **Comportamento que precisa da mesma gravação (`atomic_behavior` — fica no banco com registro, comentário no TypeScript e teste):** efeito colateral que precisa ser atômico com a escrita de origem porque (a) a tabela de origem é escrita por múltiplos fluxos/domínios, (b) depende de transição `OLD -> NEW` sem corrida de leitura-gravação, ou (c) é acionado dentro de outro gatilho / `INSERT OR IGNORE` / `db.batch` idempotente. Cada ponto relevante no TypeScript do domínio dono carrega um comentário curto citando o gatilho.
3. **Comportamento que pode ir para o código (`move_to_code` — migrar para o repositório TypeScript):** efeito sem condição `OLD -> NEW` e com um único ponto de escrita no código, onde um `db.batch` no repositório oferece a mesma atomicidade com leitura explícita.

### Inventário e classificação dos 59 gatilhos

| # | Gatilho | Tabela / Vista | Momento | Domínio dono | Categoria | Motivo / Decisão |
|---|---|---|---|---|---|---|
| 1 | `plan_usage_limit` | `plan_usage` | `BEFORE INSERT` | `billing` | `guard` | Trava atômica de cota mensal (conta, sub-cota do workspace e carência) contra corrida. |
| 2 | `crm_stage_workspace_insert` | `conversations` | `BEFORE INSERT` | `crm` | `guard` | Trava multi-tenant: impede etapa de outro negócio na criação da conversa. |
| 3 | `crm_stage_workspace_update` | `conversations` | `BEFORE UPDATE` | `crm` | `guard` | Trava multi-tenant: impede etapa de outro negócio na atualização da conversa. |
| 4 | `attendance_simulation_attempt_limit` | `attendance_simulation_attempts` | `BEFORE INSERT` | `attendance` | `guard` | Trava atômica de concorrência (4/negócio, 1/usuário) e rate limit (40/min, 12/min) no simulador. |
| 5 | `attendance_simulation_validate` | `attendance_simulation_requests` | `BEFORE INSERT` | `attendance` | `guard` | Trava atômica de acesso ativo (dono ou admin) no instante da reserva da simulação. |
| 6 | `appointment_insert_guard` | `appointments` | `BEFORE INSERT` | `agenda` | `guard` | Trava atômica de intervalo válido, profissional ativo e ausência de conflito de agenda/bloqueio. |
| 7 | `appointment_professional_required_on_insert` | `appointments` | `BEFORE INSERT` | `agenda` | `guard` | Exige profissional do mesmo negócio mesmo em inserções já canceladas. |
| 8 | `appointment_professional_required_on_update` | `appointments` | `BEFORE UPDATE` | `agenda` | `guard` | Impede trocar o agendamento para profissional inexistente ou de outro negócio. |
| 9 | `appointment_update_guard` | `appointments` | `BEFORE UPDATE` | `agenda` | `guard` | Trava atômica de intervalo, profissional ativo e conflito ao remarcar ou reativar. |
| 10 | `block_professional_guard` | `appointment_blocks` | `BEFORE INSERT` | `agenda` | `guard` | Impede criar bloqueio para profissional inativo ou de outro negócio. |
| 11 | `workspace_webhooks_limit` | `workspace_webhooks` | `BEFORE INSERT` | `crm` | `guard` | Trava atômica do limite máximo de 5 webhooks por negócio. |
| 12 | `support_chat_attempt_limit` | `support_chat_attempts` | `BEFORE INSERT` | `support` | `guard` | Trava atômica de 1 requisição pendente por usuário e rate limit de 12/min no suporte. |
| 13 | `crm_assert_edit` | `crm_assert` | `INSTEAD OF INSERT` | `crm` | `guard` | Asserção atômica de pré-condição dentro de lotes `db.batch` (`CRM_EDIT_CONFLICT`). |
| 14 | `crm_seed_workspace` | `tenants` | `AFTER INSERT` | `crm` | `atomic_behavior` | Garante as 5 etapas padrão e configurações do Funil em qualquer criação de negócio. |
| 15 | `followup_workspace_guard` | `tenants` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Cancela follow-ups pendentes na mesma gravação em que o negócio é desativado ou sem IA no WhatsApp. |
| 15b | `followup_addon_removed` | `business_addons` | `AFTER DELETE` | `crm` | `atomic_behavior` | Cancela follow-ups pendentes ao remover a ferramenta `followup` em `business_addons`. |
| 16 | `tracking_workspace_disabled` | `tenants` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Falha entregas pendentes de rastreamento no instante em que o negócio é desativado. |
| 16a | `tracking_addon_added` | `business_addons` | `AFTER INSERT` | `crm` | `atomic_behavior` | Cria `workspace_tracking_configs`, com os avisos à Meta ligados por padrão, ao incluir a ferramenta `tracking`. |
| 16b | `tracking_addon_removed` | `business_addons` | `AFTER DELETE` | `crm` | `atomic_behavior` | Falha entregas pendentes de rastreamento ao remover a ferramenta `tracking` em `business_addons`. |
| 17 | `channel_cancel_paused_replies` | `channel_accounts` | `AFTER UPDATE` | `channels` | `atomic_behavior` | Ao pausar a IA ou desconectar uma conta (WhatsApp ou Instagram), cancela respostas pendentes daquela conta, encerra runs e libera cota. |
| 18 | `whatsapp_health_alert` | `channel_accounts` | `AFTER UPDATE` | `channels` | `atomic_behavior` | Enfileira alerta ao dono na transição atômica `health_status -> disconnected` com erro da conta WhatsApp. |
| 19 | `channel_revoke_ai_connection` | `channel_accounts` | `AFTER UPDATE` | `channels` | `atomic_behavior` | Desliga `ai_enabled` e avança `ai_version` ao trocar a conexão (versão ou WABA), desconectar ou perder a saúde da conta. |
| 20 | `crm_record_inbound` | `messages` | `AFTER INSERT` | `crm` | `atomic_behavior` | Atualiza entrada no Funil, âncora de follow-up, opt-out e cancela follow-ups pendentes em todo inbound. |
| 21 | `crm_reopen_lost_on_inbound` | `messages` | `AFTER INSERT` | `crm` | `atomic_behavior` | Reabre lead perdido em novo ciclo no instante em que o contato volta a mandar mensagem. |
| 22 | `crm_record_outbound` | `messages` | `AFTER INSERT` | `crm` | `atomic_behavior` | Atualiza `last_outbound_at` em toda mensagem enviada (IA/app) exceto envio manual `human_*`. |
| 23 | `whatsapp_cancel_reply_on_business_app_echo` | `messages` | `AFTER INSERT` | `channels` | `atomic_behavior` | Cancela resposta pendente da IA ao receber echo do app WhatsApp Business respondendo ao contato. |
| 24 | `followup_conversation_guard` | `conversations` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Cancela follow-ups pendentes sempre que pausa, opt-out, consentimento ou etapa inviabilizam o envio. |
| 25 | `followup_whatsapp_account_guard` | `channel_accounts` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Cancela follow-ups pendentes da conexão alterada quando mudam a versão da IA, a geração, a WABA ou o estado do WhatsApp. |
| 26 | `attendance_simulation_reserve` | `attendance_simulation_requests` | `BEFORE INSERT` | `attendance` | `atomic_behavior` | Registra tentativa na reserva idempotente de simulação, acionando `attendance_simulation_attempt_limit`. |
| 27 | `attendance_simulation_retry` | `attendance_simulation_requests` | `BEFORE UPDATE` | `attendance` | `atomic_behavior` | Registra tentativa ao renovar lease de simulação pendente, mantendo o limite ativo. |
| 28 | `attendance_claude_alert` | `attendance_claude_circuits` | `AFTER UPDATE` | `attendance` | `atomic_behavior` | Enfileira alerta operacional na transição atômica `incident_id NULL -> preenchido`, sem duplicidade. |
| 29 | `crm_booking_stage` | `appointments` | `AFTER INSERT` | `crm` | `atomic_behavior` | Move conversa de origem para a etapa Agendado (abrindo novo ciclo se ganha/perdida) em todo agendamento. |
| 30 | `agenda_schedule_added` | `agenda_schedules` | `AFTER INSERT` | `agenda` | `atomic_behavior` | Invalida `agenda_config.agenda_ready_at` como rede de segurança até a revalidação de disponibilidade. |
| 31 | `agenda_schedule_removed` | `agenda_schedules` | `AFTER DELETE` | `agenda` | `atomic_behavior` | Invalida `agenda_config.agenda_ready_at` como rede de segurança ao remover expediente. |
| 32 | `agenda_schedule_changed` | `agenda_schedules` | `AFTER UPDATE` | `agenda` | `atomic_behavior` | Invalida `agenda_config.agenda_ready_at` ao alterar expediente, pausa, horários por dia ou escopo de serviços. |
| 32b | `business_person_active_changed` | `business_people` | `AFTER UPDATE` | `account` | `atomic_behavior` | Invalida `agenda_config.agenda_ready_at` quando uma pessoa do negócio é ativada ou pausada. |
| 33 | `tracking_appointment_confirmed` | `appointments` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Emite evento `appointment.confirmed` na transição atômica para confirmado. |
| 34 | `tracking_appointment_created` | `appointments` | `AFTER INSERT` | `crm` | `atomic_behavior` | Emite `appointment.created` (e `appointment.confirmed` se criado confirmado) e CAPI `LeadSubmitted`. |
| 35 | `crm_charge_new_cycle` | `charges` | `AFTER INSERT` | `crm` | `atomic_behavior` | Abre novo ciclo no Funil quando um cliente já ganho informa novo pagamento. |
| 35b | `crm_charge_informed_new_cycle` | `charges` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Abre novo ciclo no Funil quando uma cobrança pendente passa para `informed`. |
| 36 | `crm_sale_stage` | `conversation_conversions` | `AFTER INSERT` | `crm` | `atomic_behavior` | Recalcula `deal_value_cents` do ciclo atual e move conversa aberta para Fechado. |
| 37 | `tracking_conversion_recorded` | `conversation_conversions` | `AFTER INSERT` | `crm` | `atomic_behavior` | Emite `conversion.recorded` e CAPI `Purchase` na mesma gravação da venda. |
| 38 | `crm_qualifying_stage` | `attendance_qualification_evidence` | `AFTER INSERT` | `crm` | `atomic_behavior` | Move lead inicial (ou abre novo ciclo de lead ganho) para Qualificando ao registrar evidência da IA. |
| 39 | `tracking_capi_channel_disabled` | `connection_tracking_configs` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Falha entregas CAPI pendentes da conexão na transição de ligado para desligado. |
| 40 | `tracking_custom_pixel_changed` | `workspace_tracking_configs` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Cancela entregas Meta pendentes do negócio ao mudar o pixel próprio ou sua chave. |
| 41 | `tracking_capi_disconnected` | `channel_accounts` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Falha entregas CAPI pendentes da conexão ao desconectar ou alterar credencial, identidade ou versão. |
| 42 | `tracking_webhook_destination_changed` | `workspace_webhooks` | `AFTER UPDATE` | `crm` | `atomic_behavior` | Falha entregas webhook pendentes na transição `OLD -> NEW` de URL ou desativação. |
| 43 | `tracking_webhook_removed` | `workspace_webhooks` | `AFTER DELETE` | `crm` | `move_to_code` | **Movido para o código (2.6b):** removido do schema e implementado em `db.batch` dentro de `deleteWorkspaceWebhook` (`src/crm/tracking-settings-repo.ts`), mantendo atomicidade com efeito explícito. |
| 44 | `tracking_capture_inbound` | `tracking_inbound` | `INSTEAD OF INSERT` | `crm` | `atomic_behavior` | Grava atribuição inbound (CTWA, Instagram Ad, texto ou orgânico), checa versão de regras e enfileira eventos de lead no mesmo lote. |
| 45 | `tracking_route_event` | `tracking_events` | `INSTEAD OF INSERT` | `crm` | `atomic_behavior` | Distribui um evento de rastreamento para webhooks ativos e Meta CAPI (WhatsApp/Instagram) na mesma gravação. |
| 46 | `support_chat_answered` | `support_chat_requests` | `AFTER UPDATE` | `support` | `atomic_behavior` | Move a resposta concluída da requisição para `support_messages` na mesma gravação do `status = 'completed'`. |
| 47 | `support_chat_inserted` | `support_chat_requests` | `AFTER INSERT` | `support` | `atomic_behavior` | Grava a mensagem do usuário em `support_messages` atomicamente com a inserção idempotente da requisição. |
| 48 | `support_chat_reserve` | `support_chat_requests` | `BEFORE INSERT` | `support` | `atomic_behavior` | Valida thread/usuário ativo e registra tentativa em `support_chat_attempts` na reserva idempotente. |
| 49 | `support_chat_retry` | `support_chat_requests` | `BEFORE UPDATE` | `support` | `atomic_behavior` | Registra tentativa ao renovar lease de requisição pendente do suporte. |
| 50 | `support_message_activity` | `support_messages` | `AFTER INSERT` | `support` | `atomic_behavior` | Atualiza `support_threads.updated_at` para toda mensagem inserida pelos gatilhos do suporte. |
| 51 | `appointment_calendar_change_on_insert` | `appointments` | `AFTER INSERT` | `agenda` | `atomic_behavior` | Anota em `agenda_calendar_changes` o agendamento criado em negócio ligado ao Google; pega todos os caminhos de escrita (painel, IA, sinal, cron). |
| 52 | `appointment_calendar_change_on_update` | `appointments` | `AFTER UPDATE` | `agenda` | `atomic_behavior` | Anota o agendamento remarcado, cancelado, trocado de pessoa ou renomeado em negócio ligado ao Google. |
| 53 | `appointment_calendar_change_on_delete` | `appointments` | `AFTER DELETE` | `agenda` | `atomic_behavior` | Anota o agendamento apagado, para o evento do Google sair também. |
| 54 | `attendance_default_profile` | `tenants` | `AFTER INSERT` | `attendance` | `atomic_behavior` | Garante o perfil de atendimento padrão (`default`) em todo negócio inserido, preservando a integridade das FKs compostas de seleção e vínculo. |
| 55 | `attendance_assert_edit` | `attendance_assert` | `INSTEAD OF INSERT` | `attendance` | `guard` | Interrompe o lote se o acesso ou o atendimento mudou desde a prévia. |

### Resumo numérico

- **14 travas (`guard`)** — permanecem no banco.
- **45 comportamentos atômicos (`atomic_behavior`)** — permanecem no banco com registro, teste e comentários no TypeScript do domínio dono.
- **1 comportamento para o código (`move_to_code`)** — `tracking_webhook_removed`, migrado para `deleteWorkspaceWebhook` na tarefa 2.6b.

## Consequências

### Positivas
- Nenhum gatilho entra ou sai do schema sem registro explícito, domínio responsável e motivo verificado pela suíte de arquitetura.
- Quem lê os repositórios e serviços críticos do TypeScript enxerga diretamente os efeitos colaterais executados pelo banco.
- A atomicidade contra corridas no Cloudflare D1 é preservada onde o código sozinho exigiria múltiplas idas ao banco.

### Negativas / Trade-offs
- Mantém 59 gatilhos no SQLite, exigindo disciplina ao evoluir tabelas referenciadas (sempre revisar gatilhos associados e atualizar testes e o roteiro de ajuste D1).

## Alternativas Consideradas

- **Mover todos os gatilhos de comportamento para TypeScript:** rejeitada porque no D1 não há transação interativa entre várias queries; separar escritas cross-domain (ex.: `INSERT INTO messages` + atualização de Funil + cancelamento de follow-up, ou transição condicional `OLD -> NEW`) abriria janelas de inconsistência e duplicaria regras entre múltiplos chamadores.
- **Manter todos os gatilhos sem inventário nem comentários:** rejeitada porque torna efeitos importantes invisíveis na leitura do código e permite o acúmulo silencioso de gatilhos desnecessários.
