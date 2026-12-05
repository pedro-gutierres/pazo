# Runbook — Logs do Worker

O backend escreve um objeto JSON por linha, sempre por `src/shared/log.ts`. O lint recusa
`console` fora desse arquivo; no navegador, o painel registra falhas só por `reportError`
(`src/client/core/report.ts`). Cada linha traz `level` (`debug`, `info`, `warn` ou
`error`), `event` (código em `UPPER_SNAKE_CASE`, como `CHANNEL_SEND_REJECTED`) e, quando o dado
existe, `trace_id`, `request_id`, `tenant_id`, `conversation_id`, `channel`, `queue`, `attempt`,
`duration_ms` e `error` (`name`, `code` e `message` cortada em 300 caracteres). Campos extras,
como `message_id`, `route` ou `task`, ficam no mesmo nível. O log não guarda texto de mensagem,
telefone, e-mail, nome de contato nem token: um texto extra que não pareça código vira `[redacted]`.

## Acompanhar uma mensagem ponta a ponta (`trace_id`)

Toda chegada de webhook (WhatsApp em `/webhook` ou Instagram em `/webhook/instagram`) gera um
`trace_id` (UUID) e o propaga pelo job da fila (`pazo-inbox`), ingestão, geração da resposta
pelo motor e entrega no canal.

1. Encontre o `trace_id` a partir do evento de entrada (`WA_WEBHOOK_RECEIVED` ou
   `INSTAGRAM_WEBHOOK_RECEIVED`), ou filtrando por `tenant_id` + `conversation_id`.
2. Filtre os logs pelo mesmo `trace_id` para ver a linha do tempo completa com `duration_ms` em
   cada etapa:
   - `WA_WEBHOOK_RECEIVED` / `INSTAGRAM_WEBHOOK_RECEIVED` (chegada e enfileiramento)
   - `CHANNEL_INBOUND_PROCESSED` (ingestão da mensagem e agendamento da resposta)
   - `ATTENDANCE_REPLY_GENERATED` (geração da resposta no motor de IA)
   - `ATTENDANCE_FIRST_REPLY` e `CHANNEL_REPLY_DELIVERED` (ou `CHANNEL_SEND_REJECTED` /
     `CHANNEL_JOB_FAILED` em caso de falha)

## Correlacionar um erro HTTP (`request_id`)

Os logs de erro das rotas HTTP (`UNHANDLED_WORKER_ERROR`, `API_ROUTE_FAILED`, `OVERVIEW_FAILED`,
`TEAM_ROUTE_ERROR`) incluem `request_id`, preenchido com o cabeçalho `cf-ray` da Cloudflare quando
presente (ou um UUID gerado no Worker). Para investigar um erro reportado com um `cf-ray`, filtre
diretamente por `request_id`.

## Achar uma falha

1. Abra **Workers & Pages → pazo → Logs** no painel da Cloudflare (o `observability` está ligado
   em `wrangler.jsonc`). Para acompanhar ao vivo, use `npm run logs`.
2. Filtre por `level = error` (ou `warn`) e pelo `event` do sintoma. Exemplos: `CHANNEL_JOB_FAILED`
   e `CHANNEL_SEND_REJECTED` (resposta que não saiu), `CLAUDE_ERROR` (IA indisponível),
   `API_ROUTE_FAILED` (erro 500 numa tela do painel, com `method` e `route`), `CRON_TASK_FAILED`
   (manutenção, com `task`), `STRIPE_PROCESSING` (eventos da Stripe) e `UNHANDLED_WORKER_ERROR`
   (erro sem tratamento, com `method` e `path`).
3. Quando a queixa vem de um negócio, filtre por `tenant_id`, que é o `id` da tabela `tenants`.
   Para achar o ID pelo nome, consulte o D1 sem alterar nada:
   `npx wrangler d1 execute pazo-db --remote --command "SELECT id, name FROM tenants WHERE name LIKE '%nome%'"`.
   Numa conversa específica, filtre também por `conversation_id`.
4. Leia `error.name` e `error.code` antes da mensagem: eles dizem a origem (por exemplo,
   `ClaudeRequestError`/`CLAUDE_HTTP_ERROR` ou `StripeApiError`/`STRIPE_402_card_declined`).

Para filas de falhas, siga também o [runbook de filas](queue-dead-letters.md).
