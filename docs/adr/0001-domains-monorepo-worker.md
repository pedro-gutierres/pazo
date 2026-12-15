# ADR 0001 — Monólito Modular por Domínios em Cloudflare Worker Único

- **Status:** Aceito
- **Data:** 2026-11-27

## Contexto

O Pazo reúne atendimento por IA (WhatsApp e Instagram Direct), agenda, catálogo, regras de atendimento, CRM, follow-up, tracking/CAPI, cobrança Stripe Billing e gestão de equipes em um produto SaaS multi-tenant com latência baixa na borda.

Dividir o sistema cedo demais em múltiplos microserviços adicionaria latência de rede entre serviços, coordenação de deploy, duplicação de tipos e complexidade de testes sem ganho real.

## Decisão

Manter um **único Cloudflare Worker** organizado em **domínios explícitos sob `src/`** (`account/`, `agenda/`, `attendance/`, `billing/`, `catalog/`, `channels/`, `crm/`, `rules/`, `shared/`, `support/`, `routes/`, `views/`, `client/`), com:

1. Rotas HTTP finas em `src/routes/` delegando regra de negócio aos módulos de domínio;
2. Um único motor de atendimento por IA (`src/attendance/engine/engine.ts`) compartilhado entre produção e simulador;
3. Um único banco D1 transacional (`DB`), armazenamento de mídia em R2 (`MEDIA_BUCKET`) e filas assíncronas (`INBOX`, `WA_IMPORT`) processadas pelo mesmo Worker.

## Consequências

### Positivas
- Deploy atômico e testes integrados rápidos em memória (`MockD1Database` via `node:sqlite`).
- Zero divergência de contrato entre webhooks, filas, APIs, simulador e painel.
- Custos previsíveis e latência mínima na borda Cloudflare.

### Negativas / Trade-offs
- Exige disciplina arquitetural para evitar acoplamento cruzado entre domínios e respeitar o limite de CPU por invocação de Worker (mitigado por filas assíncronas e separação de crons).
