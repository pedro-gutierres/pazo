# Runbook — Filas de Falhas

## Preparar o ambiente

| Origem | Binding | Destino após esgotar as tentativas |
|---|---|---|
| `pazo-inbox` | `INBOX` | `pazo-inbox-dlq` |
| `pazo-whatsapp-import` | `WA_IMPORT` | `pazo-whatsapp-import-dlq` |

1. Confirme a conta Cloudflare e o ambiente alvo. Em homologação, use D1 e filas separados. Em outra conta, a configuração padrão pode manter os nomes da tabela acima. Na mesma conta, se renomear as filas, ajuste também os nomes aceitos pelo código e pelo schema; o consumidor reconhece os nomes exatos.
2. Liste as filas e crie **apenas as que faltam**. Os exemplos abaixo usam os nomes da configuração padrão:

   ```sh
   npx wrangler queues list
   npx wrangler queues create pazo-inbox
   npx wrangler queues create pazo-inbox-dlq
   npx wrangler queues create pazo-whatsapp-import
   npx wrangler queues create pazo-whatsapp-import-dlq
   ```

3. Aplique o schema antes de publicar o Worker. Siga o [runbook de migrações D1](d1-migration.md), especialmente se o banco já aplicou `0001_schema.sql`. Substitua `pazo-db` pelo banco alvo quando necessário:

   ```sh
   npx wrangler d1 execute pazo-db --remote --command "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'queue_dead_letters'"
   ```

4. Confirme que a configuração registra consumidores nas quatro filas, que cada fila de origem aponta para sua DLQ e que o cron de manutenção `0 * * * *` está ativo. Em homologação, valide cada DLQ com um job sintético, sem dados de clientes nem chamadas reais às integrações.

## Investigar falhas

- Abra `/admin` como superadmin para ver os totais de 24 horas e 7 dias e até 10 ocorrências recentes. Os horários estão em Brasília. Os números contam capturas em D1, não o tamanho atual das filas.
- Use `npm run logs` ou o Workers Logs para localizar o evento `QUEUE_DLQ_CAPTURED` (campos `queue`, `channel` e `kind`). Para `QUEUE_DLQ_CAPTURE_FAILED`, confira o binding do D1, a existência da tabela e a saúde do banco. Uma falha de escrita adia uma nova tentativa da mensagem; se o consumidor da DLQ esgotar as 12 retentativas, a ocorrência pode não aparecer no painel. Acompanhe também as métricas das filas na Cloudflare.
- O D1 guarda o horário da captura, o nome da fila, o canal, o tipo de tarefa e o ID interno da fila para deduplicação. Não guarda o corpo original, conteúdo de conversas, anexos ou credenciais. A API não devolve o ID interno. O cron horário apaga registros com mais de 30 dias; essa é a retenção no D1, não a da fila na Cloudflare.
- Não há reprocessamento automático da tarefa original. Corrija a causa e avalie se a operação pode ser refeita pelo fluxo normal, sem reenviar mensagens nem recriar ações já concluídas.

Referência: [Dead Letter Queues da Cloudflare](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/).
