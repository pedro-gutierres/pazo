# Pazo

Plataforma inteligente de atendimento, triagem e agendamento via WhatsApp com inteligência artificial para clínicas.

## Requisitos

- Node.js 24+ com suporte a `node:sqlite`
- Cloudflare Wrangler CLI

## Instalação e Desenvolvimento

```sh
# Instalar dependências
npm install

# Aplicar migrações no banco local (Cloudflare D1)
npm run db:migrate:local

# Iniciar servidor local
npm run dev
```

## Validação e Testes

```sh
# Checagem de tipos estáticos
npm run typecheck

# Execução de todos os testes unitários e de integração
npm test
```

Veja o [checklist de homologação](docs/README-HOMOLOGACAO.md) para acompanhar os testes com a Meta e as demais verificações das Etapas 1 a 4.

## Configuração de Ambiente

Crie o arquivo `.dev.vars` (ignorado pelo Git) com as variáveis necessárias para desenvolvimento local:

```env
META_APP_SECRETS=
WA_VERIFY_TOKEN=
ANTHROPIC_API_KEY=
AUTH_SECRET=
TOKEN_ENCRYPTION_KEY=
RESEND_API_KEY=
EMAIL_FROM=Pazo <seguranca@pazo.dev>
```

## Dados do negócio e canais

`tenants.bot_config` guarda as informações e políticas compartilhadas. As escolhas de atendimento ficam em `bot_config.channels.<canal>`. Configurações antigas são migradas para `channels.whatsapp`.

Para gravações novas, use `PATCH /api/business/config` para dados compartilhados e `PATCH /api/channels/whatsapp/config` para instruções do WhatsApp. Os dois endpoints recebem apenas os campos da sua área e preservam o restante do JSON. O mesmo formato de parâmetros aceita outros identificadores de canal na rota quando uma integração for adicionada.

Conversas novas são identificadas por negócio, canal, conta e contato. `GET /api/channels/<canal>/conversations` lista conversas; `GET /api/channels/<canal>/conversations/<id>/messages` lê o histórico. O endpoint `.../sync` informa alterações; `.../<id>/pause`, `.../<id>/send` e `.../<id>/clear` executam ações. O envio externo está implementado apenas para WhatsApp.

Antes de publicar uma versão que use essas rotas, aplique as migrações D1 `0026` a `0028`. Elas preservam IDs de mensagens e agendamentos, mídia e histórico existente. Não execute a migração remota sem um backup e sem coordenar a publicação do Worker correspondente.
