# Índice da Documentação — Pazo

Comece pelo [`README.md`](../README.md) (setup e comandos) e pelo [`AGENTS.md`](../AGENTS.md) (mapa de domínios, regras e fluxo de trabalho).

## Produto e experiência

- [Diagnóstico, pilotos, evidências e decisões de produto](produto/README.md)

## Arquitetura e contratos

- [Arquitetura e Contratos Operacionais](architecture.md) — fluxo ponta a ponta de mensagens, canais, banco de dados e convenções de formulários.
- [Contratos de Webhooks de Saída](tracking-webhooks.md) — envelope JSON, cabeçalhos e assinatura `X-Pazo-Signature`.

## Homologação

- [Checklist de Homologação](homologacao.md) — validação em ambiente isolado (WhatsApp, CAPI, Webhooks, CRM e Follow-up).
- [Homologação e App Review da Meta](meta-app-review.md) — configuração e App Review do WhatsApp e do Instagram.

## Decisões de Arquitetura (ADRs)

- [Template de ADR](adr/template.md)
- [ADR 0001 — Monólito Modular por Domínios em Cloudflare Worker](adr/0001-domains-monorepo-worker.md)
- [ADR 0002 — Criptografia AES-GCM de Tokens por Tenant](adr/0002-encrypted-tokens-per-tenant.md)

## Runbooks Operacionais

- [Rotação de Segredos e Manutenção de Superadmin](runbooks/rotate-secrets.md)
- [Aplicação e Recuperação de Migrações D1](runbooks/d1-migration.md)
- [Provisionamento e Monitoramento das Filas de Falhas](runbooks/queue-dead-letters.md)
- [Logs do Worker: formato e como achar uma falha](runbooks/logs.md)
- [Google Agenda: cliente OAuth, segredos e testes](runbooks/google-agenda.md)
