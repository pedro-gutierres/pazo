# ADR 0005 — Identidade explícita e múltiplas conexões por negócio

- **Status:** Aceito
- **Data:** 2026-12-13

## Contexto

O modelo anterior do Pazo assumia no máximo uma conta conectada por canal em cada negócio (`idx_connected_workspace_channel`), refletido em leituras singulares como `Tenant.whatsapp`, `getActiveTenantWhatsApp`, `instagramAccountForWorkspace` e unicidade global de `messages.wa_message_id`.

Negócios com múltiplas frentes comerciais (por exemplo, infoprodutores com mais de um número de WhatsApp ou perfis de Instagram distintos no mesmo negócio) precisam operar conexões simultâneas sem misturar conversas, mídias, credenciais, revisões de ativação, consentimentos ou eventos de tráfego.

## Decisão

1. **Identidade explícita de conexão:** Generalizar `InstagramConnectionRef` para `ChannelConnectionRef` em `src/shared/types.ts` com `tenantId`, `channelAccountId`, `connectionVersion` e `channel` discriminado, preservando `phoneNumberId` (WhatsApp) e `externalAccountId` (Instagram). Payloads externos de provedor permanecem tipos distintos dos trabalhos internos de fila. Tokens, PINs e perfis completos nunca transitam em filas.
2. **Resolvedores server-side dedicados:** Expor em `src/channels/core/connection-repo.ts` e `src/channels/core/connection.ts` (pelo índice de `src/channels/`):
   - `resolveInboundConnection` (canal, conta externa e WABA opcional) exigindo conta conectada e negócio ativo, sem desempate por `LIMIT 1`;
   - `loadConnection` (negócio, conta, canal e versão esperada opcional) separando saúde de permissão;
   - `loadConversationConnection` (negócio e conversa, com conta e versão esperadas opcionais) sempre respeitando a origem da conversa;
   - `listConnectionSummaries` (negócio autorizado e escopo de visualização) sem credenciais e omitindo campos administrativos para operadores.
3. **Unicidade de mensagem por conta:** Substituir `wa_message_id TEXT UNIQUE` global em `messages` pelo índice único parcial `idx_messages_wa_account` em `(channel_account_id, wa_message_id) WHERE wa_message_id IS NOT NULL`, preservando `idx_messages_external` e impedindo colisões entre contas distintas sem permitir duplicidade na mesma conta.
4. **Exclusividade externa preservada e liberação concluída (Lote 09):** Manter `idx_connected_channel_account` (uma conta externa ativa pertence a um único negócio) de forma permanente. Após a conclusão e validação dos lotes 06 a 08 (T17–T27), `idx_connected_workspace_channel` foi removido do schema consolidado no lote 09 e substituído pelo índice de busca não único `idx_channel_accounts_workspace_channel_status` em `(tenant_id, channel, status)`, liberando múltiplas conexões simultâneas por negócio com transição local ensaiada em [`docs/runbooks/d1-updates/multiconnection-01-schema-transition.sql`](../runbooks/d1-updates/multiconnection-01-schema-transition.sql).

## Consequências

### Positivas
- Webhooks, filas, respostas, mídia, avisos do negócio e envio manual resolvem e revalidam sempre a conta exata da conversa.
- Reconexões, pausas e trocas de versão invalidam trabalhos antigos sem desviar mensagens para outra conta nem duplicar consumo de cota.
- Tentativas de cruzar `tenantId`, `channelAccountId`, `conversationId` ou anexos falham de forma fechada sem expor existência.

### Negativas / Trade-offs
- Todo consumidor que grava ou consulta mensagens, conversas ou automações precisa carregar explicitamente a conta ou a conversa de origem.
- Durante os lotes 06 a 08, testes de cardinalidade multi-conta usam cópia descartável do schema sem `idx_connected_workspace_channel` até a liberação do lote 09.

## Alternativas Consideradas
- **Remover `idx_connected_workspace_channel` imediatamente:** descartada porque consumidores de perfis de atendimento, follow-up, agenda, coexistência e tráfego ainda seriam migrados nos lotes 07 e 08, gerando risco de envio ambíguo.
- **Usar canal ou nome da conta como chave de roteamento:** descartada por não distinguir múltiplas contas do mesmo canal nem detectar reconexões com mudança de versão.
