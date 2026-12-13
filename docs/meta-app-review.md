# Homologação e App Review da Meta

Configuração, homologação e App Review do WhatsApp e do Instagram na Meta. O checklist funcional de homologação fica em [homologacao.md](homologacao.md).

## WhatsApp: homologação e liberação

- Usar um app Meta e um Worker de homologação com D1, R2 e filas separados de produção.
  Preparar a configuração Facebook Login for Business com WhatsApp Embedded Signup v5,
  o domínio HTTPS permitido e o callback `/webhook`. Assinar os campos `messages`,
  `account_update`, `history`, `smb_app_state_sync` e `smb_message_echoes` no tópico
  `whatsapp_business_account`.
- A configuração do Embedded Signup usa só o produto WhatsApp Cloud API, o ativo
  Contas do WhatsApp, as permissões `whatsapp_business_management` e
  `whatsapp_business_messaging` e token de usuário do sistema que **nunca expira**.
  O Pazo guarda o token e não o renova, então um token de 60 dias derruba o canal
  em silêncio. A expiração não muda depois de criada a configuração; em 11/12/2026
  a de 60 dias (`1724023242390144`) foi trocada pela `1184559413957640`.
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

## Instagram: homologação

- Usar um Worker de homologação com D1, fila e R2 próprios. Aplicar as migrações
  sequenciais de `migrations/` antes de publicar o código. O schema do Instagram
  faz parte de `0001_schema.sql`.
- No App Dashboard da Meta, configurar **Instagram API with Unified Login** com
  `instagram_basic`, `instagram_manage_messages` e `instagram_manage_events` (esta
  última com Advanced Access, exigida pela CAPI de mensagens). Cadastrar os
  endpoints HTTPS `/api/channels/instagram/callback` e `/webhook/instagram`, com o
  campo `messages`.
- Definir `META_APP_ID`, `META_IG_REDIRECT_URI` (com a URL completa cadastrada
  para o callback) e as duas configurações de login: `META_IG_CONFIG_ID`
  (compatível com o Login do Instagram, para contas sem Página) e
  `META_IG_PAGE_CONFIG_ID` (pede a Página vinculada e `pages_show_list`, login pelo
  Facebook). O Pazo mostra só os botões das configurações definidas. Usar os secrets `META_APP_SECRET` ou
  `META_APP_SECRETS`, `IG_VERIFY_TOKEN` e a chave de criptografia já configurada
  para o Worker. O valor de `IG_VERIFY_TOKEN` deve corresponder ao usado pela Meta.
- Conectar um perfil profissional de teste e enviar DMs reais de texto, foto e
  áudio. Confirmar a resposta da IA e os envios manuais nos três formatos.
  Desconectar, testar o bloqueio de envio e reconectar o mesmo perfil. Se o perfil
  tiver Página vinculada, selecionar também a Página no login (ver a seção abaixo).
  Para atender clientes externos, liberar o app na Meta com Advanced Access.

[Guia de configuração da Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)

### DMs reais e Página vinculada

**Sintoma (até 01/12/2026):** DMs reais enviadas para a conta conectada nunca
chegavam a `/webhook/instagram`. Só chegavam as amostras do botão **Test** do
painel, no formato `changes`; DMs reais chegam no formato `messaging`. A inscrição
em `subscribed_apps` respondia com sucesso.

**Causa:** limitação temporária documentada pela Meta no
[guia de webhooks](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup).
Se o cliente compartilha a conta do Instagram mas não a Página do Facebook
vinculada a ela, a Meta pode não entregar `messages`. Nem a inscrição bem-sucedida
nem a amostra do painel confirmam a entrega. A configuração **Pazo Instagram**
(`META_IG_CONFIG_ID` = `4819205925068128`) pedia só a conta do Instagram.

**Correção aplicada em 02/12/2026, sem mudança de código:**

- A configuração **Pazo Instagram**, em Login do Facebook para Empresas, passou a
  pedir também a Página e a permissão `pages_show_list`. O ID não mudou, então o
  secret continuou o mesmo.
- Com isso ela deixou de ser **Compatível com o Login do Instagram** e saiu do
  espaço de configuração do caso de uso de Login Unificado. O Pazo não depende
  desse espaço, porque monta o próprio link `facebook.com/dialog/oauth` com o
  `config_id`. Mas o login passa a ser obrigatoriamente pelo Facebook.
- Enquanto `public_profile` e `pages_show_list` tiverem só acesso padrão, o login
  pelo Facebook só funciona para contas com papel no app. Para as demais, a Meta
  mostra "Recurso indisponível… o Login do Facebook está indisponível para ele no
  momento", e o callback do Pazo nem é chamado. No teste, a conta do Facebook que
  administra o app recebeu acesso de administrador à Página PG HOLD, vinculada à
  @phbgutierres.
- Ao reconectar selecionando @phbgutierres e a PG HOLD, a primeira DM real da
  @palice.z chegou e entrou na fila (`[INSTAGRAM_WEBHOOK_RECEIVED]` com `parsed: 1`
  e `queued: 1`).

**Como o Pazo escolhe o login:** o cliente responde na tela de conexão se a conta
do Instagram tem Página do Facebook vinculada. **Sim** usa `META_IG_PAGE_CONFIG_ID`
(login pelo Facebook, selecionando a conta e a Página); **Não** usa
`META_IG_CONFIG_ID` (login do Instagram). No callback, o Pazo consulta
`/debug_token` para saber se `pages_show_list` foi concedida e, se foi,
`/me/assigned_pages` para saber se alguma Página foi atribuída ao token (tokens de
usuário do sistema não listam as Páginas em `granular_scopes`). O resultado fica
em `metadata_json.linked_page`: `shared`, `not_shared` (login pelo Facebook sem
Página, com aviso na tela para reconectar), `not_requested` (configuração sem
Página) ou `unknown` (a Meta não confirmou).
**Nome de quem manda DM (12/12/2026):** com a conexão pelo Facebook, a Meta recusa
`GET /{IGSID}?fields=name,username` com a chave da conexão (código 36103) e só entrega
o perfil com a **chave da Página**. Para pedir a chave da Página, a conexão precisa de
`pages_read_engagement` (sem ela a Meta responde "This endpoint requires the
'pages_read_engagement' permission"). `pages_manage_metadata`, citada na documentação,
não foi necessária no teste. O Pazo tenta primeiro a chave da conexão e, se a Meta
recusar, acha a Página cujo `instagram_business_account` é o perfil conectado em
`/me/assigned_pages` (ou `/me/accounts`) e busca o perfil com a chave dela
(`src/channels/instagram/instagram-profile.ts`). Sem nome, o contato fica sem nome e a
próxima mensagem tenta de novo.

**Evento do Instagram (12/12/2026):** no `user_data`, a Meta exige `ig_account_id`
com o ID do perfil profissional. O `instagram_business_account_id` do guia da
Conversions API for Business Messaging é recusado com `100/2804079` ("não tem um
parâmetro ig_account_id"). Com `ig_account_id` e `ig_sid` o evento é aceito.

Se a Página já tinha sido compartilhada numa conexão anterior, a tela da Meta a
mostra como "já compartilhada" e não deixa marcá-la de novo; ela continua
atribuída ao app até o cliente remover a integração nas configurações do negócio.

**Pendências antes do lançamento:**

- **Configuração compatível com o Instagram.** Criar no caso de uso de Login
  Unificado uma configuração nova compatível com o Login do Instagram e gravar o ID
  em `META_IG_CONFIG_ID`. O ID `4819205925068128` (com Página) vai para
  `META_IG_PAGE_CONFIG_ID`.
- **App Review.** Para clientes sem papel no app, incluir acesso avançado a
  `public_profile`, `pages_show_list` e `pages_read_engagement` no envio do
  Instagram, junto com `instagram_basic`, `instagram_manage_messages` e
  `instagram_manage_events`. A `pages_read_engagement` também precisa estar na
  configuração com Página (`META_IG_PAGE_CONFIG_ID`).
- **Mensagens perdidas.** DMs que chegaram durante a falha podem ser consultadas
  em `GET /{ig-user-id}/conversations?fields=messages{id,created_time,from,to,message}`
  com o token do usuário do sistema, mas a API pode não devolver as mais antigas.

## Avisos de conversão (CAPI de mensagens)

O Pazo avisa a Meta quando uma conversa que veio de anúncio vira contato, passa
para a equipe, marca horário ou vira venda. O dono não digita nada: com a ferramenta
Tráfego, os avisos já começam ligados nos dois canais.

**Número de teste da Meta (gravação do App Review).** O número de teste da Cloud API não
aparece no cadastro incorporado. Para gravar `whatsapp_business_manage_events` sem chip, ele
é cadastrado direto no negócio de teste, sem chave própria, e o Pazo usa `WA_LAB_TOKEN` (usuário
do sistema com `whatsapp_business_manage_events`) nas mensagens e nos avisos. A conta de teste
precisa ter o app PAZO em `subscribed_apps`. Como a conta de teste não tem Página ligada, os avisos sem
clique levam `page_id` de `WA_LAB_PAGE_ID` (Página PAZO); sem ele, a Meta recusa com 2804069. Tirar o segredo e o número depois da aprovação.

- **Conjunto de dados automático.** Na primeira vez, o Pazo chama
  `POST /{waba_id}/dataset` (WhatsApp) ou `POST /{ig_user_id}/dataset` (Instagram)
  com a chave da própria conexão. A Meta cria o conjunto na primeira chamada e
  devolve o mesmo nas seguintes. O ID fica em `workspace_tracking_configs`
  (`meta_whatsapp_dataset_id`/`meta_instagram_dataset_id`) junto com a conta a que
  pertence; se a conta conectada mudar, o Pazo pede de novo.
- **Pixel próprio (Tráfego → Avançado).** Para quem tem um pixel em outra conta de
  anúncios ou outra BM: número do pixel + chave de acesso própria (de um usuário do
  sistema com acesso ao pixel). Vale para os dois canais. O Pazo confere a chave com
  `GET /{pixel}` antes de guardar.
- **Sem o clique no WhatsApp.** Sem `ctwa_clid` (ou com clique de mais de 7 dias),
  agendamento, passagem para a equipe e venda vão com o telefone em SHA-256 e
  `whatsapp_phone_number_id`; a Meta só liga a um anúncio dos últimos 7 dias.
- **Permissão por canal.** A tela confere com `debug_token` se a chave da conexão tem
  `whatsapp_business_manage_events` ou `instagram_manage_events`; sem ela, mostra
  "Reconecte".

**Pendências na Meta antes do App Review:**

1. Incluir `whatsapp_business_manage_events` na configuração do Embedded Signup
   (`META_EMBEDDED_CONFIG_ID`) e reconectar o WhatsApp de teste.
2. Pedir acesso avançado a `whatsapp_business_manage_events` (no caso de uso do
   WhatsApp). Segundo a Meta, quem já tem acesso avançado a
   `whatsapp_business_messaging` é aprovado automaticamente; o mesmo vale para
   `instagram_manage_events` com `instagram_manage_messages`.
3. Pedir o **Marketing API Access Tier** com **Full Access**, exigido para a CAPI de
   mensagens nos dois canais. Requisito: 500 chamadas com sucesso à Marketing API
   nos últimos 15 dias, com menos de 10% de erro (chamadas feitas por quem tem papel
   no app contam). Acompanhar a contagem no painel do app antes de pedir.

[Guia da Meta: Conversions API for Business Messaging](https://developers.facebook.com/docs/marketing-api/conversions-api/business-messaging)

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
3. No menu lateral, abrir **Instagram** → clicar em **Sim · Conectar pelo Facebook** (conta com Página vinculada) ou **Não · Conectar pelo Instagram**
4. Mostrar o diálogo de autorização da Meta (seleção do perfil @phbgutierres)
5. Concluir a autorização e mostrar o perfil conectado no Pazo com username e status "Conectado"

**Passo 2 — Receber e responder mensagem (`instagram_manage_messages`)**

> **Registro histórico (01/12/2026):** o vídeo do Instagram já foi gravado com este roteiro e aguarda envio, depois da análise das permissões de WhatsApp. A rota `/api/channels/instagram/inject-test` foi usada só num deploy temporário e nunca entrou no Git; ela não existe no código nem em produção. Para regravar, será preciso recriá-la ou usar uma DM real.
>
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

1. No Pazo, abrir **Tráfego → Avançado → Mandar um teste**
2. Selecionar **Instagram**, a conversa de teste (@palice.z) e colar o código de teste do Gerenciador de Eventos
3. Clicar em **Mandar**
4. Mostrar o resultado no painel do Pazo
5. Abrir o Gerenciador de Eventos da Meta e mostrar o evento registrado

**Descrições para o formulário de review (em inglês):**

- `instagram_basic`: "Pazo connects a business's Instagram professional account via OAuth. After authorization, the app reads the account's basic profile (username and name) to display the connected account in the business dashboard."
- `instagram_manage_messages` (guia "Apps For Other Businesses": o Pazo atende contas de outros negócios): "Pazo is a SaaS that lets small businesses connect their own Instagram professional account and get (1) an AI-powered automated experience that answers customer DMs in real time, and (2) a custom inbox where the business owner or team can read and reply to any conversation manually. How to test: log in at https://pazo.dev with the test credentials, open the business, go to Conexões → Instagram and connect the account through the Meta authorization, turn on the AI assistant in Atendimento, then send a DM to the connected account from any other Instagram account. The AI replies within seconds, and the conversation appears in Conversas, where you can type a reply and click Enviar. Messages are used only to answer the customer and to show the history to the business. When the AI cannot handle a request, the conversation is flagged to the owner, who answers from the inbox."
  - **Custom inbox solution:** Yes — "Open Conversas, select the conversation, type a message and click Enviar."
  - **Unsent messages:** "When the customer unsends a message, Pazo receives the message_deleted webhook event, erases the stored text and media, and shows 'Mensagem apagada pelo cliente' in its place in Conversas. To test: send a DM to the connected account, wait for it to appear in Conversas, then unsend it in Instagram; within about a minute it is replaced in Pazo."
  - O vídeo precisa mostrar também a resposta automática (até 30 s) e uma mensagem apagada sumindo do Conversas.
- `instagram_manage_events`: "Pazo sends Conversions API events to Meta when a customer interaction occurs (e.g. a conversation is started or a service is booked), enabling the business to measure campaign performance in Events Manager."

**Formato do vídeo:** gravar a janela do navegador em 1080p. Incluir o diálogo de autorização OAuth. Legendas em inglês descrevendo cada passo. Sem áudio. Duração recomendada: 2 a 4 minutos por permissão (a Meta aceita um vídeo por permissão ou um vídeo único cobrindo todas).

[Guia de gravação da Meta](https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings/)
