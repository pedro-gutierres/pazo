# Runbook — Rotação de Segredos e Manutenção de Superadmin

Este guia descreve como configurar e rotacionar segredos críticos do Pazo no Cloudflare Workers sem derrubar o serviço inesperadamente.

> **Importante:** `wrangler.jsonc` define `"keep_vars": true` para preservar variáveis cadastradas no painel da Cloudflare entre deploys. Segredos nunca devem ser commitados em `wrangler.jsonc` nem no Git.

---

## 1. Rotação de `AUTH_SECRET` (Sessões HMAC)

**Impacto:** invalida imediatamente todas as sessões autenticadas (`auth_session`) — todos os usuários precisarão fazer login novamente. (Sessões também podem ser revogadas por conta individualmente via `session_version` em troca/reset de senha ou `POST /api/auth/logout-all`.)

```sh
# Gerar segredo criptográfico de 256 bits (32 bytes em hex)
openssl rand -hex 32 | npx wrangler secret put AUTH_SECRET
```

**Checklist pós-rotação:**
1. Confirmar que `TOKEN_ENCRYPTION_KEY` está configurada separadamente (obrigatória e independente de `AUTH_SECRET`).
2. Testar login no domínio principal (`pazo.dev`) e em um portal de equipe (`<slug>.pazo.dev`).

---

## 2. Gestão de `TOKEN_ENCRYPTION_KEY` (Tokens de Canais, CAPI e Webhooks)

**Impacto:** chave **dedicada obrigatória** (sem fallback para `AUTH_SECRET` nem aceitação de tokens em texto puro) usada em AES-GCM (`enc:v1:`) para `channel_accounts.access_token_enc` (WhatsApp e Instagram), os tokens das integrações (`integration_connections.access_token_enc`/`refresh_token_enc` e os logins em andamento de `oauth_states`), `workspace_tracking_configs.meta_custom_token_enc` (pixel próprio), `workspace_webhooks.secret_enc` e PINs de coexistência.

- **Nunca altere `TOKEN_ENCRYPTION_KEY` sem re-criptografar os registros existentes** (em pré-lançamento sem contas conectadas, pode ser definida diretamente). Sem re-criptografar, toda integração ligada (Mercado Pago, Google Agenda) passa a pedir um novo login (`needs_reconnect`) no primeiro uso.

```sh
openssl rand -hex 32 | npx wrangler secret put TOKEN_ENCRYPTION_KEY
```

---

## 3. Rotação sem Downtime de `META_APP_SECRET` / `META_APP_SECRETS`

O Pazo aceita múltiplos app secrets separados por vírgula em `META_APP_SECRETS` na validação HMAC-SHA256 dos webhooks da Meta, e usa `META_APP_SECRET` como segredo primário no OAuth:

1. Gere o novo segredo no App Dashboard da Meta.
2. Atualize `META_APP_SECRETS` com `"<novo>,<antigo>"`:
   ```sh
   npx wrangler secret put META_APP_SECRETS
   ```
3. Atualize `META_APP_SECRET` para o `<novo>`:
   ```sh
   npx wrangler secret put META_APP_SECRET
   ```
4. Após confirmar que os webhooks assinados com o novo segredo estão passando, remova o `<antigo>` de `META_APP_SECRETS`.

---

## 4. Rotação de `WA_VERIFY_TOKEN` e `IG_VERIFY_TOKEN`

1. Atualize o secret correspondente (`npx wrangler secret put WA_VERIFY_TOKEN` ou `IG_VERIFY_TOKEN`).
2. Revalide o callback `/webhook` ou `/webhook/instagram` no painel da Meta usando o novo valor.

---

## 5. Integrações: Mercado Pago e Google Agenda

Cada serviço só aparece no painel quando as variáveis dele existem. Copie os valores do painel do serviço direto para o Worker, sem passar por chat ou arquivo versionado.

| Variável | Onde pegar | Efeito de trocar |
|---|---|---|
| `MP_CLIENT_ID`, `MP_CLIENT_SECRET` | Aplicação do Pazo no Mercado Pago (Credenciais) | Trocar o secret não derruba as ligações; as renovações seguintes usam o novo. Trocar de aplicação exige reconectar todos os negócios. |
| `MP_WEBHOOK_SECRET` | Aplicação do Pazo no Mercado Pago (Webhooks → assinatura secreta) | Avisos assinados com a chave antiga passam a ser recusados (`401`) e o Mercado Pago tenta de novo; troque nos dois lados juntos. |
| `MP_PLATFORM_ID` | Programa de Parcerias do Mercado Pago para plataformas (opcional) | Só identifica o Pazo nas orders novas; trocar não afeta cobranças abertas. |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` | Projeto do Pazo no Google Cloud (Credenciais → cliente OAuth Web) | Trocar o secret do mesmo cliente não derruba as ligações. Trocar de cliente invalida os refresh tokens: todas as pessoas precisam conectar de novo. |

```sh
npx wrangler secret put MP_CLIENT_ID
npx wrangler secret put MP_CLIENT_SECRET
npx wrangler secret put MP_WEBHOOK_SECRET
npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
```

Os endereços de retorno cadastrados nos serviços ficam no domínio principal: `https://pazo.dev/integrations/mercadopago/callback` e `https://pazo.dev/integrations/google_calendar/callback`. Na aplicação do Mercado Pago, deixe o PKCE ligado. A aplicação é de Checkout Pro com a API de Orders (não Preferences). Cadastre `https://pazo.dev/integrations/mercadopago/webhook` em Webhooks, nos modos Teste e Produção, com os eventos "Order (Mercado Pago)" e "Vinculação de aplicações": o endereço dos avisos não vai em cada cobrança.

Para testar, crie um vendedor e um comprador de teste na aplicação do Mercado Pago (mesmo país). Conecte o vendedor de teste em Conexões (o login é o normal: as credenciais de uma conta de teste já movimentam dinheiro de mentira) e pague o link logado com o comprador de teste. Não use token de teste (`test_token`): com contas de teste, o checkout recusa o pagamento.

---

## 6. Atualização de `SUPERADMIN_EMAILS`

`SUPERADMIN_EMAILS` fica em `wrangler.jsonc` (`vars`) como allowlist separada por vírgula (somente contas com `users.role = 'superadmin'` **e** presentes na allowlist têm acesso a `/admin` e `/api/admin/*`).

Para alterar quem tem acesso administrativo global:
1. Atualize `SUPERADMIN_EMAILS` em `wrangler.jsonc` (ou nas variáveis do Worker na Cloudflare).
2. Publique o Worker (`npm run deploy`) e confirme em `/api/admin/overview` que contas removidas recebem `403`.
