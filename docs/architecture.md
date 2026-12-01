# Arquitetura do Pazo

## Estado operacional

O Atendimento suporta WhatsApp e Instagram Direct. O negócio tem uma agenda compartilhada
e conversas independentes por canal, conta e contato. Cada canal usa uma regra escolhida
manualmente pelo titular ou administrador e tem sua própria prontidão e ativação.

O WhatsApp usa as credenciais existentes em `tenants`. O Instagram usa uma conta
profissional ativa por workspace, com credencial criptografada em `channel_accounts`.
Reconectar o mesmo perfil recupera suas conversas. Contas anteriores ficam disponíveis
para leitura no histórico.

## Contratos atuais

- `tenants.bot_config` guarda fatos e políticas do negócio. Em `bot_config.channels.<canal>`
  ficam as preferências de comunicação e o `rule_id` da seleção manual.
- `/api/rules` gerencia as regras de atendimento por negócio. Cada objetivo guarda suas
  respostas, objeções e FAQ em `rules.steps_json`.
- `GET`/`PATCH /api/business/config` lê e atualiza dados compartilhados.
  `GET`/`PATCH /api/channels/<canal>/config` lê e grava os parâmetros de WhatsApp ou Instagram.
- `/api/channels/<canal>/conversations` lista conversas. A identidade persistida
  combina negócio, canal, conta conectada e contato externo. Mensagens, polling,
  pausa, envio e limpeza usam o ID da conversa, sempre no escopo do negócio e canal.
- A agenda pertence ao negócio. Um agendamento criado a partir de conversa guarda
  o canal e o ID da conversa de origem. A confirmação automática só é enviada pelo
  WhatsApp quando a origem e a conta conectada correspondem.

## Caminho de uma mensagem

O webhook da Meta valida a assinatura e envia o trabalho para a fila. O consumidor
identifica negócio e conversa, deduplica a mensagem, grava ou recupera mídia,
consulta pausa e permissão de operação, monta o prompt com negócio, canal e agenda,
chama a IA e verifica a versão da regra antes de gravar ações ou enviar a resposta. Falhas transitórias retornam à fila. O mesmo
histórico aparece no painel e pode ser pausado para atendimento humano.

As rotas `/webhook` e `/webhook/instagram` usam a mesma fila. O consumidor aceita jobs
legados de WhatsApp e vincula os jobs do Instagram à versão da conexão. A IA responde
em texto no Instagram. O painel envia texto, foto e áudio dentro da janela de 24 horas.
Os anexos ficam no R2 privado. O envio manual de mídia concede à Meta acesso temporário
ao arquivo assinado e o histórico serve mídia com sessão e autorização por workspace.

O Worker consome `pazo-inbox` e `pazo-whatsapp-import`, além das respectivas filas de falhas (DLQs). A captura em `channels/core/dead-letters.ts` grava apenas fila, ID interno para deduplicação, canal, tipo de tarefa e horário da captura. Não guarda o corpo nem reexecuta a tarefa original. O cron horário apaga ocorrências com mais de 30 dias; `/api/admin/overview` expõe contagens e uma lista recente, sem IDs de mensagens, apenas para superadmins. Consulte o [runbook de filas](runbooks/queue-dead-letters.md).

## Homologação e liberação do WhatsApp

- Usar um app Meta e um Worker de homologação com D1, R2 e filas separados de produção.
  Preparar a configuração Facebook Login for Business com WhatsApp Embedded Signup v5,
  o domínio HTTPS permitido e o callback `/webhook`. Assinar os campos `messages`,
  `account_update`, `history`, `smb_app_state_sync` e `smb_message_echoes` no tópico
  `whatsapp_business_account`.
- Configurar `META_APP_ID`, `META_EMBEDDED_CONFIG_ID` e `WA_VERIFY_TOKEN`. Usar
  `META_APP_SECRET` como segredo primário de OAuth. Segredos adicionais em
  `META_APP_SECRETS` também são aceitos na verificação de assinatura. Provisionar as
  filas de importação e de falhas declaradas no Wrangler e aplicar o schema consolidado
  `migrations/0001_schema.sql` antes do deploy.
- Testar com um número novo e outro no WhatsApp Business. Confirmar conexão, mensagens
  nos dois sentidos, importação autorizada e recusada, espelhamento das respostas do celular,
  cancelamento da resposta pendente e recuperação do PIN do número novo pelo titular.
  Conferir também a operação das conexões anteriores.
- Na homologação da mensageria, testar mensagens de um contato com BSUID e sem telefone
  no webhook, incluindo resposta pelo painel e pela IA. Na Coexistência, conferir se uma
  resposta pelo celular interrompe apenas o turno atendido. Quando o horário empata e
  a Meta não identifica a mensagem respondida, o Pazo mantém a nova resposta pendente.
- Confirmar o App Review, as permissões para clientes externos, a verificação do negócio
  e o status de Tech Provider na Meta antes da liberação. Para o piloto, definir
  `WA_SIGNUP_WORKSPACES` com os IDs dos workspaces autorizados, separados por vírgulas.
  A restrição atua no cadastro e na reconexão, e não interrompe números ativos.
  Acompanhar duração da importação, falhas de conexão e a fila de falhas.
  Remover a restrição após aprovar os dois fluxos.
- Os objetos temporários da importação ficam privados no prefixo `whatsapp-sync/`.
  O Worker remove os objetos processados e limpa lotes expirados. Configurar expiração
  de 3 dias para esse prefixo no R2 como proteção adicional.

[Embedded Signup v5](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5) · [Coexistência](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users)

### Preparação para verificação empresarial e App Review

O app **PAZO** (ID `2185740141977159`) está vinculado a um portfólio empresarial.
No painel da Meta, abrir **Casos de uso → WhatsApp → Personalizar → Tech Provider
onboarding**. A verificação empresarial vem antes do envio do App Review.
O titular faz os dois envios pelo painel. [Painel do app](https://developers.facebook.com/apps/2185740141977159/) · [Guia da Meta para Tech Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)

Em 27 de novembro de 2026, a Meta confirmou `history`, `smb_app_state_sync` e
`smb_message_echoes` na assinatura ativa de `whatsapp_business_account`, com o
callback e os campos anteriores preservados. A entrega desses eventos com uma
conta elegível segue como teste de homologação. As URLs de política de privacidade
e termos cadastradas no app responderam com HTTP 200.

**Verificação do portfólio**

- Conferir razão social, endereço, telefone, e-mail comercial e site do portfólio com
  os dados oficiais da empresa. Separar os comprovantes aceitos para o Brasil que
  a Meta solicitar. Usar o contato comercial que a empresa controla para confirmação.
- Confirmar no painel que o app está vinculado ao portfólio correto antes de enviar.
  Depois da aprovação, conferir se a etapa **Verify your business** aparece concluída. [Central de Segurança do portfólio](https://business.facebook.com/settings/security/)

**App Review do WhatsApp**

- Em 1 de dezembro de 2026, o painel da Meta indicava verificação empresarial
  concluída e análise pendente para `whatsapp_business_messaging` e
  `whatsapp_business_management`, ambas com acesso padrão. O envio fica bloqueado
  para alterações durante a análise. Na tela **Ver detalhes do envio → Uso de
  permissões**, havia um vídeo anexado a cada permissão.
- As configurações básicas incluem ícone, categoria e os endereços públicos de
  [privacidade](https://pazo.dev/privacidade), [termos](https://pazo.dev/termos)
  e [instruções de exclusão de dados](https://pazo.dev/exclusao-de-dados).
- Preparar dois vídeos curtos. No primeiro, mostrar uma mensagem enviada e recebida
  no WhatsApp de teste. Pode ser pelo Pazo ou pelo exemplo de envio da página **API
  Setup**. No segundo, mostrar a criação de um modelo no **WhatsApp Manager**. O Pazo
  usa modelos existentes, e a Meta aceita essa gravação no gerenciador. Usar números
  de teste e manter tokens, PINs e dados de clientes fora da gravação.
- Preparar as instruções do revisor com o endereço do ambiente de teste, a conta
  de teste e os passos para abrir **Conversas → WhatsApp**, selecionar a conversa
  de teste e enviar a mensagem. Informar onde o revisor encontrará a evidência
  de recebimento e o vídeo de criação do modelo. Usar o canal de credenciais
  indicado no formulário do App Review. [Guia do App Review de WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)

**Textos para o rascunho**

- `whatsapp_business_messaging` — O Pazo permite que empresas recebam mensagens
  dos clientes em uma caixa de entrada e respondam pelo número de WhatsApp Business
  que autorizaram. A equipe pode responder manualmente ou ativar a automação de
  atendimento para esse canal.
- `whatsapp_business_management` — Com a autorização da empresa, o Pazo identifica
  a conta de mensagens e o número selecionado no Embedded Signup, confirma a
  associação entre eles, configura a assinatura de webhooks e consulta os modelos
  aprovados disponíveis para os fluxos de acompanhamento.

O sandbox do Embedded Signup permite conferir a autorização e o retorno dos ativos.
Para gravar a mensageria, usar o número de teste da Cloud API e um destinatário de
teste autorizado. Validar a Coexistência ponta a ponta com um número elegível do
WhatsApp Business após a Meta liberar o fluxo, antes de oferecê-lo a clientes. [Sandbox do Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview#sandbox-accounts)

## Homologação do Instagram

- Usar um Worker de homologação com D1, fila e R2 próprios. Aplicar as migrações
  sequenciais de `migrations/` antes de publicar o código. O schema do Instagram
  faz parte de `0001_schema.sql`.
- No App Dashboard da Meta, configurar **Instagram API with Unified Login** com
  `instagram_basic`, `instagram_manage_messages` e `instagram_manage_events` (esta
  última com Advanced Access, exigida pela CAPI de mensagens). Cadastrar os
  endpoints HTTPS `/api/channels/instagram/callback` e `/webhook/instagram`, com o
  campo `messages`.
- Definir `META_APP_ID`, `META_IG_CONFIG_ID` e `META_IG_REDIRECT_URI`, com a URL
  completa cadastrada para o callback. Usar os secrets `META_APP_SECRET` ou
  `META_APP_SECRETS`, `IG_VERIFY_TOKEN` e a chave de criptografia já configurada
  para o Worker. O valor de `IG_VERIFY_TOKEN` deve corresponder ao usado pela Meta.
- Conectar um perfil profissional de teste sem Página vinculada e enviar DMs reais
  de texto, foto e áudio. Confirmar a resposta da IA e os envios manuais nos três
  formatos. Desconectar, testar o bloqueio de envio e reconectar o mesmo perfil.
  Para atender clientes externos, liberar o app na Meta com Advanced Access.
- Em 1 de dezembro de 2026, a prévia da configuração **Pazo Instagram** no Login
  Unificado mostrava exatamente `instagram_basic`, `instagram_manage_messages` e
  `instagram_manage_events`. O painel mostrava a URL de retorno cadastrada e o
  webhook `instagram` inscrito em `messages`. As três permissões estavam com
  acesso padrão e fora do envio de WhatsApp em análise.

[Guia de configuração da Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)

### Gravação para o App Review do Instagram

**Preparação (fazer antes de gravar):**
- Usar o workspace de teste no Pazo (`teste`) com @phbgutierres conectado
- Segunda conta: @palice.z (já é testadora aceita do app)
- Ensaiar todos os passos abaixo antes de gravar
- Resolução 1080p, sem áudio, com legendas em inglês
- Ocultar senhas, tokens e códigos durante a gravação

**Passo 1 — Conexão (`instagram_basic`)**

1. Iniciar com a sessão do Pazo encerrada (tela de login visível)
2. Entrar em `pazo.dev` com a conta do titular do workspace de teste
3. No menu lateral, abrir **Instagram** → clicar em **Conectar com Instagram ou Facebook**
4. Mostrar o diálogo de autorização da Meta (seleção do perfil @phbgutierres)
5. Concluir a autorização e mostrar o perfil conectado no Pazo com username e status "Conectado"

**Passo 2 — Receber e responder mensagem (`instagram_manage_messages`)**

> Nota: com o app em Standard Access, webhooks reais não chegam durante o desenvolvimento.
> A gravação demonstra o fluxo completo usando a rota de teste `/inject-test`.

1. Abrir uma segunda janela/aba com @palice.z logado no Instagram (mostrar a DM enviada)
2. No console do navegador em `pazo.dev`, injetar a mensagem:
   ```
   fetch('/api/channels/instagram/inject-test', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sender_username:'palice.z',text:'Olá, gostaria de agendar uma consulta'})}).then(r=>r.json()).then(console.log)
   ```
3. Mostrar a conversa aparecer automaticamente em **Conversas → Instagram** no Pazo
4. Clicar na conversa, digitar uma resposta e clicar **Enviar**
5. Mostrar a resposta chegando no Instagram de @palice.z

**Passo 3 — Evento de rastreamento (`instagram_manage_events`)**

1. No Pazo, abrir **Tráfego & Integrações → Testar envio na Meta**
2. Selecionar **Instagram** e a conversa de teste (@palice.z)
3. Clicar em **Enviar teste**
4. Mostrar o resultado no painel do Pazo
5. Abrir o Gerenciador de Eventos da Meta e mostrar o evento registrado

**Descrições para o formulário de review (em inglês):**

- `instagram_basic`: "Pazo connects a business's Instagram professional account via OAuth. After authorization, the app reads the account's basic profile (username and name) to display the connected account in the business dashboard."
- `instagram_manage_messages`: "Pazo receives incoming DMs from customers via webhook, displays them in a unified inbox, and lets the business owner reply directly from the Pazo dashboard. The app reads conversation history and sends messages on behalf of the connected professional account."
- `instagram_manage_events`: "Pazo sends Conversions API events to Meta when a customer interaction occurs (e.g. a conversation is started or a service is booked), enabling the business to measure campaign performance in Events Manager."

**Formato do vídeo:** gravar a janela do navegador em 1080p. Incluir o diálogo de autorização OAuth. Legendas em inglês descrevendo cada passo. Sem áudio. Duração recomendada: 2 a 4 minutos por permissão (a Meta aceita um vídeo por permissão ou um vídeo único cobrindo todas).

[Guia de gravação da Meta](https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings/)

## Organização do código

Consulte também o mapa completo e as regras de evolução em `AGENTS.md`.

- `src/index.ts` delega requisições HTTP a `src/routes/dispatcher.ts` (tabela declarativa com isolamento por portal e proteção CSRF via `src/account/csrf.ts`), processa filas e delega crons (`* * * * *`, `0 * * * *` com checkpoint auto-recuperável em D1 e `0 23 * * *`) a `src/shared/scheduler.ts`. `src/db.ts` consolida a superfície pública de consultas.
- Os módulos de backend ficam organizados por domínio:
  - `src/attendance/`: atendimento por IA (`prompt/` modular, `engine.ts` motor único de atendimento, `tools.ts` ferramentas nativas do Claude, `reply-engine.ts` adaptador de produção, `simulation.ts`, `simulation-ai.ts`, `actions.ts`, `activation.ts`, `text.ts`).
  - `src/rules/`: contrato dos 4 objetivos oficiais (`schedule_service`, `qualify_handoff`, `sell_link`, `support_triage`), validação, impacto de mudanças e repositório D1.
  - `src/catalog/`: catálogo unificado de serviços e produtos, preços e escopo de profissionais.
  - `src/channels/`: `core/` concentra o fluxo de fila (`pipeline.ts` → `inbound.ts` → `attendance/reply-engine.ts` → `delivery.ts`), conversas, transporte e captura de falhas. As integrações específicas ficam em `whatsapp/` (incluindo coexistência) e `instagram/`.
  - `src/agenda/`: repositórios de agendamentos e profissionais, cálculo de disponibilidade, bloqueios e confirmações de véspera.
  - `src/crm/`: pipeline CRM, follow-ups, tracking/CAPI e entregas de webhooks.
  - `src/billing/`: planos, cotas, checkout, sessões e processamento de webhooks Stripe em módulos separados.
  - `src/account/`: autenticação, sessão, permissões, workspaces, onboarding, e-mails e repositórios separados de equipe e convites.
  - `src/support/`: suporte da própria plataforma Pazo.
  - `src/shared/`: utilitários transversais (`types.ts`, `claude.ts`, `http.ts`, `dates.ts`, `media.ts`, `voice.ts`, `slug.ts`, `dashboard-navigation.ts`).
- As rotas HTTP ficam organizadas por domínio em `src/routes/` (`pages.ts`, `account.ts`, `team.ts`, `clinic.ts`, `whatsapp-connect.ts`, `instagram-connect.ts`, `whatsapp-webhook.ts`, `instagram-webhook.ts`, `agenda.ts`, `catalog.ts`, `rules.ts`, `config.ts`, `conversations.ts`, `crm.ts`, `tracking.ts`, `overview.ts`, `media.ts`).
- `src/client/` contém os módulos TypeScript do painel. A base compartilhada fica em `core/`; regras, agenda, conversas, cobrança e treinamento têm subpastas próprias. `npm run build:client` (esbuild) mantém os bundles nas URLs de `public/js/`, fora do Git.
- `tests/` agrupa as suítes por domínio. O teste [webhook → fila → IA → entrega](../tests/channels/webhook-queue-reply-e2e.test.ts) exercita ambos os canais, inclusive captura de falhas e retenção.

## Ajuda de preenchimento

Nos cadastros de produtos e serviços e na criação de regras, use um botão de ajuda
com interrogação ao lado do rótulo. A ajuda deve funcionar com mouse, toque e
teclado. Explique para que o dado serve e quais informações preencher. Dê um
exemplo curto quando ele ajudar a aplicar a orientação. Se o dado for usado como
contexto para a IA, descreva seu uso no atendimento sem prometer uma resposta
literal ao cliente. Adapte a orientação quando outra seleção mudar o que o
campo deve conter.

## Banco de Dados e Migrações

- O arquivo `migrations/0001_schema.sql` contém o schema consolidado do banco organizado por domínio (incluindo o seed inicial de `plan_offers`).
- Durante o pré-lançamento, deploys públicos são testes, sem usuários reais. Alterações estruturais ficam em `migrations/0001_schema.sql`. Quando o titular confirmar o lançamento para usuários, congele a base e passe a usar migrações numeradas.
- Mantenha `FOREIGN KEY`s, `CHECK` constraints e índices coerentes com o domínio; valide `PRAGMA foreign_key_check` na suíte de testes.
- **Ordem obrigatória de rollout** (veja [runbook de migrações D1](runbooks/d1-migration.md)):
  1. Atualizar o schema em `migrations/`.
  2. Validar com `npm run typecheck && npm run build && npm run check:docs && npm test`.
  3. Aplicar localmente (`npm run db:migrate:local`) e testar.
  4. Confirmar que o D1 remoto tem o schema esperado **antes** de publicar o Worker. `npm run deploy` faz essa verificação e para em caso de divergência. Um banco que já aplicou `0001_schema.sql` não recebe novas edições desse arquivo automaticamente.

## Formulários, confirmações e avisos

- Carregue o módulo compartilhado de interface nas páginas com campos editáveis. Use
  `autocomplete="off"` também no HTML de autenticação para indicar a preferência
  desde o carregamento. O módulo aplica o mesmo padrão aos campos dinâmicos e avulsos.
  Preserve os tipos de campo, teclados adequados e sugestões do próprio Pazo.
- Use `pazoUI.confirmAction` para decisões que precedem um fluxo já protegido contra
  reenvio e `pazoUI.runConfirmedAction` para operações que precisam dessa proteção.
  Descreva a consequência no diálogo e dê ao botão o nome da ação. O foco inicial
  é **Cancelar** e o cancelamento devolve o foco ao controle de origem.
- Declare as regras de campo no HTML. O módulo as verifica ao enviar o formulário.
  Em ações por botão ou validações de domínio, use `validateField`, `validateForm`
  ou `showFieldErrors`. Use `data-pazo-field-group` para alinhar o erro abaixo de
  um conjunto de opções. Os erros ficam em português, ligados aos controles e
  visíveis até a correção. Preserve as validações da API.
- Para falhas de envio, use o aviso da seção, `pazoUI.formError` ou o toast do Pazo
  quando a ação não tiver formulário. Inclua os fluxos novos na suíte de frontend.
  Ela verifica o uso dos componentes compartilhados em vez dos pop-ups do navegador.
