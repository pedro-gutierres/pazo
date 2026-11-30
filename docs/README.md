# Índice da Documentação — Pazo

Use este índice como ordem recomendada de leitura para entender a arquitetura, o sistema visual, os fluxos de homologação e os procedimentos operacionais do Pazo.

## 1. Visão Geral e Arquitetura

1. [README do Repositório](../README.md) — requisitos, setup local, comandos de teste e visão geral.
2. [Mapa de Domínios e Regras (`AGENTS.md`)](../AGENTS.md) — responsabilidades de cada pasta em `src/` e regras obrigatórias de evolução.
3. [Arquitetura e Contratos Operacionais](architecture.md) — fluxo ponta a ponta de mensagens, canais WhatsApp/Instagram, banco de dados e homologação Meta.
4. [Contratos de Webhooks de Saída](tracking-webhooks.md) — envelope JSON, cabeçalhos e assinatura `X-Pazo-Signature`.

## 2. Design e Interface

5. [Sistema de Design (`DESIGN.md`)](../DESIGN.md) — princípios visuais, tokens de cor, tipografia e padrões de UI.
6. [Referência de Design System](design-system.md) — especificações de componentes e acessibilidade.
7. [Guia de Linguagem e Terminologia](language-guide.md) — regras oficiais de linguagem e conceitos para textos visíveis ao usuário.

## 3. Homologação e Contribuição

8. [Checklist de Homologação](README-HOMOLOGACAO.md) — validação em ambiente isolado (WhatsApp, CAPI, Webhooks, CRM e Follow-up).
9. [Guia de Contribuição](../CONTRIBUTING.md) — fluxo de branches, commits, testes e critérios de PR.

## 4. Decisões de Arquitetura (ADRs)

- [Template de ADR](adr/template.md)
- [ADR 0001 — Monólito Modular por Domínios em Cloudflare Worker](adr/0001-domains-monorepo-worker.md)
- [ADR 0002 — Criptografia AES-GCM de Tokens por Tenant](adr/0002-encrypted-tokens-per-tenant.md)

## 5. Runbooks Operacionais

- [Rotação de Segredos e Manutenção de Superadmin](runbooks/rotate-secrets.md)
- [Aplicação e Recuperação de Migrações D1](runbooks/d1-migration.md)
- [Provisionamento e Monitoramento das Filas de Falhas](runbooks/queue-dead-letters.md)
