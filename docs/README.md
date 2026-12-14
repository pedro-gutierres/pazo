# Índice da Documentação — Pazo

Comece pelo [`README.md`](../README.md) (setup e comandos) e pelo [`AGENTS.md`](../AGENTS.md) (mapa de domínios, regras e fluxo de trabalho).

## Arquitetura e contratos

- [Arquitetura e Contratos Operacionais](architecture.md) — fluxo ponta a ponta de mensagens, canais, banco de dados e convenções de formulários.
- [Contratos de Webhooks de Saída](tracking-webhooks.md) — envelope JSON, cabeçalhos e assinatura `X-Pazo-Signature`.

## Homologação e Meta

- [Homologação Externa Pendente](homologacao.md) — os 4 itens externos ainda não testados.
- [Configuração e App Review da Meta](meta-app-review.md) — WhatsApp, Instagram Direct e CAPI na Meta.

## Decisões de Arquitetura (ADRs)

- [Template de ADR](adr/template.md)
- [ADR 0001 — Monólito Modular por Domínios em Cloudflare Worker](adr/0001-domains-monorepo-worker.md)
- [ADR 0002 — Criptografia AES-GCM de Tokens por Tenant](adr/0002-encrypted-tokens-per-tenant.md)
- [ADR 0003 — Gatilhos do Banco de Dados](adr/0003-gatilhos-do-banco.md)
- [ADR 0004 — Base de Integrações](adr/0004-base-de-integracoes.md)
- [ADR 0005 — Identidade Explícita e Múltiplas Conexões por Negócio](adr/0005-multiplas-conexoes-por-negocio.md)

## Runbooks Operacionais

- [Aplicação e Recuperação de Migrações D1](runbooks/d1-migration.md)
- [Provisionamento e Monitoramento das Filas de Falhas](runbooks/queue-dead-letters.md)
- [Rotação de Segredos e Manutenção de Superadmin](runbooks/rotate-secrets.md)
- [Logs do Worker: formato e como achar uma falha](runbooks/logs.md)
- [Integrações: avisos e chamadas de saída](runbooks/integrations.md)
- [Mercado Pago: aplicação, segredos e testes](runbooks/mercado-pago.md)
- [Google Agenda: cliente OAuth, segredos e testes](runbooks/google-agenda.md)
