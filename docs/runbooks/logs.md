# Runbook — Logs do Worker

O backend escreve um objeto JSON por linha, sempre por `src/shared/log.ts`. O lint recusa
`console` fora desse arquivo; no navegador, o painel registra falhas só por `reportError`
(`src/client/core/report.ts`). Cada linha traz `level` (`debug`, `info`, `warn` ou
`error`), `event` (código em `UPPER_SNAKE_CASE`, como `CHANNEL_SEND_REJECTED`) e, quando o dado
existe, `tenant_id`, `conversation_id`, `channel`, `queue`, `attempt`, `duration_ms` e `error`
(`name`, `code` e `message` cortada em 300 caracteres). Campos extras, como `message_id`,
`route` ou `task`, ficam no mesmo nível. O log não guarda texto de mensagem, telefone, e-mail,
nome de contato nem token: um texto extra que não pareça código vira `[redacted]`.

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
