# Runbook — Integrações (avisos e chamadas de saída)

A base está descrita em [ADR 0004](../adr/0004-base-de-integracoes.md) e na seção
[Integrações](../architecture.md#integrações) da arquitetura.

## Como funciona

- **Avisos recebidos** (`integration_events`): gravados antes de tratar, um por
  `(provider, external_event_id)`. Tratados na hora em `waitUntil` e retomados pelo cron de minuto
  (`process_integration_work`).
- **Chamadas de saída** (`integration_jobs`): uma pendente por `dedupe_key`. Pedido repetido
  enquanto a chamada roda marca `rerun=1` e ela roda de novo ao terminar.
- **Novas tentativas:** 1, 5, 15 e 60 minutos, depois 3 h e 12 h. Na 7ª falha, `status='failed'`
  com `last_error_code` e log `INTEGRATION_WORK_FAILED`. Tipo sem tratador vira `ignored` com
  `UNKNOWN_KIND`.
- **Limpeza** (cron de hora, `purge_integration_work`): logins vencidos de `oauth_states`, avisos
  terminados há mais de 30 dias e chamadas terminadas há mais de 7 dias.

## Investigar

Substitua `pazo-db` pelo banco alvo.

```sh
# Falhas recentes (sem dados pessoais: só ids e códigos)
npx wrangler d1 execute pazo-db --remote --command "SELECT id,provider,kind,tenant_id,attempts,last_error_code,datetime(received_at/1000,'unixepoch') AS recebido FROM integration_events WHERE status='failed' ORDER BY id DESC LIMIT 20"
npx wrangler d1 execute pazo-db --remote --command "SELECT id,kind,tenant_id,subject_ref,attempts,last_error_code FROM integration_jobs WHERE status='failed' ORDER BY id DESC LIMIT 20"

# Ligações que pedem novo login
npx wrangler d1 execute pazo-db --remote --command "SELECT id,tenant_id,provider,person_id,last_error_code FROM integration_connections WHERE status='needs_reconnect'"
```

Nos logs (`npm run logs`), procure `INTEGRATION_HTTP_FAILED` (com `provider`, `operation`,
`status` e `code`), `INTEGRATION_WORK_RETRY`, `INTEGRATION_WORK_FAILED` e
`INTEGRATION_TOKEN_REVOKED`.

| Código | O que significa | O que fazer |
|---|---|---|
| `HTTP_UNAUTHORIZED` | O serviço recusou o token | Confira se a ligação virou `needs_reconnect`; o dono conecta de novo em Conexões |
| `HTTP_SERVER_ERROR`, `HTTP_TIMEOUT`, `HTTP_NETWORK` | Serviço fora do ar ou lento | Espere as novas tentativas; se esgotaram, tente de novo (abaixo) |
| `HTTP_RATE_LIMITED` | Limite de chamadas do serviço | Espere; se repetir, reduza o volume |
| `INTEGRATION_RECONNECT_REQUIRED` | Ligação desligada ou sem token legível | O dono conecta de novo |
| `UNKNOWN_KIND` | Tipo de aviso sem tratador | Normal para avisos que o Pazo não usa |

## Tentar de novo

Depois de corrigir a causa, devolva o item para a fila; o cron pega no minuto seguinte. Faça só
para ids conferidos acima.

```sh
npx wrangler d1 execute pazo-db --remote --command "UPDATE integration_events SET status='pending',attempts=0,next_attempt_at=0,finished_at=NULL WHERE id=<id> AND status='failed'"
npx wrangler d1 execute pazo-db --remote --command "UPDATE integration_jobs SET status='pending',attempts=0,next_attempt_at=0,finished_at=NULL WHERE id=<id> AND status='failed'"
```

O tratamento sempre reconsulta o serviço: tentar de novo um aviso de pagamento nunca confirma
nada que o serviço não confirme.
