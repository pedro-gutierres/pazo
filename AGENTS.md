# Guia de Arquitetura e Regras do Repositório — Pazo

Este arquivo é o **mapa oficial da casa** do projeto Pazo. Qualquer agente de IA ou desenvolvedor que alterar este repositório deve seguir estas convenções para manter o código limpo, previsível e fiel às regras configuradas pelo usuário.

## Mapa dos domínios (`src/`)

Nunca adicione arquivos soltos na raiz de `src/` (apenas `index.ts` e `db.ts` permanecem lá). Cada módulo pertence a um domínio claro:

| Pasta | Responsabilidade |
|---|---|
| `src/attendance/` | Cérebro do atendimento por IA: prompt modular (`prompt/`), motor unificado (`engine.ts`), ferramentas nativas (`tools.ts`), adaptador de produção (`reply-engine.ts`), simulador (`simulation-ai.ts`), ativação por canal e sanitização de texto. |
| `src/rules/` | Contrato dos **4 objetivos oficiais de regras** (`schedule_service`, `qualify_handoff`, `sell_link`, `support_triage`), validação, impacto de alterações e repositório D1. |
| `src/catalog/` | Catálogo de serviços e produtos (preços, moedas, elegibilidade, pagamento antecipado e escopo de profissionais). |
| `src/channels/` | Integração multicanal (WhatsApp e Instagram): pipeline da fila (`pipeline.ts` → `inbound.ts` → `attendance/reply-engine.ts` → `delivery.ts`), transportes, saúde de conexão e repositórios de conversas. |
| `src/agenda/` | Agenda compartilhada: agendamentos, conflitos, bloqueios, prontidão, confirmações de véspera e profissionais. |
| `src/crm/` | Pipeline CRM, follow-ups automáticos, tracking/CAPI e entregas de webhooks externos. |
| `src/billing/` | Planos, cotas, ciclo de cobrança e integração Paddle (incluindo sandbox). |
| `src/account/` | Autenticação, sessões, permissões, workspaces, módulos, onboarding, gestão centralizada de equipes, roteamento por subdomínio dinâmico (`<slug>.pazo.dev`), verificação de cadastro e e-mails. |
| `src/support/` | Assistente de suporte da própria plataforma Pazo (separado do atendimento aos clientes do negócio). |
| `src/shared/` | Infraestrutura transversal sem regra de negócio específica (`types.ts`, `claude.ts`, `http.ts`, `dates.ts`, `media.ts`, `voice.ts`, `slug.ts`, `dashboard-navigation.ts`). |
| `src/routes/` | Handlers HTTP finos: validam sessão/permissão/payload e delegam a regra de negócio ao módulo do domínio. |
| `src/views/` | Templates HTML renderizados no servidor (SSR). |
| `src/client/` | Frontend TypeScript do painel compilado via `npm run build:client` para `public/js/`. |

## Regras de ouro para evolução do projeto

1. **Quatro objetivos oficiais de regra:** os únicos valores válidos de `objective_type` são `schedule_service`, `qualify_handoff`, `sell_link` e `support_triage`. Todo serviço ou produto usado em regras vem do catálogo.
2. **Substitua e limpe (não acumule legado):** quando um conceito de produto mudar ou for unificado, remova o formato antigo, crie a migração D1 correspondente e atualize os testes — não empilhe caminhos paralelos de compatibilidade antiga sem necessidade explícita de clientes reais.
3. **Produção e Simulador compartilham o mesmo motor:** regras de atendimento, catálogo, prioridade da regra e `allow_catalog_actions` passam pelo mesmo motor (`attendance/engine.ts` + `attendance/tools.ts` + `attendance/prompt/`), sem divergir entre produção (`attendance/reply-engine.ts` → `channels/delivery.ts`) e simulador (`attendance/simulation-ai.ts`).
4. **Acesso ao catálogo e prioridade da regra:** a IA conhece o catálogo do negócio para responder dúvidas com fidelidade e naturalidade, sempre priorizando as ofertas da regra selecionada. A permissão `allow_catalog_actions` controla estritamente se ela pode vender (link/instruções) ou agendar itens fora da regra — validado sempre no backend.
5. **Rotas finas:** evite lógica complexa de IA, SQL ou regras de negócio dentro de `src/routes/`; concentre a regra no domínio correspondente.
6. **Migrações D1 limpas e sequenciais:** `migrations/0001_schema.sql` é o baseline imutável do banco. Novas alterações de schema devem ser criadas como `migrations/NNNN_<dominio>_<descricao>.sql` (ex.: `0002_crm_add_deal_source.sql`), testadas na suíte local e aplicadas (`npm run db:migrate:local` / `npm run db:migrate:remote`) antes de publicar o Worker.
7. **Validação obrigatória antes de concluir qualquer alteração:**
   ```bash
   npm run typecheck && npm run build && npm test
   ```
