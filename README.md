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
