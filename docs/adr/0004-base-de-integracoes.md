# ADR 0004 — Base de integrações com serviços de fora

- **Status:** Aceito
- **Data:** 2026-12-08

## Contexto

O Marco 5 liga o Pazo ao Mercado Pago (Pix e link de pagamento), ao Google Agenda (por pessoa e
do negócio) e à Shopify (catálogo e link de carrinho). WhatsApp e Instagram já resolveram OAuth,
tokens e avisos cada um do seu jeito. Sem uma base comum, cada serviço novo repetiria login,
criptografia, assinatura de aviso e nova tentativa, com risco de token legível, aviso tratado
duas vezes ou perdido.

## Decisão

- Um domínio `src/integrations/` é dono das ligações (`integration_connections`), do `state` de
  todo login OAuth do Pazo (`oauth_states`, usado também pelo Instagram), dos avisos recebidos
  (`integration_events`) e das chamadas de saída com nova tentativa (`integration_jobs`).
- Um adaptador por serviço (`OAuthProviderAdapter`) só fala com o serviço e devolve dados
  tipados. `src/integrations/` não importa `payments`, `agenda`, `catalog`, `contacts` nem
  verticais; quem liga o resultado ao domínio dono do dado é `src/app/integrations-*.ts`.
- Login OAuth com código de autorização + PKCE `S256`, em duas pernas, porque o cookie de sessão
  é só do subdomínio da equipe: o retorno fixo `https://<domínio>/integrations/<serviço>/callback`
  troca o código sem sessão e guarda o resultado criptografado no próprio `state`; o `finish`, no
  portal de quem começou e com a sessão dele, grava a ligação. Sem a segunda perna, nada é
  gravado e o token pendente vence com o `state` (10 minutos).
- Tokens sempre no envelope `enc:v1` (ADR 0002). Renovação 5 minutos antes de vencer, com
  gravação condicional por `token_version`: quem perde a corrida relê a ligação. Refresh token
  recusado vira `needs_reconnect`.
- Aviso de fora: a rota confere a assinatura, grava em `integration_events` (índice único por
  serviço + id do aviso) e trata em `waitUntil`; o cron de minuto retoma os pendentes com espera
  crescente (1, 5, 15, 60 min, 3 h, 12 h) e, depois de 7 tentativas, marca `failed`. O aviso não
  guarda o corpo: o tratamento sempre reconsulta o serviço.
- Catracas: `integrationsImportsOwners = 0`, `integrationTokensOutsideIntegrations = 0` e
  `integrationHostsOutsideIntegrations = 0` em `tests/operations/architecture.test.ts`.

## Consequências

### Positivas
- Um lugar só para tokens, assinaturas, repetição de avisos e novas tentativas; serviço novo
  entra como adaptador e registro em `src/integrations/integration-providers.ts`.
- Tudo testável sem rede: `tests/helpers/integration-fetch.ts` responde com gravações de
  `tests/fixtures/integrations/` e acusa chamada não prevista.
- Um serviço só aparece quando as variáveis dele existem.

### Negativas / Trade-offs
- Um domínio a mais e uma tabela de `state` mais larga do que o Instagram precisa.
- Sem fila nova: o volume baixo de avisos é retomado pelo cron de minuto, em lotes de 20.
- Os tokens dos canais continuam em `channel_accounts`; mover os canais para
  `integration_connections` fica para depois.

## Alternativas Consideradas
- Cada integração dentro do domínio que usa (`payments/mercadopago`, `agenda/google`): perto de
  quem usa, mas espalha conexões e segurança em três lugares.
- Registro declarativo de integrações (como o de verticais): exagerado para três serviços; dá
  para chegar nele a partir desta base.
