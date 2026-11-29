# Pazo

Plataforma inteligente de atendimento, triagem, vendas e agendamento multicanal (**WhatsApp** e **Instagram Direct**) com inteligência artificial, agenda compartilhada, CRM, follow-up e portal de equipes, executada em Cloudflare Workers + D1 + KV + R2 + Queues.

## Requisitos

- **Node.js 24+** com suporte nativo a `node:sqlite` (use `nvm use` com o arquivo [`.nvmrc`](.nvmrc))
- **Cloudflare Wrangler CLI** (`npx wrangler`)

## Instalação e Desenvolvimento

```sh
# 1. Usar Node 24+
nvm use

# 2. Instalar dependências
npm install

# 3. Criar variáveis locais a partir do modelo canônico
cp .dev.vars.example .dev.vars

# 4. Aplicar o schema consolidado no banco local (Cloudflare D1)
npm run db:migrate:local

# 5. Compilar CSS/JS do painel e iniciar o servidor local
npm run dev
```

> **Artefatos de build:** os bundles gerados em `public/js/` e `public/css/tailwind.css` não são versionados no Git — eles são compilados automaticamente por `npm run build` (e pelos hooks `predev` e `predeploy`). Apenas `public/css/pazo.css`, `public/brand/` e `public/_headers` permanecem rastreados.

## Validação e Testes

```sh
# Lint e verificação de formatação (Biome)
npm run lint
npm run format:check

# Formatar automaticamente os arquivos do repositório
npm run format

# Checagem estática de tipos (Worker + Client)
npm run typecheck

# Build de CSS (Tailwind) e JS modular do painel (esbuild)
npm run build

# Consistência da documentação, migrações e .dev.vars.example
npm run check:docs

# Execução de todas as suítes de testes (descoberta automática de tests/**/*.test.ts)
npm test

# Filtrar suítes específicas ou rodar em modo watch
npm test -- clinic-whatsapp
npm run test:watch -- overview
```

A CI usa Node 24 e executa os mesmos seis comandos de validação exigidos pelo [`AGENTS.md`](AGENTS.md). O teste [`webhook-queue-reply-e2e`](tests/channels/webhook-queue-reply-e2e.test.ts) cobre WhatsApp e Instagram do webhook assinado até a entrega, com D1 local e dublês para a IA e a API da Meta.

## Configuração de Ambiente e Segredos

Todas as variáveis e segredos suportados pelo Worker estão documentados em [`.dev.vars.example`](.dev.vars.example). Para desenvolvimento local, copie-o para `.dev.vars` (ignorado pelo Git) e preencha os valores necessários.

Em produção, configure segredos via `npx wrangler secret put <NOME>` (nunca em `wrangler.jsonc`). Para rotação de `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `META_APP_SECRET(S)` e manutenção de `SUPERADMIN_EMAILS`, siga o [runbook de rotação de segredos](docs/runbooks/rotate-secrets.md).

Configure também o binding KV `AUTH_LIMITS` no ambiente publicado. Ele protege os fluxos de autenticação contra excesso de tentativas; sem o binding, o limitador não é aplicado.

## Dados do Negócio, Regras e Canais

- `tenants.bot_config` guarda informações e políticas compartilhadas do negócio. As preferências por canal ficam em `bot_config.channels.<canal>` (incluindo `rule_id` e `allow_catalog_actions`).
- `GET`/`PATCH /api/business/config` gerenciam os dados compartilhados; `GET`/`PATCH /api/channels/<canal>/config` gerenciam WhatsApp e Instagram.
- `/api/rules` gerencia as regras de atendimento nos **4 objetivos oficiais** (`schedule_service`, `qualify_handoff`, `sell_link`, `support_triage`), sempre integradas ao catálogo (`/api/catalog`).
- Conversas são isoladas por negócio, canal, conta conectada e contato: `GET /api/channels/<canal>/conversations`, `GET .../<id>/messages`, `.../sync`, `.../<id>/pause`, `.../<id>/send` e `.../<id>/clear` (com envio externo implementado para **WhatsApp** e **Instagram Direct**).

## Filas e Monitoramento

O Worker usa `INBOX` para atendimento e `WA_IMPORT` para importação do WhatsApp. Quando um job esgota as tentativas, sua fila de falhas (DLQ) registra somente metadados operacionais no D1, por 30 dias. O painel `/admin`, exclusivo para superadmins, mostra totais de 24 horas e 7 dias e até 10 ocorrências recentes. Consulte o [runbook de filas](docs/runbooks/queue-dead-letters.md) antes de configurar o ambiente ou investigar falhas.

## Banco de Dados e Migrações (D1)

O Pazo está em **pré-lançamento, sem usuários reais**. O ambiente público serve para testes no navegador; um deploy nele não muda o status do produto. Até o titular confirmar o lançamento, o schema completo fica consolidado em [`migrations/0001_schema.sql`](migrations/0001_schema.sql), sem manter formatos legados. Depois disso, use migrações sequenciais.

`npm run db:check:remote` compara o schema remoto com o esperado, sem ler registros. `npm run deploy` faz essa verificação antes de publicar. Consulte o [runbook de migrações D1](docs/runbooks/d1-migration.md) antes de atualizar o banco alvo.

## Documentação e Convenções

- [Índice da Documentação (`docs/README.md`)](docs/README.md) — ponto de partida para arquitetura, design system, homologação, ADRs e runbooks.
- [Guia de Arquitetura e Regras do Repositório (`AGENTS.md`)](AGENTS.md) — mapa de domínios e regras de ouro para desenvolvedores e agentes de IA.
- [Sistema de Design (`DESIGN.md`)](DESIGN.md) — identidade visual, tokens e componentes de interface.
- [Guia de Contribuição (`CONTRIBUTING.md`)](CONTRIBUTING.md) — padrão de branches, commits, testes e PRs.
- `skills-lock.json` — lockfile mantido na raiz pela CLI `skills` para sincronizar skills locais de agentes (`.agents/`, ignorado no Git).
