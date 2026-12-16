# Pazo

Plataforma inteligente de atendimento, triagem, vendas e agendamento multicanal (**WhatsApp** e **Instagram Direct**) com inteligência artificial, agenda compartilhada, CRM, follow-up e portal de equipes, executada em Cloudflare Workers + D1 + R2 + Workers AI + Queues.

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

> **Artefatos de build:** os arquivos com hash em `public/js/` e `public/css/`, junto com `public/asset-manifest.json`, são gerados localmente — eles são compilados automaticamente por `npm run build` (e pelo `build.command` do `wrangler.jsonc`, que roda em todo `wrangler dev` e `wrangler deploy`, inclusive quando chamados direto via `npx`). `public/brand/`, `public/fonts/` e `public/_headers` permanecem rastreados.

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

# Execução de todas as suítes de testes, várias em paralelo (descoberta automática de tests/**/*.test.ts)
npm test

# Filtrar suítes, listar cada teste ou fixar quantas suítes rodam ao mesmo tempo
npm test -- whatsapp-connect
npm test -- --verbose
PAZO_TEST_JOBS=2 npm test

# Rodar de novo a cada alteração
npm run test:watch -- overview
```

A CI usa Node 24 e executa os mesmos seis comandos de validação exigidos pelo [`AGENTS.md`](AGENTS.md). O teste [`webhook-queue-reply-e2e`](tests/channels/webhook-queue-reply-e2e.test.ts) cobre WhatsApp e Instagram do webhook assinado até a entrega, com D1 local e dublês para a IA e a API da Meta.

## Configuração de Ambiente e Segredos

Todas as variáveis e segredos suportados pelo Worker estão documentados em [`.dev.vars.example`](.dev.vars.example). Para desenvolvimento local, copie-o para `.dev.vars` (ignorado pelo Git) e preencha os valores necessários.

Em produção, configure segredos via `npx wrangler secret put <NOME>` (nunca em `wrangler.jsonc`). Para rotação de `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `META_APP_SECRET(S)`, das variáveis das integrações (`MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_WEBHOOK_SECRET`, `MP_PLATFORM_ID`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`) e manutenção de `SUPERADMIN_EMAILS`, siga o [runbook de rotação de segredos](docs/runbooks/rotate-secrets.md).

Os limites de autenticação são armazenados no D1.

## Dados do negócio, atendimentos e conexões

- `tenants.business_profile` guarda o perfil e as políticas do negócio. O catálogo vive em `catalog_items`, as seleções de regras do Consultivo em `consultive_attendance_rules`, os vínculos em `attendance_bindings` e a opção de digitação por conta em `channel_settings`.
- `GET`/`PATCH /api/business/config` gerenciam os dados compartilhados; `GET`/`PATCH /api/channels/<canal>/config` gerenciam WhatsApp e Instagram.
- `/api/rules` gerencia as regras de atendimento nos **4 objetivos oficiais** (`schedule_service`, `qualify_handoff`, `sell_link`, `support_triage`), sempre integradas ao catálogo (`/api/catalog`).
- Conversas são isoladas por negócio, canal, conta conectada e contato: `GET /api/channels/<canal>/conversations`, `GET .../<id>/messages`, `.../sync`, `.../<id>/pause`, `.../<id>/send` e `.../<id>/conversion` (com envio externo implementado para **WhatsApp** e **Instagram Direct**).
- Cada evento Meta de Tráfego guarda a conexão de origem e a versão usada. As preferências de envio e os conjuntos nativos ficam em `connection_tracking_configs`. O pixel próprio continua por negócio. O schema permite várias conexões ativas por canal no mesmo negócio. Cada identidade externa pode estar ativa em um único negócio.

## Filas e Monitoramento

O Worker usa `INBOX` para atendimento e `WA_IMPORT` para importação do WhatsApp. Quando um job esgota as tentativas, sua fila de falhas (DLQ) registra somente metadados operacionais no D1, por 30 dias. O painel `/admin`, exclusivo para superadmins, mostra totais de 24 horas e 7 dias e até 10 ocorrências recentes. Consulte o [runbook de filas](docs/runbooks/queue-dead-letters.md) antes de configurar o ambiente ou investigar falhas. Avisos e chamadas das integrações (Mercado Pago, Google Agenda, Shopify) seguem o [runbook de integrações](docs/runbooks/integrations.md); a aplicação, os segredos e os testes do Mercado Pago estão no [runbook do Mercado Pago](docs/runbooks/mercado-pago.md), e os do Google Agenda no [runbook do Google Agenda](docs/runbooks/google-agenda.md).

## Banco de Dados e Migrações (D1)

O Pazo está em **pré-lançamento, sem usuários reais**. O ambiente público serve para testes no navegador; um deploy nele não muda o status do produto. Até o titular confirmar o lançamento, o schema completo fica consolidado em [`migrations/0001_schema.sql`](migrations/0001_schema.sql), sem manter formatos legados. Depois disso, use migrações sequenciais.

`npm run db:check:remote` compara o schema remoto com o esperado, sem ler registros. `npm run deploy` faz essa verificação antes de publicar. Consulte o [runbook de migrações D1](docs/runbooks/d1-migration.md) antes de atualizar o banco alvo.

## Documentação e Convenções

- [`AGENTS.md`](AGENTS.md) — mapa de domínios, regras de ouro, validação, deploy e commits para desenvolvedores e agentes de IA. O [`CLAUDE.md`](CLAUDE.md) apenas importa esse arquivo.
- [Índice da Documentação (`docs/README.md`)](docs/README.md) — arquitetura, homologação, Meta, ADRs e runbooks.
