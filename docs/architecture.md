# Arquitetura do Pazo

## Estado operacional

O Atendimento suporta WhatsApp e Instagram Direct. O negócio tem pessoas (`business_people`),
contatos (`contacts`), cobranças (`charges`), agenda compartilhada (`agenda_config` e
`agenda_schedules`) quando usa Agenda, e conversas independentes por canal, conta e contato.
Cada negócio nasce com o atendimento principal (`attendance_profiles.id = default`).
Na Agenda e na Loja a seleção de ofertas pertence ao atendimento. O vínculo de uma
conexão fica em `attendance_bindings`, com chaves compostas pelo negócio.
No Consultivo, a escolha da regra e a permissão de agir fora dela pertencem ao perfil.

Os dois canais guardam as conexões em `channel_accounts`, dono `channels`. Um negócio pode
ter várias contas por canal. Cada número ou perfil externo pode estar
conectado a um único negócio (`idx_connected_channel_account`). A conta conectada carrega a
credencial criptografada, a saúde (`health_*`), a ativação da IA (`ai_enabled`, `ai_version`,
gravadas pelo domínio `attendance`) e a versão da conexão (`connection_version`). No WhatsApp,
a vista `whatsapp_accounts` expõe número, WABA, modo de coexistência e PIN por conta.
Envios e trabalhos assíncronos resolvem a conta e a versão exatas. Desconectar marca
a conta anterior como `disconnected` em vez de apagá-la. Reconectar o mesmo número ou perfil
recupera suas conversas. Conversas de uma conta que não está `connected` ficam guardadas, mas
saem do painel: a lista de conversas, abrir uma conversa, os cartões do Funil e a contagem do
Início só mostram conversas da conta conectada agora (`visibleConversationForTenant`,
`conversationOnConnectedAccountSql`). O motor de atendimento segue usando `conversationForTenant`.

## Contratos atuais

- `tenants.business_profile` guarda apenas fatos e políticas do perfil do negócio (dono: `account`).
  Toda leitura passa pelo leitor único validado (`parseTenantConfig` / `tenantConfig` em
  `src/account/tenant-config.ts`, com o esquema Valibot `storedBotConfigSchema` em
  `src/account/business-profile-contract.ts`); JSON quebrado ou campo de tipo errado é registrado
  com `BOT_CONFIG_INVALID` e devolve o padrão seguro `{ business_name: '' }`.
- O catálogo de serviços e produtos vive na tabela `catalog_items` (dono: `catalog`, com
  `price_cents` inteiro e `price_type`), carregado em `Tenant.catalog` junto com o negócio;
  os detalhes específicos de cada tipo de negócio vivem na tabela da vertical dona
  (`agenda_service_details`, `store_product_details`), operados via `VerticalDefinition.catalog`
  no registro único (`src/app/runtime/verticals-registry.ts`). O Consultivo guarda `rule_id` e
  `allow_catalog_actions` por perfil em `consultive_attendance_rules` (dono: `rules`).
  A opção de digitação vive em `channel_settings` por conta (dono: `channels`).
- O portal de equipe revalida o acesso quando a aba volta ao primeiro plano. A consulta
  periódica do painel e a atualização de Conversas também tratam a revogação, descartam
  os dados do negócio na aba e retornam ao login ou à carteira permitida.
- A assinatura, o plano, o ciclo, os bloqueios de cobrança e o estado da Stripe vivem apenas
  em `users` (colunas de dono `billing`, com índice único `idx_stripe_subscription`), sem
  espelho em `tenants`. `tenants.monthly_responses_limit` (dono: `account`) guarda apenas a
  sub-cota opcional de respostas por negócio dentro da cota da conta.
- `GET /api/attendance/settings` lê o atendimento comum aos canais do negócio. O `PUT`
  guarda tom, espera, áudio, instruções, perguntas frequentes, objeções e o critério para chamar
  a equipe em casos de suporte. Ambas as operações exigem permissão de administração no
  negócio. Envie o `updated_at` da leitura ao gravar, ou `null` para criar. Uma versão diferente
  retorna 409. Alterações invalidam a revisão de ativação anterior e a resposta em andamento.
- O estado operacional da ferramenta de Agenda (`schedule_mode`, `agenda_ready_at`,
  `agenda_reviewed_at`, `confirm_eve`) vive em `agenda_config` (dono: `agenda`), separado da
  seleção de ofertas da vertical Agenda (`agenda_attendance`).
- `GET /api/connections` lista os destinos do negócio. Quem administra pode consultar
  `GET /api/attendance/profiles` e criar ou copiar um atendimento com `POST`, `name`,
  `requestId` e `copyFromId` opcional. Pedidos e Orçamentos ficam com o principal.
  O `PATCH /api/attendance/profiles/:id` exige `expectedRevision`. Em `overrides`,
  `null` restaura a herança, enquanto zero e falso são escolhas explícitas.
  O principal e os perfis vinculados ficam protegidos contra arquivamento.
- Em Agenda e Loja, `GET /api/attendance/selection?attendanceId=...` lê a seleção do
  perfil. O `PUT` usa o corpo da vertical com `attendanceId`, `updated_at` e as ofertas.
  A cópia fica no adaptador `VerticalDefinition.attendance.copySelection`.
  O ID sintético `attendance:business` continua identificando a regra gerada.
- `PUT /api/attendance/bindings/:channelAccountId` compara as versões da conexão e do
  vínculo. A primeira revisão do vínculo é nula. A troca pausa só o destino movido.
  A revisão de ativação por `channelAccountId` em `/api/workspace/operational` inclui
  perfil e vínculo. O simulador aceita `attendanceId` com ou sem `channelAccountId`.
  Ao receber os dois, exige que a conta corresponda ao perfil e ao canal.
- O painel pede confirmação quando a gravação das ofertas ou a edição comercial de um
  item do catálogo retorna 409 com `IMPACT_REVIEW_REQUIRED`. Reenvia a proposta com
  o `impactId` recebido só após o gesto do usuário. A asserção `attendance_assert`
  compara o estado e a permissão dentro do lote D1. Divergência cancela a gravação.
- Cada tarefa em `followup_jobs` guarda a conexão da conversa e as versões da conexão e da IA.
  O agendador confere a origem, o consentimento e as versões antes de enviar. Uma pausa
  individual interrompe somente os trabalhos daquele número, inclusive em WABA compartilhada.
  A sequência pós-24h guarda a WABA do modelo aprovado. A tela usa uma conta daquele
  grupo para consultar e validar os modelos, e só alcança conversas originadas nessa WABA.
- A Agenda usa a conversa de origem para confirmações e retornos. Em reserva manual,
  o telefone e a escolha de conta são opcionais. `channelAccountId` seleciona uma
  conta conectada do negócio. Com telefone e sem conta
  escolhida, a Agenda usa o WhatsApp apenas quando há um único número conectado.
  Sem conversa, ela guarda a conta em `manual_channel_account_id` e seu canal em
  `origin_channel`. Uma reserva sem vínculo guarda `origin_channel` nulo.
  No envio, uma reserva com telefone e sem vínculo passa ao único WhatsApp conectado.
  Se o número de origem foi desconectado, o único WhatsApp conectado assume o envio e a
  resposta do cliente, sem mudar a conversa de origem; com dois ou mais, nada sai.
  A conversa usada para enviar a pergunta pós-atendimento fica vinculada ao retorno
  para receber o consentimento e enviar o lembrete. Se o contato recusar novas
  mensagens, a Agenda confere essa escolha na mesma conta antes de enviar e, na troca
  de número, também nas anteriores.
  Antes do envio, a Agenda reserva a tarefa para aquele horário em `confirmation_claim`,
  `checkin_claim` ou `reminder_claim`. Em falha após a reserva, conferir a entrega antes
  de qualquer reenvio. Uma resposta incerta do provedor não dispara nova tentativa automática.
- No WhatsApp em coexistência, `whatsapp_sync`, `whatsapp_import_batches` e
  `whatsapp_history_media` distinguem a conexão e sua geração. Objetos novos incluem a
  conta na chave.
- `operational_alerts` guarda a conta e o canal ao perder a conexão (`channel_health`) e
  também os alertas de falha da IA (`attendance_claude`). O link `/<usuário>/<negócio>/conexoes?canal=<canal>`
  abre a aba do canal no painel.
- Em `messages`, o canal é obrigatório e o identificador externo é único por conta quando informado.
  O eco do celular (`message_origin='business_app'`) cancela a resposta pendente em `channel_reply_runs`
  pelo `reply_to_external_id` ou, na falta dele, pela ordem de envio.
- Em Tráfego, `workspace_tracking_configs` concentra pixel próprio, eventos e regras de texto.
  `connection_tracking_configs` guarda a ativação (ligada por padrão), o conjunto de dados,
  a identidade da WABA ou perfil e a revisão por conexão. Uma entrega Meta em
  `integration_deliveries` usa a conta e a versão da conversa, inclusive nos testes.
  Trocar a credencial, a identidade ou a versão cancela pendências daquela conexão.
  Alterar o pixel próprio ou sua chave cancela os envios Meta pendentes do negócio.
  Webhooks continuam por negócio. O painel oferece o controle de eventos após a conexão.
  O PATCH de ativação exige uma única conexão ativa do canal. Com zero ou várias,
  devolve 409 sem gravar as demais alterações da mesma requisição.
- A vertical **Pedidos** (`src/verticals/orders/`, rotas `/api/orders*`, contrato puro em
  `src/shared/orders-contract.ts`, telas em `src/client/verticals/orders/`) é dona de
  `orders_attendance`, `order_option_groups`, `order_options`, `order_delivery_zones`, `orders`,
  `order_items` e `order_drafts`. Entrega as ferramentas `ver_cardapio`, `montar_pedido`,
  `definir_endereco_pedido` (usando `contact_addresses`), `calcular_total_pedido`, `fechar_pedido`
  e `registrar_comprovante_pagamento` ao motor único (produção e simulador). Atende os
  nichos Restaurante e delivery e Loja de roupas.
- A vertical **Orçamentos** (`src/verticals/quotes/`, rotas `/api/quotes*`, contrato puro em
  `src/shared/quotes-contract.ts`, tela `/orcamentos` em `src/client/verticals/quotes/`) é dona de
  `quotes_attendance`, `quote_service_details`, `quotes`, `quote_options` e `quote_media`. O
  serviço orçado é um item `service` da vertical `quotes` (preço "Sob orçamento" ou "A partir de")
  com até 8 perguntas de coleta; a Agenda ignora esses itens (`isAgendaService`). A IA usa
  `ver_servicos_orcamento`, `registrar_pedido_orcamento` (junta as fotos e áudios dos últimos 2
  dias), `anexar_ao_orcamento`, `responder_orcamento` e `registrar_comprovante_pagamento`
  (sinal, `subject_type='quote'`), nunca fala preço e não grava nada no simulador. O dono
  responde o valor (até 4 opções) em `PATCH /api/quotes/:id` (`price`, `approve`, `done`,
  `decline`, `agreed_date`); o orçamento sai pelo aviso do negócio e, se não sair, a resposta
  traz `delivery` e o texto para o dono copiar. A retomada é uma só, cerca de 20 h depois do
  envio e sempre antes de a janela de 24 h do canal fechar (`quoteFollowUpDueMs`), pela rotina
  de minuto `quote_follow_ups`; é dispensada se o cliente respondeu ou a IA está pausada.
- **Aviso do negócio** (`src/channels/core/business-notice.ts`): `sendBusinessNotice` manda um
  texto do negócio numa conversa (WhatsApp ou Instagram) fora do motor de resposta, só dentro da
  janela de 24 h aberta pela última mensagem do cliente, sem pausar a IA, e grava a mensagem no
  histórico. Devolve `window_closed`, `not_connected` ou `failed` quando não envia.
- **Pagamentos nível 0 (`src/payments/receipt-reader.ts` e `charges-repo.ts`):** a IA confere
  valor, recebedor, data e duplicidade do código de transação (`proof_reference`), grava
  `status='informed'` com `proof_data_json` e nunca informa "confirmado" antes do toque do dono em
  `/api/payments/charges`. Pedidos com pagamento na entrega (`cash` ou `card_on_delivery`) mudam
  atomicamente para `payment_status='paid'` e `charges.status='confirmed'` ao avançar para `done`.
- **Modelo do negócio (`tenants.preset_id`):** cada negócio nasce de um dos modelos de
  `src/shared/business-presets.ts` (`agenda_services`, `agenda_services_products`, `orders_menu`,
  `orders_retail`, `link_sales`, `consultive_leads`, `quotes_services`), escolhido na criação e travado depois.
  O modelo é a fonte única: `tenants.vertical` é uma coluna gerada a partir dele, e o modelo diz
  quais motores entram juntos (Agenda com produtos soma a Loja; o Consultivo soma a Agenda para
  marcar visitas e reuniões), quais páginas de oferta existem (`services`, `products`, `menu`) e
  quais nichos combinam.
- **Páginas de oferta:** `Serviços` (`/servicos`), `Produtos` (`/produtos`) e `Cardápio`
  (`/cardapio`) são páginas independentes; cada negócio só tem as do seu modelo. Não existe
  coluna de página: a página de um item sai da vertical dona (`catalog_items.vertical`) e do
  tipo (`catalogItemPage` em `src/shared/business-presets.ts`), e cada página lista só os itens
  dela. `POST`/`PATCH /api/catalog` exigem `page`; o servidor tira a vertical da página, recusa
  página fora do modelo, item de outra página e campo de outro formulário. Os formulários saem da
  vertical dona da página: serviço (Agenda: duração, modalidade, quem atende, pagamento
  antecipado), produto (Loja: físico ou digital, link de compra ou instruções) e item de pedido
  (Pedidos: seção, preço fixo ou pelas opções e os grupos de opções) e serviço sob orçamento
  (Orçamentos: "Sob orçamento" ou "A partir de" e as perguntas de coleta). Onde a venda fecha pelo
  link (`link_sales`, `requiresCheckoutLink`), todo produto precisa do link. A importação por
  foto também recebe `page` e lê a imagem conforme a página.
  `Tenant.addon_attendance_snapshots` carrega as preferências dos motores secundários para o
  motor (`src/app/attendance/attendance-registration.ts`), e a prontidão deles aparece em
  `WorkspaceAccess.secondary_readiness` sem bloquear o principal. `business_addons` guarda só as
  ferramentas de crescimento (`crm`, `followup`, `tracking`), ligadas em Configurações → Mais
  ferramentas.
- Nicho: `src/shared/niche-packs.ts` e `niche-packs-extended.ts` (tipos e ajudantes em
  `niche-pack-contract.ts`) guardam como dado tudo o que é próprio de cada um dos oito nichos:
  dentista, salão de beleza, estética, restaurante e delivery, loja de roupas, venda por site ou
  link, assistência técnica de celular e imobiliária. O pacote tem perguntas das Configurações
  (com `showIf`), frases que a IA lê (`nicheFacts`), ofertas sugeridas com duração e prazo de
  retorno, instruções da IA, casos graves, gráficos do Início e conversas de teste. O nicho fica
  acima do modelo: `resolveNichePack(preset_id, niche_template)` devolve o pacote quando ele
  combina com o modelo (ou com um modelo de `growsTo`) e, senão, o pacote básico do modelo (sem
  perguntas). As respostas ficam em `business_profile.niche_answers`. Em Configurações, as
  seções do pacote (`settingsSections`) aparecem entre o perfil e "Onde e quando"; o PATCH de
  `/api/business/config` aceita `niche_answers`, limpo pelo pacote em `settleNicheAnswers`
  (`src/account/workspace.ts`). Uma resposta que pede um modelo de `growsTo` (salão que passa a
  vender produtos) faz o negócio crescer; outra troca de modelo é ignorada. A saúde vem do nicho
  (`NichePack.health`), sem pergunta na tela.
- Nicho novo: escolha um modelo que já existe (ou crie um em `business-presets.ts`), inclua o id
  em `READY_NICHE_IDS`, o pacote, o vocabulário em `vertical-definitions.ts` e o id em
  `nicheTemplates` do modelo. Não deixe nicho incompleto no código: um teste exige que a lista do
  modelo e a dos nichos prontos sejam iguais.
- Negócio novo nasce da criação pelo nicho (`src/app/workspace/business-creation.ts`, contrato em
  `src/app/workspace/business-creation-contract.ts`). O dono escolhe o nicho e diz o nome; o
  resto sai do pacote: `POST /api/workspaces` recebe só `{ niche, name, requestId }`. As ofertas
  sugeridas não são gravadas sozinhas.
  `createBusinessForPreset` cria negócios de um modelo sem nicho (usado pelos testes).
  Depois de criado, o dono cai no Início (`/inicio`).
- O Início (`GET /api/workspace/home`, `src/app/workspace/workspace-home.ts`, contrato em
  `src/app/workspace/workspace-home-contract.ts`) tem três momentos (`moment`). Em `setup`, antes de
  a IA atender pela primeira vez, traz os primeiros passos (`setup`): quatro por nicho, declarados em
  `src/shared/setup-steps.ts` e respondidos ali mesmo, sempre começando por conectar WhatsApp,
  Instagram ou os dois. `PUT /api/workspace/setup` grava um passo e `POST /api/workspace/setup/start`
  confere os obrigatórios e liga a IA (`workspace-setup-save.ts`); cada resposta vai para o domínio
  dono do dado, e o passo está feito quando o dado existe, venha de onde vier. O painel guarda só o
  rascunho (`src/client/home/setup-flow.ts` e `setup-draft.ts`). Em `live`, mostra o dia (`day`, o gráfico grande), o que precisa do dono
  (`needs`) e até três gráficos pequenos (`charts`). Em `paused` (a IA já atendeu, mas nenhuma
  conexão está ligada), é a mesma tela com "A IA está pausada" no alto de `needs`. É a entrada padrão
  de quem cuida do negócio; a equipe entra em Conversas.
- O que cada nicho vê no Início é dado: `home` (`HomePieces`) no modelo ou no pacote do nicho diz o
  gráfico do dia (`day`), os gráficos pequenos em ordem (`charts`) e quem vale chamar
  (`opportunity`). Um
  gráfico sem dado não aparece. O último é sempre o que a IA fechou no mês (`ai_results`: horários,
  pedidos, vendas ou orçamentos, conforme `day`); sem nada fechado, "Conversas que a IA atendeu hoje". Para acrescentar um:
  o id em `HOME_CHART_IDS`, a consulta em `home-charts-repo.ts`, a montagem em `home-charts.ts` e a
  frase em `chartCopy` (`src/client/home/home-copy.ts`). O servidor manda dados e as frases ficam no
  painel. Dias e horas são sempre os de Brasília (`homeClock`).
- Crescer é só acréscimo, pelos caminhos da receita (`growsTo`): hoje, `agenda_services` passa a
  `agenda_services_products` (`POST /api/workspace/grow`, só o titular). A página Serviços
  oferece o caminho a qualquer hora; o Início, só quando clientes pediram produto. Para isso, em
  produção e só nos negócios que podem crescer, a IA tem a ferramenta silenciosa
  `anotar_pedido_de_produto`, que grava uma linha por conversa em `attendance_product_requests`
  (dono: `attendance`). Trocar o jeito de fechar continua sendo outro negócio.
- Quando a IA não sabe algo, ela chama `perguntar_ao_dono` e a conversa segue sem pausar: a dúvida
  fica em `attendance_owner_questions` (dono: `attendance`) e o dono responde no Início
  (`POST /api/owner-questions/:id/answer`, em `src/app/workspace/owner-answers.ts`). Com a janela de 24h
  aberta, a resposta vai ao cliente como aviso do negócio e entra no histórico da IA; fechada, a
  pergunta expira e o Início pede para abrir a conversa. Só o pedido de uma pessoa e os casos
  graves do nicho usam `transferir_para_equipe`, que pausa; com `grave=true`, o dono também
  recebe o e-mail "Um cliente precisa de você agora" e o caso fica em `attendance_grave_cases`
  (dono: `attendance`) enquanto a conversa segue pausada.
- "Precisa de você" (`src/app/workspace/home-needs.ts`) vem em ordem de urgência: IA pausada, casos
  graves, dúvidas da IA (com resposta ali mesmo), conversas esperando, Pix para conferir,
  orçamentos esperando preço, canal que caiu e sugestões. Com um caso só,
  o botão abre a conversa ou o orçamento dele. Na Agenda, "Todos" em Horários bloqueados fecha o
  período para a equipe inteira (`POST /api/agenda/blocks` com `everyone: true`).
- Quem vale chamar (`opportunity`, em `src/app/workspace/home-opportunity.ts`) é a oportunidade do
  nicho, escolhida em `home`: prazo de retorno vencido, cliente de sempre que sumiu, quem perguntou
  e não comprou, orçamento sem resposta ou contato esfriando. Fica fora quem pediu para não ser
  chamado, quem já tem horário e quem o Pazo vai chamar sozinho. O botão abre o WhatsApp ou o
  Instagram do dono com a mensagem pronta, porque a janela de 24h já fechou; quem foi chamado sai da
  lista por duas semanas, só naquele aparelho.
- Retorno por serviço (`src/agenda/returns.ts`, tabela `agenda_returns`, dono: `agenda`): o
  serviço guarda `return_after_days` em `agenda_service_details`. No cron de hora em hora, às 10h
  de Brasília, quem teve atendimento concluído vindo do WhatsApp recebe no dia seguinte o modelo
  `pazo_pos_atendimento` ("como foi?"). Se a resposta for boa, a IA pergunta se pode chamar no
  prazo e registra com `registrar_retorno` (só existe quando há um "como foi?" aberto na conversa);
  reclamação vai para a equipe. No prazo, sai o modelo `pazo_retorno`, a menos que o cliente já
  tenha marcado o mesmo serviço; falta cancela o retorno. A confirmação de véspera usa o modelo
  `pazo_confirmacao_vespera` quando ele está aprovado e o texto livre enquanto não está. Os três
  modelos (`src/channels/whatsapp/whatsapp-templates.ts`, categoria UTILITY, pt_BR) são criados no
  WABA do negócio na primeira vez que fazem falta; até a Meta aprovar, o envio espera a próxima
  rodada (o "como foi?" olha até 3 dias para trás); modelo recusado ou pausado pela Meta fica no
  log `PAZO_TEMPLATE_NOT_APPROVED`. Quem pediu para não receber mensagens não ganha o "como foi?".
  O cron percorre tudo em páginas; "como foi?" sem resposta em 3 dias e retorno aceito que não saiu
  em 14 dias do prazo deixam de valer. O gráfico `returns_booked` do Início conta quem marcou até 14 dias
  depois do aviso; "Precisa de você" aparece só para quem cuida do negócio.
- A prontidão (`src/app/workspace/workspace-readiness.ts`) pede ao menos uma oferta da própria vertical em
  Pedidos e Orçamentos (`offer_catalog`); a ação leva à página de oferta do modelo.
- `/api/workspace/webhooks` expõe gestão de webhooks de saída para qualquer gestor do negócio
  (tela Conexões → Avançado), sem exigir o complemento de Tráfego (`tracking`) ligado.
- O motor combina `attendance_settings` (dono: `attendance`) com a vertical principal e os
  motores secundários do modelo do negócio, resolvidos por `src/app/attendance/attendance-registration.ts`
  a partir de `src/app/runtime/verticals-registry.ts`. As regras em `rules` pertencem exclusivamente à
  qualificação do Consultivo (`rules.steps_json` validado pelo D1). Ferramentas extras,
  ferramentas silenciosas, executores e instruções de cada vertical entram pelo registro único,
  sem alterar `src/attendance/`. As permissões para agir fora das ofertas continuam validadas
  em cada ação.
  Sem uma seleção de ofertas do negócio, Agenda e Loja aguardam a revisão em Atendimento.
- `GET`/`PATCH /api/business/config` lê e atualiza dados compartilhados. O `PATCH` também
  aceita `workspace_name` e `health` e grava nome, módulo de saúde e `business_profile` juntos.
  Modos de atendimento e tipos de produto vêm dos itens disponíveis do Catálogo.
  Uma pessoa ativa indica atendimento individual, duas ou mais indicam equipe.
  Esses dados derivados aparecem na leitura e não fazem parte do JSON gravado pelo `PATCH`.
  Endereço, horários e detalhes de atendimento continuam editáveis no perfil.
  `GET`/`PATCH /api/channels/<canal>/config` lê e grava os parâmetros de WhatsApp ou Instagram.
- `/api/channels/<canal>/conversations` lista conversas. A identidade persistida
  combina negócio, canal, conta conectada e contato externo. Mensagens, polling,
  pausa, envio e venda usam o ID da conversa, sempre no escopo do negócio e canal.
  A resposta de envio manual informa a entrega com `channel_sent`.
- A agenda pertence ao negócio. Um agendamento criado a partir de conversa guarda
  o canal e o ID da conversa de origem. A confirmação automática só é enviada pelo
  WhatsApp quando a origem e a conta conectada correspondem.
- A Agenda do painel lê `GET /api/appointments?from=AAAA-MM-DD&to=AAAA-MM-DD` (`to` não
  entra; no máximo 400 dias). O painel pede o mês visível e o mês do dia selecionado e
  busca de novo ao trocar de mês. A resposta traz até 1.000 agendamentos e
  `truncated: true` quando o período tem mais. O modal de novo agendamento confere
  disponibilidade no servidor (`GET /api/appointments/conflict`) ao escolher data, hora,
  serviço e profissional, sem depender dos meses carregados no calendário.
- Um pagamento informado na conversa vive em `charges` (dono: `payments`, rotas em
  `/api/payments/charges`), independente do CRM estar ligado. Só vira venda se a confirmação
  entrar no banco: quem descarta ou confirma um aviso já resolvido por outra pessoa recebe 409,
  e a venda confirmada exige o aviso em `confirmed` (`src/payments/charges-repo.ts`).
- Depois do término, um agendamento aberto aparece em `/api/appointments/attendance`
  para o negócio confirmar o atendimento (`src/agenda/attendance-outcome.ts`). "Pago"
  e "Recebi" registram uma venda por agendamento (chave `appointment:<id>`) com o preço
  do catálogo, o que leva o lead a Fechado e dispara as integrações; "Ainda não pagou"
  guarda `payment_status='pending'`; "Não compareceu" grava `no_show` e move o
  lead aberto para Perdido com esse motivo. Quem confirma primeiro vence: cada gravação
  repete no SQL o status lido, a venda exige o agendamento concluído como pago, e quem
  chega depois (outra pessoa ou a rotina de 14 dias) recebe 409.
- Listas de trabalho e históricos com corte fixo trazem o total junto
  (`count(*) OVER ()`, em `src/shared/list-total.ts`): "Para confirmar" e "A receber"
  (`to_confirm_total`, `to_receive_total`, 100 cada, os mais antigos primeiro), orçamentos
  (`total`, 300),
  pagamentos informados (`total`, 100), auditoria do follow-up (`upcoming_total`,
  `recent_total`, 30) e histórico de disparos (`deliveries_total`, 30). O painel conta o
  total no título e avisa "Mostrando X de Y" quando corta (`PartialListNote`).
- A edição do agendamento (`PATCH /api/appointments`) só grava as situações `scheduled`,
  `confirmed` e `canceled`; a criação (`POST /api/appointments`) exige `contactName` e
  `scheduledAt` e aceita `scheduled` e `confirmed`. "Concluído" (`completed`) e
  "Não compareceu" (`no_show`) entram só pelo "Para confirmar". Depois do resultado
  registrado, a situação não muda mais pela edição (409, repetido no SQL); a observação
  continua editável.
- O Funil move o lead sozinho por gatilhos do D1: a primeira evidência de qualificação
  leva o lead do estágio inicial ao estágio de qualificação (`is_system_qualifying`),
  um agendamento com conversa de origem leva ao estágio de agendamento
  (`is_system_booking`) e uma venda leva ao primeiro estágio ganho.
- O lead tem ciclos (`conversations.crm_cycle_started_at`). Um lead Perdido volta ao estágio
  inicial quando o contato escreve de novo; um lead Fechado abre novo ciclo com um novo
  agendamento, uma resposta de qualificação ou um pagamento informado. O valor do lead e as
  vendas do cartão contam só o ciclo atual; as anteriores aparecem como "Já comprou".
- A manutenção de hora em hora (`src/app/runtime/scheduler.ts`) move para Perdido, com o motivo
  "Sem resposta", o lead aberto fora do estágio de agendamento sem mensagem do contato há 15
  dias, sem agendamento aberto e sem pagamento informado (`src/crm/stale-leads.ts`), e conclui
  sem venda o atendimento não confirmado 14 dias depois do término, com uma nota.
- Quando a IA transfere a conversa para a equipe, grava `conversations.ai_resume_at` (12 h
  depois). A rotina de minuto (`src/channels/core/ai-auto-resume.ts`) reativa a IA se ninguém
  da equipe respondeu desde a transferência (mensagem do painel, do app WhatsApp Business ou do
  app do Instagram) e
  marca `ai_auto_resumed_at`, que a conversa mostra como aviso. Pausa manual e pausa técnica
  (falha de envio) não voltam sozinhas.
- O Instagram avisa (echo, campo `messages`) tudo o que a conta envia. O webhook põe o echo na
  fila com 60 s de atraso e `src/channels/instagram/instagram-echo.ts` grava como mensagem
  "Enviada pelo celular" (`message_origin='business_app'`) só o que não tem o identificador de uma
  mensagem que o Pazo já gravou, e só em conversa que já existe. Foto e áudio desse envio são
  copiados como os do contato, e o áudio é transcrito (conta na cota de áudio do plano).
- A mídia do Instagram (do contato ou da equipe) é baixada com o token da conta enviado só ao
  servidor de mídia da Meta (`lookaside`), como no WhatsApp, e com `User-Agent` (sem ele a Meta
  redireciona para `www.facebook.com/unsupportedbrowser`), seguindo até 3 redirecionamentos,
  todos dentro dos domínios de mídia da Meta. Sem `content-type` útil, o tipo é reconhecido pelos
  primeiros bytes. Se o link do webhook não entregar o arquivo (a Meta pode devolver uma página),
  o Pazo pede o link do anexo à API (`/<message-id>?fields=attachments`) com o token da conta.
  Uma falha fica no log com o evento `INSTAGRAM_MEDIA_UNAVAILABLE` e o motivo em `error`.
- Quando o contato diz que pagou um produto, a ferramenta `registrar_pagamento_informado`
  grava um aviso em `charges` (um aviso por produto e conversa; o simulador não
  grava). A IA nunca confirma o pagamento. O aviso aparece no topo do Funil e no painel da
  conversa; `/api/workspace/crm/payment-claims` confirma (venda com a chave
  `claim:<id>`) ou descarta.
- As rotas de Regras, Catálogo e Agenda procuram recursos no negócio da sessão. Um ID
  ausente nesse negócio recebe `404`, inclusive em exclusões e nos vínculos com outros
  recursos. Dados inválidos e seleções locais sem os requisitos da operação recebem `400`.
- Conversas, mídia privada, estágios do Funil, pagamentos informados, passos de Follow-up
  e destinos do Rastreamento também são consultados no negócio da sessão. A API retorna
  `404` para recursos ausentes nesse negócio. Um pagamento do próprio negócio que já foi
  resolvido recebe `409`. O histórico de envios de Follow-up lista os envios do negócio.

## Caminho de uma mensagem

O webhook da Meta valida a assinatura e envia o trabalho para a fila. O consumidor
identifica negócio e conversa, deduplica a mensagem, grava ou recupera mídia,
consulta pausa e permissão de operação, monta o prompt com negócio, canal e agenda,
chama a IA e verifica a versão da regra antes de gravar ações ou enviar a resposta.
A produção (`src/attendance/reply/reply-engine.ts`) e o simulador
(`src/attendance/simulation/simulation-ai.ts`) usam o mesmo motor
(`src/attendance/engine/engine.ts`). Falhas transitórias retornam à fila. O mesmo
histórico aparece no painel e pode ser pausado para atendimento humano.

A IA não recebe a lista de agendamentos no prompt. Antes de oferecer horário, ela chama
`consultar_horarios`, que calcula no domínio da agenda (`freeServiceSlots`, em
`agenda/availability.ts`) os horários livres do dia pedido: expediente, intervalo,
bloqueios, agendamentos não cancelados e duração do serviço, sem corte fixo. A ferramenta
aceita os mesmos serviços e permissões de `agendar_horario`. O simulador usa a mesma
consulta na agenda real; só a reserva dele é fictícia e não grava nada. O corpo de
`POST /api/attendance/simulation` informa `channel` como `whatsapp` ou `instagram`.

As rotas `/webhook/whatsapp` e `/webhook/instagram` usam a mesma fila. O endereço
`/webhook` continua ativo como alias do WhatsApp. Os jobs carregam o canal explicitamente
e os do Instagram ficam vinculados à versão da conexão. A IA responde
em texto no Instagram. O painel envia texto, foto e áudio dentro da janela de 24 horas.

### A peça de cada canal

A parte comum (`src/channels/core/`) cuida do que é igual para todos: gravar a mensagem uma vez
só, esperar o cliente terminar de escrever, pausar, tentar de novo sem repetir envio e registrar
o histórico. Ela não conhece o WhatsApp nem o Instagram. Cada canal entrega uma peça com o mesmo
contrato, `ChannelAdapter` (`core/channel-adapter.ts`):

| Momento | Operações do canal |
|---|---|
| Chegada | `handleEvent` (mensagem apagada e resposta pelo celular, no Instagram), `inboundConnection`, `openConversation`, `inboundMediaType`, `recordInbound`, `inboundRecorded`, `showTyping`, `prepareMedia` |
| Resposta da IA | `replyJob`, `replyMatches`, `replyWindowOpen`, `replyToken`, `sendReply` |
| Fora da IA | `sendNotice` (aviso do negócio) e `sendFromChat` (envio pelo painel) |

- As peças são `whatsapp/whatsapp-channel.ts` e `instagram/instagram-channel.ts`. Só
  `src/channels/channel-adapters.ts` as liga; as funções de `core/` as recebem por parâmetro.
- A conexão é igual para todos (`ResolvedChannelConnection`); cada canal lê os dados próprios com
  `whatsappAccountFrom` ou `instagramAccountFrom`. Diferenças simples, sem código, são
  capacidades em `core/channel-registry.ts`.
- Falha de envio herda de `ChannelSendError` (`core/send-error.ts`) e diz três coisas: se a
  mensagem com certeza não saiu, se vale tentar de novo e se o problema é a conta.
- O formato dos jobs na fila é do canal (`replyJob`) e não muda sem tratar os que já estão nela.
- `channelCoreReachesChannel = 0` em `tests/operations/architecture.test.ts` impede `core/` de
  chegar a um canal, mesmo passando por outro domínio. A busca para na Agenda, que manda
  confirmações e retornos pelos modelos de mensagem do WhatsApp por decisão de produto.
- `tests/channels/channel-recovery.test.ts` e `channel-outbound.test.ts` rodam o mesmo roteiro
  nos dois canais.
Os anexos ficam no R2 privado. O envio manual de mídia concede à Meta acesso temporário
ao arquivo assinado e o histórico serve mídia com sessão e autorização por workspace.

O Worker consome `pazo-inbox` e `pazo-whatsapp-import`, além das respectivas filas de falhas (DLQs). A captura em `channels/core/dead-letters.ts` grava apenas fila, ID interno para deduplicação, canal, tipo de tarefa e horário da captura. Não guarda o corpo nem reexecuta a tarefa original. O cron horário apaga ocorrências com mais de 30 dias; `/api/admin/overview` expõe contagens e uma lista recente, sem IDs de mensagens, apenas para superadmins. Consulte o [runbook de filas](runbooks/queue-dead-letters.md).

## Vocabulário

Todo identificador de código, coluna do schema, rota e campo de contrato segue um único vocabulário em inglês; os textos exibidos ao usuário ficam em português (PT-BR). Termos proibidos são vigiados pela catraca [`tests/operations/architecture.test.ts`](../tests/operations/architecture.test.ts).

| Conceito | Nome no código / schema | Nome na interface (PT-BR) | Proibidos no código / schema |
|---|---|---|---|
| Contato / cliente | `contact`, `contact_name`, `external_contact_id` (conversas e mensagens), `contact_phone` (agendamentos) | contato, cliente | `patient`, `patient_name`, `patient_phone`, `paciente` (para o contato), `contact_wa_id`, `sender_type` |
| Item do catálogo | `service`, `product`, `catalog_item`, `catalog_items`, `CatalogItem`, `service_name`, `service_id` | serviço, produto, catálogo | `procedure`, `ProcedureItem`, `procedure_items`, `procedure_name` |
| Negócio | `tenant`, `tenant_id`, `tenantId` (chave técnica de isolamento; `workspace_ids` apenas no escopo da Equipe e `metaBusinessId` para o portfólio da Meta) | negócio | `workspaceId`, `businessId` como sinônimos de `tenantId` |
| Situação do agendamento | `scheduled`, `confirmed`, `completed`, `no_show`, `canceled` (padrão `scheduled`; o antigo `pre_agendado` não tinha regra própria e foi unificado em `scheduled`) | Agendado, Confirmado, Concluído, Não compareceu, Cancelado | `pre_agendado`, `agendado`, `confirmado`, `concluido`, `nao_compareceu`, `cancelado` |
| Etapas de sistema do Funil | `new`, `qualifying`, `booked`, `won`, `lost` (`crm_stages.slug`) | Novo, Qualificando, Agendado, Fechado, Perdido | `novo`, `qualificando`, `agendado`, `fechado`, `perdido` |
| Pausa da IA na conversa | `ai_paused` | IA pausada | `is_paused` |
| Última mensagem da conversa | `last_body` (e `last_created_at`) | última mensagem | `last_message`, `last_message_at` |
| Índice de mensagens | nomes em inglês (`idx_messages_*`) | — | `idx_messages_conversa` |

Exceção documentada: termos do módulo opcional de saúde (`health: true`, "fotos clínicas") e menções a "clínica" como um exemplo entre vários segmentos ("salão, clínica, estúdio, aulas") são legítimos do produto; o proibido é tratar todo negócio como clínica (ex.: `clinica-sorriso`, "dados da clínica", "Paciente sem nome").

## Organização do código

O mapa de domínios de `src/` e as regras de evolução ficam no [`AGENTS.md`](../AGENTS.md). Detalhes que não estão lá:

- `src/index.ts` delega requisições HTTP a `src/routes/dispatcher.ts` (tabela declarativa com isolamento por portal e proteção CSRF via `src/routes/csrf.ts`), filas a `src/app/runtime/queue.ts` e crons (`* * * * *`, `0 * * * *` com checkpoint auto-recuperável em D1 e `0 23 * * *`) a `src/app/runtime/scheduler.ts`. Cada domínio expõe sua fronteira pública pelo próprio `index.ts`.
- As rotas HTTP ficam organizadas por domínio em `src/routes/` (`pages-routes.ts`, `account-routes.ts`, `workspace-routes.ts`, `route-auth.ts`, `onboarding-routes.ts`, `team-routes.ts`, `profile-routes.ts`, `whatsapp-connect-routes.ts`, `instagram-connect-routes.ts`, `whatsapp-webhook-routes.ts`, `instagram-webhook-routes.ts`, `stripe-webhook-routes.ts`, `integrations-webhook-routes.ts`, `billing-routes.ts`, `admin-billing-routes.ts`, `agenda-routes.ts`, `catalog-routes.ts`, `rules-routes.ts`, `attendance-selection-routes.ts`, `simulation-routes.ts`, `support-routes.ts`, `config-routes.ts`, `conversations-routes.ts`, `payments-routes.ts`, `crm-routes.ts`, `tracking-routes.ts`, `overview-routes.ts`, `media-routes.ts`, `integrations-routes.ts`), sempre delegando à camada `src/app/` e aos domínios (pirâmide estrita `routes → app → domínios/verticais → shared`, com `domainImportsRoutes = 0`, `domainImportsApp = 0`, `symbolCycles = 0` e `httpResponseInDomains = 0`). `dispatcher.ts`, `csrf.ts` e `workspace-common.ts` são a tabela de rotas, o middleware CSRF e os auxiliares comuns. Só `src/routes/` constrói respostas HTTP; domínios e `src/app/` devolvem dados ou lançam `AppError`.
- Cada grupo da API entra diretamente em `ROUTE_TABLE`. Os handlers usam `route-auth.ts` para exigir acesso à conta, ao negócio, à gestão ou à cobrança conforme a operação. Há dois acessos para outras pessoas (`src/shared/team-roles.ts`). Quem cuida do negócio (`admin`) opera e configura tudo nele. Quem só acompanha (`viewer`) vê o Início só com os gráficos (`requireHomeAccess`) e as mesmas telas do dia a dia, e `requireSession` recusa com `VIEW_ONLY` qualquer método que não seja leitura; no painel, `viewOnly` (`src/client/core/state.ts`) esconde as ações. Criar, ampliar ou reconstruir um negócio e gerenciar o plano exige o titular no portal principal. Em `GET /api/overview`, a sessão da equipe vê apenas negócios administrados pela pessoa. Para o atendente, a lista vem vazia e `pool` vale `null`.
- Os dados que as rotas recebem seguem a convenção de [Dados recebidos pela API](#dados-recebidos-pela-api).
- O painel e as páginas públicas carregam a fonte Onest em WOFF2 de `public/fonts/`, com licença OFL, e usam ícones SVG do Pazo. A CSP limita estilos e fontes à origem do Pazo. `style-src` ainda permite estilos inline para o fallback de erro do Worker e as páginas de acesso restrito.
- Navegação: sem negócio aberto, o painel é a Conta (`body.pz-account-level`), sem menu lateral: Meus negócios é a entrada, e o botão Conta leva a todas as telas dela, de qualquer lugar (Meus negócios, Meus dados, Pessoas e acessos, Plano e cobrança). Quem só atende ou acompanha vê ali a sua tela de trabalho e Meus dados. Essas telas formam `ACCOUNT_PAGES` em `src/shared/dashboard-navigation.ts` e, pedidas de dentro de um negócio, levam à Conta. `/<usuário>/novo-negocio` serve a mesma página e abre as perguntas de criação. No portal principal, login e `/home` levam direto ao negócio quando o titular tem um só (`resolvePortalLandingPath`). `GET /api/overview?period=today` devolve `{ pool, workspaces, archived, other_accounts }` para Meus negócios (os dois últimos só em pazo.dev); o Plano usa como endereço da cobrança qualquer negócio do titular (`billingWorkspaceSlug` em `src/client/core/state.ts`). O menu de cada negócio tem sempre a mesma ordem, e o modelo só diz o que ele tem (`PRESET_OPERATION` em `src/client/core/sidebar-items.ts`). O título das páginas de oferta usa a palavra do nicho (`offerPageVocabulary`).
- Arquivar negócio: `POST /api/overview/workspaces/:slug/archive` e `/restore`, só para quem é dono e fora do endereço da equipe, usam `tenants.active`. Arquivar exige WhatsApp e Instagram desconectados e recusa o último negócio ativo de um plano que ainda renova (a cobrança precisa de um negócio). Trazer de volta confere o limite do plano na própria gravação. Nada é apagado.
- Meus negócios: uma lista com um negócio por linha, que mostra só as iniciais, o nome e o estado numa palavra (Atendendo, Pausado, Em preparação ou Precisa de atenção) e leva para onde o negócio precisa (canal a reconectar, caso urgente, Atendimento ou Início). O menu ⋯, só de quem é dono, tem o limite de respostas e Arquivar. O estado vem de `businessStatus` (`src/app/workspace/overview-contract.ts`), que também põe primeiro quem precisa de atenção. "Novo negócio" é a última linha da lista; a partir de 8 negócios aparece a busca e ele vira a primeira. Arquivados ficam recolhidos no fim. No limite do plano, "Novo negócio" continua lá: abre uma janela que leva ao Plano.
- Plano e cobrança: uma página com o plano e a próxima cobrança, uma barra por cota (com mais de um negócio, tocar mostra quanto cada um gastou, de `usage.businesses`), cartões salvos e as últimas faturas. `GET /api/billing` traz plano e uso; `GET /api/billing/payments` traz cartões e faturas direto da Stripe, à parte, para uma falha dela não derrubar o resto. `POST /api/billing/payment-method/default` e `/remove` (`src/billing/stripe-payments.ts`) só aceitam cartão salvo na própria conta, e o que paga a renovação não pode ser removido enquanto ela estiver ativa. Quem paga muda de plano numa janela; no Free, os planos aparecem na página.
- Excluir de vez: `POST /api/overview/workspaces/:slug/delete` com `{ name }`, só para um negócio arquivado, de quem é dono e fora do endereço da equipe, com o nome digitado para confirmar (sem diferença de maiúsculas e espaços). `src/app/workspace/business-deletion.ts` marca `tenants.deleted_at` (o negócio não volta mais), apaga numa só transação os dados de todos os domínios (`businessErasure` em `business-deletion-repo.ts`, cada domínio com sua peça `erase…Business`) e depois os arquivos em `tenants/<id>/` e `whatsapp-sync/<id>/`. Se a transação falha, a marca é desfeita. A linha do negócio fica, sem os dados de contato, só porque o histórico de cobrança do plano aponta para ela. `tests/app/business-deletion.test.ts` exige que toda tabela nova com dados do negócio entre na exclusão, na ordem que as chaves estrangeiras pedem.
- Equipe da conta: o primeiro convite cria a equipe e o endereço dela (`ensureAccountTeam`), que a pessoa pode trocar depois. Quem só trabalha em equipes e tenta entrar em pazo.dev recebe, depois da senha certa, o erro `TEAM_ONLY_ACCOUNT` com `teams: [{ name, url }]`.
- Configurações guarda o que é fato do negócio e Atendimento, como a IA se comporta. Em Configurações ficam o horário (nos modelos com Agenda, o de cada pessoa da equipe fica em Equipe), a Entrega dos negócios que recebem pedidos (entrega ou retirada, bairros e taxas, pedido mínimo, pagar na entrega) e Recebimentos (Pix, sinal dos orçamentos e Mercado Pago). Em Atendimento ficam preparo, limite de pedidos, sugestões e encomendas, e a validade, as condições e o lembrete dos orçamentos. `PUT /api/orders/attendance` aceita só os campos enviados, então uma tela não apaga a outra; o horário de pedidos (`orders_attendance.order_hours`) acompanha o do negócio (`src/app/workspace/business-settings.ts`). O Pix tem rota própria (`PATCH /api/orders/attendance/pix`, `src/shared/pix-contract.ts`; em `PATCH /api/quotes/attendance/pix` vai junto o sinal, que exige a chave).
- Endereços: `src/shared/dashboard-navigation.ts` é a fonte única, usada pelo Worker e pelo painel.
  - **Conta:** `/<usuário>/negocios`, `/acessos` (`?negocio=`), `/plano`, `/conta` e `/novo-negocio`. `/<usuário>/dashboard` redireciona para `/negocios`. Esses nomes não podem ser slug de negócio (`isReservedWorkspaceSlug`, em `src/shared/slug.ts`).
  - **Negócio:** `/<usuário>/<negócio>/<página>`, com `inicio`, `conversas`, `atendimento`, `conexoes`, `agenda`, `pedidos`, `orcamentos`, `servicos`, `produtos`, `cardapio`, `funil`, `followup`, `trafego`, `equipe` e `configuracoes`. Sem a página, o painel completa com a entrada de quem chega; página desconhecida responde 404.
  - **O que está aberto vai em parâmetros** (`DASHBOARD_QUERY_KEYS`): `canal`, `conversa`, `item`, `regra`, `foco`, `secao`, `voltar` e `negocio`. Sem `canal`, Conversas e Atendimento abrem o canal conectado e completam o endereço. Gestos de momento (criar, duplicar, sugestão de oferta) ficam só na memória.
  - **No painel:** `src/client/core/dashboard-location.ts` lê e escreve a barra. `selectNavigationTab` cria um passo no Voltar do navegador (`pushState`), a entrada e o próprio Voltar só corrigem o endereço, e `updateAddress` acompanha a conversa, o item ou a regra aberta. Um `<a>` para outra tela do mesmo negócio é assumido pelo roteador, sem recarregar a página.
  - **Links antigos com `#`** (`#conversas/instagram`, `#plan`, `#regras`…) são convertidos na entrada por `readDashboardAddress`.
- O dashboard usa Preact com JSX automático. O Worker entrega `#dashboardRoot` e o contexto de conta e negócio em `#pazo-context`. A entrada `src/client/dashboard/dashboard-entry.ts` monta a moldura e carrega os controladores do painel. `src/client/dashboard/shell.tsx` declara os pontos de montagem (expostos por referências em `src/client/dashboard/mounts.ts`, sem buscas por ID) e renderiza a seção ativa, avisos (`core/feedback.ts`) e a janela de foto a partir dos sinais do painel. Os testes de componentes usam `tests/helpers/preact-dom.ts`.
- `scripts/client-entries.mjs` lista as entradas e as opções de build. `scripts/build-client.mjs` gera JS e CSS com hash de conteúdo no nome e mapeia os nomes lógicos em `public/asset-manifest.json`, incorporado ao Worker durante o empacotamento. Os templates usam esse manifesto para localizar os arquivos. A Cloudflare pode guardar JS e CSS por um ano (`immutable`), e o HTML é servido com `no-store` para buscar os endereços atuais. Os módulos ES compartilham Preact, estado e componentes; a tabela `dashboardScreens` em `src/client/core/router.ts` declara os módulos baixados pelo `import()` ao abrir a aba. `tests/frontend/panel-bundles.test.ts` confere as referências do HTML, a ordem de carregamento e os imports entre arquivos.
- Estilos: um só conjunto de tokens (`--pz-*`, claro e escuro) em `src/styles/tailwind.css`, que vira as classes `pz-*` do Tailwind. O mesmo arquivo importa `src/styles/panel.css`, com a moldura do painel e as peças de `ui.ts`, `form-ui.ts`, `confirmation-ui.ts` e `core/feedback.ts`. Ele entra depois das utilidades, para vencê-las em empate de especificidade. Nele, utilidades do Tailwind aparecem como atributo (`[class~="uppercase"]`), para o `@apply` dos componentes não copiar essas regras. As páginas públicas montam o HTML com `src/views/public-page.ts`. Login, recuperação de senha, cadastro e aceite de convite são componentes em `src/client/auth/`, montados em `#authRoot`.
- O painel não publica nada em `window`: cada módulo importa o que usa, e a catraca `tests/operations/frontend-ratchet.test.ts` mantém em zero as atribuições em `window`, o `dashboardState`, as classes antigas `pazo-*` e as palavras técnicas proibidas na tela (`forbiddenUiWords = 0`), além de limitar as buscas no DOM ao mínimo (pontos de montagem, `#pazo-context`, foco de acessibilidade, utilitários de controle e scripts clássicos públicos). O estado compartilhado entre telas vive em sinais (`@preact/signals`) em `src/client/core/state.ts`: o canal aberto em Conversas (`activeChannel`, trocado só por `setActiveChannel`) e a revisão de canal (`channelRevision`), o canal de Atendimento (`attendanceChannel`), a conversa aberta (`conversations`, `activeConversationId`, `activePhone`, `activeAiPaused`, `highestKnownMsgId` e `highestActiveMsgId`), a configuração do negócio (`currentConfig`), os agendamentos (`appointments`), os profissionais (`professionals`), a conta (`currentUser`), o acesso do negócio (`currentAccess`) e o modo da equipe (`teamStructure`). O menu lateral é montado em 4 zonas (`src/client/core/sidebar-items.ts`, teto de 8 itens por negócio) com o vocabulário do tipo de negócio. O contexto da página (negócio, conta e portal) vem do JSON `#pazo-context` do servidor, lido uma vez por `src/client/core/context.ts`. Cada tela registra o carregamento da aba em `src/client/core/screens.ts` (`registerScreen`), os ganchos cruzados ficam em `src/client/core/chat-hooks.ts`, `src/client/core/agenda-hooks.ts` e `src/client/simulation/simulation-hooks.ts`, e o roteador associa cada rota ao título, à permissão, ao módulo do negócio e à abertura da tela. Para incluir uma tela, acrescente o registro em `dashboardScreens` e registre o carregador no componente da tela. A Visão geral é o molde (ver `AGENTS.md`). O `ui.js` (dividido com `ui-pickers.ts` e `ui-elements.ts`) e as páginas de login, cadastro e convite (`auth-pages.js`) são módulos ES do mesmo grafo do painel, para os módulos com estado (como os avisos de campo de `form-ui.ts` e o diálogo Preact de `confirmation-ui.ts`) existirem uma vez só; `theme-init` roda antes da primeira pintura. `admin` e `landing` também usam scripts clássicos próprios. A preparação do menu, cabeçalho, janelas e suporte ocorre na entrada do dashboard. As conexões de WhatsApp, Instagram e webhooks (em Avançado) vivem em `src/client/channels/connections-screen.tsx` (reaproveitando `whatsapp-settings.tsx`, `instagram-settings.tsx` e `connections-webhooks.ts`). O build substitui o conteúdo de `public/js/` e `public/css/` assim que a compilação fecha com sucesso. Nos testes, `tests/helpers/panel-scripts.ts` carrega os módulos como um único grafo, em modo estrito: cada módulo compartilhado roda uma vez por janela, cada tela roda na ordem pedida pelo teste, e `panelModule(window, 'core/state')` devolve as exportações de um módulo, no lugar das antigas globais. Os scripts clássicos são lidos do caminho presente no manifesto.
- O teste [webhook → fila → IA → entrega](../tests/channels/webhook-queue-reply-e2e.test.ts) exercita ambos os canais, inclusive captura de falhas e retenção.

## Integrações

Serviços de fora (Mercado Pago, Google Agenda, Shopify) entram pela base `src/integrations/`
([ADR 0004](adr/0004-base-de-integracoes.md)):

- **Tabelas (dono `integrations`):** `integration_connections` (uma ligação por serviço e dono:
  o negócio, com `person_id` nulo, ou uma pessoa da equipe), `oauth_states` (state de uso único
  de todo login OAuth, inclusive o do Instagram), `integration_events` (avisos recebidos, sem o
  corpo) e `integration_jobs` (chamadas de saída com nova tentativa). `integration_deliveries`
  é outra coisa: webhooks de saída e CAPI do `crm`.
- **Adaptadores:** cada serviço cumpre `OAuthProviderAdapter` (`src/integrations/integration-provider.ts`)
  e entra em `src/integrations/integration-providers.ts`. O adaptador só chama o serviço por
  `integrationFetch` (tempo-limite, novas tentativas só quando repetir é seguro, chave de
  idempotência e log sem URL, corpo ou token).
- **Login:** `POST /api/integrations/<serviço>/connect` (corpo `{ person_id?, return_to? }`)
  devolve o endereço de login; o serviço volta em `GET /integrations/<serviço>/callback` no
  domínio principal, que segue para `GET /integrations/<serviço>/finish` no portal de quem começou;
  o painel recebe `?integration=<serviço>&integration_result=connected|canceled|failed|missing_permission`.
  `POST /api/integrations/<serviço>/disconnect` revoga quando o serviço oferece e apaga os tokens.
  A ligação do negócio exige quem cuida dele; a de uma pessoa aceita também a própria pessoa.
- **Orquestração:** `src/app/integrations/integrations-connect.ts` (quem pode ligar) e
  `src/app/integrations/integrations-processing.ts` (quem trata cada tipo de aviso e de chamada; tipo
  desconhecido encerra como `ignored`). O cron de minuto roda `process_integration_work` e o de
  hora, `purge_integration_work`. Avisos e chamadas que esgotam as tentativas aparecem no
  [runbook de integrações](runbooks/integrations.md).

### Google Agenda

- **Ligação por pessoa** (`person_id` da pessoa da equipe) ou do negócio (agenda geral, vale para
  todos). Escopo único `calendar.events.owned` + `openid email`; sem ele, o login volta com
  `missing_permission`. Adaptador em `src/integrations/google-calendar-oauth.ts` e
  `google-calendar-api.ts`.
- **Ocupado do Google:** `CalendarBusyPort` (`src/shared/calendar-busy-contract.ts`) chega ao
  motor pelo `resolveCalendarBusy` do `reply-engine`; `consultar_horarios` e
  `oferecer_horario_reuniao` releem quando o guardado passa de 5 minutos e `agendar_horario`
  relê sempre. As rotas de horário do painel fazem o mesmo. O Pazo lê `events.list` com máscara
  de campos (início, fim, `status`, `transparency` e a marca `pazo_appointment`), nunca título
  ou detalhes, e guarda os intervalos por dia em `agenda_external_busy` (dono `agenda`), que
  `busyIntervals` e `checkAppointmentConflict` somam aos horários do Pazo.
- **Horários para o Google:** três gatilhos em `appointments` anotam a mudança em
  `agenda_calendar_changes` (dono `agenda`) quando o negócio tem Google ligado. O cron de minuto
  (`drainCalendarChanges`, em `src/app/integrations/integrations-calendar.ts`) vira cada anotação em chamada
  `google_calendar.sync_appointment` por ligação; o evento tem id fixo
  `pa<ligação>a<horário>` e o par fica em `integration_calendar_events` (dono `integrations`).
  Ao conectar, os próximos 60 dias entram na fila. Detalhes no
  [runbook do Google Agenda](runbooks/google-agenda.md).

### Pagamento online (Mercado Pago)

- **Porta da IA:** `OnlinePaymentPort` (`src/shared/online-payment-contract.ts`) chega às
  ferramentas pelo motor. Com o Mercado Pago ligado, o sinal do orçamento e o agendamento com
  sinal (`deposit_percent` do serviço) deixam o assunto em `awaiting_payment` e mandam um link do
  Checkout Pro pela API de Orders (Pix e cartão, sem boleto). Em Pedidos, o Pix vira **Pix
  direto** (`requestPix`): o Mercado Pago exige o e-mail do cliente, então `fechar_pedido` pede o
  e-mail (`customer_email`, conferido por `normalizeContactEmail` e guardado em
  `contacts.email`) antes de registrar, e o copia e cola sai sozinho numa mensagem depois da
  resposta (`VerticalToolOutcome.separateMessage` → `replyGroups` em
  `src/attendance/reply/reply-parts.ts`), sem passar pela IA. Sem Pix (falha ou `email_declined`) ou
  sem serviço, o pedido volta à chave Pix conferida à mão. No simulador o link e o Pix são de
  mentira e nada é gravado.
- **Validade:** Pix do pedido 30 minutos fixos (o mínimo do Mercado Pago); sinal de orçamento e de
  horário, 24 horas. O cron de minuto (`expire_online_payments`) vence a cobrança
  com 2 minutos de folga, cancela o pedido (`cancel_reason = payment_expired`), libera o horário
  e avisa o cliente na conversa.
- **Cobrança:** `src/app/integrations/online-payments.ts` cria ou reaproveita a cobrança pendente
  (`charges.provider = 'mercadopago'`, `provider_url`, `provider_ref` = id da order, `expires_at`)
  e cria a order. Link: `POST /v1/orders`, `type: online`, `processing_mode: manual`, com
  `external_reference` = id da cobrança, `expiration_time` igual à validade e `X-Idempotency-Key`
  por cobrança e validade. O link é o `checkout_url` da order. O endereço dos avisos não vai na
  order: fica cadastrado na aplicação do Mercado Pago (evento "Order (Mercado Pago)"). Pix:
  `processing_mode: automatic`, `payer.email` e um pagamento `pix`/`bank_transfer` com
  `expiration_time: PT30M`; a cobrança guarda `provider_kind = 'pix'` e o copia e cola em
  `provider_code` para reaproveitar enquanto vale. As duas levam os itens (`orderPaymentItems`
  da vertical de pedidos; um item só quando não somam o valor), `category_id`, sobrenome do
  comprador, `additional_info["payer.registration_date"]` e `X-Platform-Id` (`MP_PLATFORM_ID`);
  o link leva ainda `statement_descriptor` e as páginas de volta `/pagamento/<resultado>`
  ([runbook](runbooks/mercado-pago.md#qualidade-da-integração-o-que-vai-em-cada-order)).
- **Aviso:** `POST /integrations/mercadopago/webhook` confere `x-signature` (HMAC-SHA256 de
  `id:<data.id>;request-id:<x-request-id>;ts:<ts>;` com `MP_WEBHOOK_SECRET`, até 30 minutos)
  antes de gravar (o `data.id` da order entra em minúsculas no manifesto); interessam avisos
  `type = order` e a desvinculação `mp-connect` (ligações da conta vão para `needs_reconnect`,
  sem passar por `integration_events`), e o repetido é descartado por `integration_events`. O tratamento relê a order
  (`GET /v1/orders/<id>`) com o token do vendedor e só confirma com a order `processed`
  (`accredited`) e conta, valor pago (`total_paid_amount`) e moeda (`BRL`) iguais.
  Confirmado, `settleChargeSubject` (`src/app/integrations/payments-settlement.ts`) passa o assunto adiante e
  o cliente recebe o aviso na conversa.
- **Painel:** cartão em Configurações → Recebimentos (`GET /api/integrations`, `POST /api/integrations/mercadopago/settings`
  com `{ max_installments }`), botão "Mandar link" em Pedidos e Orçamentos
  (`POST /api/payments/link` com `{ subject_type, subject_id }`) e sugestão no Início depois do
  3º Pix conferido à mão. Para testar, conecte um vendedor de teste do Mercado Pago (o login é o normal, sem token de teste) e pague logado com um comprador de teste.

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
  2. Rodar a validação completa do [`AGENTS.md`](../AGENTS.md).
  3. Aplicar localmente (`npm run db:migrate:local`) e testar.
  4. Confirmar que o D1 remoto tem o schema esperado **antes** de publicar o Worker. `npm run deploy` faz essa verificação e para em caso de divergência. Um banco que já aplicou `0001_schema.sql` não recebe novas edições desse arquivo automaticamente.

## Dados recebidos pela API

Cada rota da API é declarada uma vez, no `*-contract.ts` do domínio dono, e usada dos dois lados:
o Worker confere por ela o que chega e o painel chama por ela. O molde é a Equipe:
[`src/account/team-contract.ts`](../src/account/team-contract.ts) (rotas),
[`src/routes/team-routes.ts`](../src/routes/team-routes.ts) (Worker),
`src/client/team/` (painel) e o teste
[`tests/account/team-input.test.ts`](../tests/account/team-input.test.ts).

1. **Rota no contrato.** Declare com `defineRoute` (`src/shared/api-contract.ts`): método, caminho
   com parâmetros (`/api/team/members/:memberId`), esquema da consulta (`query`), esquema do corpo
   (`body`), limite em bytes (`bodyLimit`, 32 KiB quando não dito), `multipart` quando aceita
   arquivo e o tipo da resposta (`responseOf<…>()`). Junte as rotas do assunto num objeto
   (`teamRoutes`) e exporte no `index.ts` do domínio. O contrato roda no painel e no Worker, então
   não importa nada que dependa do Worker. O esquema confere só o formato: tipos, campos
   obrigatórios e campos aceitos. Use `v.strictObject` quando a rota recusa campos desconhecidos
   e `v.object` nos demais casos.
2. **No Worker.** O handler usa `src/routes/route-io.ts`: `unmatchedRoute` responde 404 ou 405 fora
   das rotas do grupo (vários grupos vão numa lista, porque juntá-los num objeto esconderia rotas
   com o mesmo nome), `matchRoute` devolve os parâmetros do caminho, `readRouteQuery` e
   `readRouteBody` (ou `readOptionalRouteBody`) leem a entrada e `routeResponse` responde com o
   tipo prometido. O corpo é lido uma vez e recusado com:
   - 413 `BODY_TOO_LARGE` acima do limite, contado em bytes;
   - 400 `INVALID_JSON` para JSON malformado ou UTF-8 inválido;
   - 400 `INVALID_BODY` para formato errado, com o nome do campo na mensagem ("Confira o
     campo “workspace_ids.0”."), sem repetir o valor enviado. Na consulta, o código é
     `INVALID_QUERY`.

   A leitura também recusa uma lista onde o esquema espera um objeto ou um dicionário
   (`v.record`), em qualquer nível do corpo, porque esses esquemas do Valibot aceitam listas.
3. **No painel.** Chame com `callApi(rota, { params, query, body, fallbackError })`
   (`src/client/core/api-client.ts`). Endereço, corpo e resposta já vêm tipados, e os cabeçalhos de
   proteção e do negócio vão junto. Recusa do servidor vira `ApiError` (`status`, `code` e
   `payload`); falha de rede continua sendo o erro do navegador. Para montar só o endereço, como
   no `src` de uma mídia, use `routeUrl`. A catraca
   `tests/operations/frontend-ratchet.test.ts` recusa `/api/…` escrito à mão, `fetch` e `apiFetch`
   nas telas; só as páginas públicas `admin` e `landing`, compiladas à parte, ficam de fora.
4. **Regras no domínio.** Regras de negócio, como tamanhos, opções válidas, horários e
   permissões, ficam no domínio, com mensagens em português. Os erros voltados ao usuário
   herdam de `AppError` (`src/shared/errors.ts`). O dispatcher converte esses erros em
   `{ error, code?, ...extra }` com o status e cabeçalhos do erro. Um `catch` de rota que trata erros desconhecidos
   deve repassar o `AppError` (`if (error instanceof AppError) throw error;`), para não
   transformá-lo em 400, 409 ou 500.
5. **Testes.** Cada rota nova ou migrada ganha testes de: tipo errado (400 com o campo e
   sem escrita no banco), JSON malformado, lista no lugar de objeto, corpo acima do limite
   (413) e corpo válido com as regras de negócio preservadas.

Contratos existentes:

| Contrato | Rotas |
|---|---|
| `src/account/auth-contract.ts` | Login, cadastro, verificação de e-mail, recuperação e redefinição de senha. Login, recuperação e redefinição verificam as tentativas por IP antes da leitura. Toda senha ou código só é conferido depois de reservar a tentativa (`consumeRateLimit` ou o contador do próprio código), para pedidos simultâneos não furarem o limite; quem acerta devolve a reserva (`releaseRateLimit`). |
| `src/account/profile-contract.ts` | Dados cadastrais do negócio, nome, e-mail e senha da conta. Trocar o e-mail pede a senha atual e um código enviado ao endereço novo (`src/account/account-credentials.ts`); o código fica em `registration_verifications`, amarrado à conta que o pediu, e não serve ao cadastro. |
| `src/account/business-profile-contract.ts` (`businessConfigPatchBody`) | Configurações do negócio, com `v.strictObject`. Limites de texto, opções e horários ficam em `validateBusinessPatch`. |
| `src/channels/core/channel-config-contract.ts` | Vínculo de regra e opções do canal em Atendimento, com `v.strictObject`. |
| `src/channels/core/conversation-contract.ts` | Abertura de contato no WhatsApp, situação do cliente, pausa da IA e envio de texto (64 KiB). A mídia do Instagram segue por `multipart/form-data`. |
| `src/agenda/agenda-contract.ts` | Profissionais, agendamentos, confirmação de atendimento, bloqueios e modo da agenda no cadastro inicial. Na exclusão, o ID vem no JSON. |
| `src/account/team-contract.ts` | Endereço da equipe, convites, pessoas e aceite de convite. O aceite só grava se o convite ainda existir no momento da gravação: um convite revogado durante o aceite, ou aceito em outra aba, responde 404. |
| `src/account/workspace-contract.ts` | Criação e edição de negócio (nome e módulos) e teto mensal de respostas em Meus negócios. |
| `src/attendance/profiles/activation-contract.ts` | Ativação da IA por canal. |
| `src/attendance/profiles/attendance-settings-contract.ts` | Configuração comum de atendimento (`/api/attendance/settings`). |
| `src/attendance/profiles/attendance-selection-contract.ts` | Seleção compartilhada de ofertas de Agenda e Loja (`/api/attendance/selection`). |
| `src/payments/charges-contract.ts` | Pagamentos informados (lista, confirmação e descarte) e link de pagamento. |
| `src/shared/orders-contract.ts` | Pedidos, ajustes de pedidos, regiões de entrega e opções do cardápio (64 KiB). |
| `src/shared/quotes-contract.ts` | Orçamentos e ajustes de orçamento. |
| `src/integrations/integrations-contract.ts` | Ligações com serviços de fora (4 KiB). O aviso do Mercado Pago usa o esquema `mercadoPagoNoticeBody`, fora das rotas do painel. |
| `src/crm/tracking-contract.ts` | Configuração da CAPI e regras de texto, destinos de webhook e teste da CAPI (64 KiB) e registro de venda numa conversa. |
| `src/rules/rule-input-contract.ts` | Casca do corpo de `/api/rules` (até 600 KB); `steps` e `behavior` seguem para `src/rules/rule-validation-contract.ts`, que o painel também usa. |
| `src/crm/crm-contract.ts` | Estágios e motivos de perda do Funil, edição do cartão de uma conversa e sequência do Follow-up (64 KiB). |
| `src/billing/billing-contract.ts` | Operações do Plano e administração de ofertas, cada uma com o próprio corpo. Planos, ciclos e IDs da Stripe são conferidos nos fluxos de `src/billing/`. |
| `src/catalog/catalog-contract.ts` | Cadastro e exclusão de serviços e produtos. Quais campos valem para cada tipo, os limites e as opções ficam em `src/catalog/catalog-service.ts`. |
| `src/channels/whatsapp/whatsapp-signup-contract.ts` | Conclusão da conexão com a Meta e consulta do PIN (16 KiB). Os identificadores da Meta e a tentativa em andamento mantêm os códigos de erro do fluxo, como `SIGNUP_EXPIRED`. |
| `src/channels/instagram/instagram-connect-contract.ts` | Estado, início e fim da conexão do Instagram. A volta do login da Meta (`/api/channels/instagram/callback`) é uma página e fica na rota. |
| `src/attendance/simulation/simulation-contract.ts` | Envio do simulador, em JSON (96 KiB) ou formulário com anexo. |
| `src/support/support-contract.ts` | Conversas com o suporte da plataforma. |

Ficam fora desse caminho, de propósito, as leituras que precisam dos bytes originais ou de
outro formato: os webhooks da Stripe, do WhatsApp e do Instagram, que conferem a assinatura
sobre o corpo cru. O simulador e o suporte seguem o contrato, mas leem o corpo com
`readAssistantBody` (`src/shared/assistant-http.ts`), que também recusa envio de outra origem.


## Formulários, confirmações e avisos

- Carregue o módulo compartilhado de interface nas páginas com campos editáveis. Use
  `autocomplete="off"` também no HTML de autenticação para indicar a preferência
  desde o carregamento. O módulo aplica o mesmo padrão aos campos dinâmicos e avulsos.
  Preserve os tipos de campo, teclados adequados e sugestões do próprio Pazo.
- Use `confirmAction` para decisões que precedem um fluxo já protegido contra reenvio e
  `runConfirmedAction` para operações que precisam dessa proteção, importados de
  `src/client/ui/confirmation-ui.ts`.
  Descreva a consequência no diálogo e dê ao botão o nome da ação. O foco inicial
  é **Cancelar** e o cancelamento devolve o foco ao controle de origem.
- Declare as regras de campo no HTML. O módulo as verifica ao enviar o formulário.
  Em ações por botão ou validações de domínio, use `validateField`, `validateForm`
  ou `showFieldErrors`, de `src/client/ui/form-ui.ts`. Use `data-pazo-field-group` para alinhar o erro abaixo de
  um conjunto de opções. Os erros ficam em português, ligados aos controles e
  visíveis até a correção. Preserve as validações da API.
- Para falhas de envio, use o aviso da seção, `formError` (`src/client/ui/form-ui.ts`) ou o
  toast do Pazo (`showToast`, de `src/client/core/feedback.ts`)
  quando a ação não tiver formulário. Inclua os fluxos novos na suíte de frontend.
  Ela verifica o uso dos componentes compartilhados em vez dos pop-ups do navegador.
