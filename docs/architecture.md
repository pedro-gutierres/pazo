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
- `GET`/`PATCH /api/business/config` lê e atualiza dados compartilhados. O `PATCH` também
  aceita `workspace_name` e `health` e grava nome, módulo de saúde e `bot_config` juntos.
  O perfil (`offerings`, `business_description`, `in_person_location`, `product_delivery`
  e `delivery_details`) e seus limites ficam em `src/account/business-profile-contract.ts`,
  que também decide o que cada tipo de oferta exige (endereço, entrega, saúde).
  `GET`/`PATCH /api/channels/<canal>/config` lê e grava os parâmetros de WhatsApp ou Instagram.
- `/api/channels/<canal>/conversations` lista conversas. A identidade persistida
  combina negócio, canal, conta conectada e contato externo. Mensagens, polling,
  pausa, envio e venda usam o ID da conversa, sempre no escopo do negócio e canal.
- A agenda pertence ao negócio. Um agendamento criado a partir de conversa guarda
  o canal e o ID da conversa de origem. A confirmação automática só é enviada pelo
  WhatsApp quando a origem e a conta conectada correspondem.
- Depois do término, um agendamento aberto aparece em `/api/appointments/attendance`
  para o negócio confirmar o atendimento (`src/agenda/attendance-outcome.ts`). "Pago"
  e "Recebi" registram uma venda por agendamento (chave `appointment:<id>`) com o preço
  do catálogo, o que leva o lead a Fechado e dispara as integrações; "Ainda não pagou"
  guarda `payment_status='pending'`; "Não compareceu" grava `nao_compareceu` e move o
  lead aberto para Perdido com esse motivo.
- O Funil move o lead sozinho por gatilhos do D1: a primeira evidência de qualificação
  leva o lead do estágio inicial ao estágio de qualificação (`is_system_qualifying`),
  um agendamento com conversa de origem leva ao estágio de agendamento
  (`is_system_booking`) e uma venda leva ao primeiro estágio ganho.
- O lead tem ciclos (`conversations.crm_cycle_started_at`). Um lead Perdido volta ao estágio
  inicial quando o contato escreve de novo; um lead Fechado abre novo ciclo com um novo
  agendamento, uma resposta de qualificação ou um pagamento informado. O valor do lead e as
  vendas do cartão contam só o ciclo atual; as anteriores aparecem como "Já comprou".
- A manutenção de hora em hora (`src/shared/scheduler.ts`) move para Perdido, com o motivo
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
  "Enviada pelo celular" (`wa_origin='business_app'`) só o que não tem o identificador de uma
  mensagem que o Pazo já gravou, e só em conversa que já existe. Foto e áudio desse envio são
  copiados como os do contato, e o áudio é transcrito (conta na cota de áudio do plano).
- A mídia do Instagram (do contato ou da equipe) é baixada com o token da conta enviado só ao
  servidor de mídia da Meta (`lookaside`), como no WhatsApp, e com `User-Agent` (sem ele a Meta
  redireciona para `www.facebook.com/unsupportedbrowser`), seguindo até 3 redirecionamentos,
  todos dentro dos domínios de mídia da Meta. Sem `content-type` útil, o tipo é reconhecido pelos
  primeiros bytes. Se o link do webhook não entregar o arquivo (a Meta pode devolver uma página),
  o Pazo pede o link do anexo à API (`/<message-id>?fields=attachments`) com o token da conta.
  Uma falha fica no log `[INSTAGRAM_MEDIA_UNAVAILABLE]` com o motivo e o domínio.
- Quando o contato diz que pagou um produto, a ferramenta `registrar_pagamento_informado`
  grava um aviso em `payment_claims` (um pendente por produto e conversa; o simulador não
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
chama a IA e verifica a versão da regra antes de gravar ações ou enviar a resposta. Falhas transitórias retornam à fila. O mesmo
histórico aparece no painel e pode ser pausado para atendimento humano.

As rotas `/webhook` e `/webhook/instagram` usam a mesma fila. O consumidor aceita jobs
legados de WhatsApp e vincula os jobs do Instagram à versão da conexão. A IA responde
em texto no Instagram. O painel envia texto, foto e áudio dentro da janela de 24 horas.
Os anexos ficam no R2 privado. O envio manual de mídia concede à Meta acesso temporário
ao arquivo assinado e o histórico serve mídia com sessão e autorização por workspace.

O Worker consome `pazo-inbox` e `pazo-whatsapp-import`, além das respectivas filas de falhas (DLQs). A captura em `channels/core/dead-letters.ts` grava apenas fila, ID interno para deduplicação, canal, tipo de tarefa e horário da captura. Não guarda o corpo nem reexecuta a tarefa original. O cron horário apaga ocorrências com mais de 30 dias; `/api/admin/overview` expõe contagens e uma lista recente, sem IDs de mensagens, apenas para superadmins. Consulte o [runbook de filas](runbooks/queue-dead-letters.md).

## Organização do código

O mapa de domínios de `src/` e as regras de evolução ficam no [`AGENTS.md`](../AGENTS.md). Detalhes que não estão lá:

- `src/index.ts` delega requisições HTTP a `src/routes/dispatcher.ts` (tabela declarativa com isolamento por portal e proteção CSRF via `src/account/csrf.ts`), processa filas e delega crons (`* * * * *`, `0 * * * *` com checkpoint auto-recuperável em D1 e `0 23 * * *`) a `src/shared/scheduler.ts`. `src/db.ts` consolida a superfície pública de consultas.
- As rotas HTTP ficam organizadas por domínio em `src/routes/` (`pages.ts`, `account.ts`, `team.ts`, `profile.ts`, `whatsapp-connect.ts`, `instagram-connect.ts`, `whatsapp-webhook.ts`, `instagram-webhook.ts`, `agenda.ts`, `catalog.ts`, `rules.ts`, `config.ts`, `conversations.ts`, `crm.ts`, `tracking.ts`, `overview.ts`, `media.ts`).
- `readJsonBody`, em `src/shared/http.ts`, limita o corpo da requisição em bytes e
  confere o JSON com o esquema Valibot da rota. O dispatcher converte `AppError`
  em resposta JSON `{ error, code? }` com o status e os cabeçalhos do erro. Respostas
  que precisam de campos adicionais, como dados de confirmação ou de nova tentativa,
  são tratadas no fluxo que monta esses campos.
- `src/agenda/agenda-contract.ts` descreve os corpos de profissionais, agendamentos
  e confirmação de atendimento. As rotas limitam esses corpos a 32 KiB. Para excluir
  um profissional ou agendamento, o ID pode vir no JSON ou na URL sem corpo.
- `src/account/profile-contract.ts` descreve os corpos de atualização dos dados cadastrais
  do negócio, do e-mail e da senha da conta. Essas rotas limitam o corpo a 32 KiB.
- `src/account/auth-contract.ts` descreve os corpos de login, cadastro, verificação de
  e-mail, recuperação e redefinição de senha. O limite é de 32 KiB. As rotas de login,
  recuperação e redefinição verificam o limite de tentativas por IP antes da leitura.
- `src/channels/core/conversation-contract.ts` descreve os corpos JSON de abertura de
  contato no WhatsApp, situação do cliente, pausa da IA e envio manual de mensagem. A
  abertura de contato, a situação do cliente e a pausa limitam o corpo a 32 KiB; o envio
  de texto limita o JSON a 64 KiB, mantendo o envio `multipart/form-data` de mídia no
  Instagram.
- `businessConfigPatchBody` (`src/account/business-profile-contract.ts`) e
  `src/channels/core/channel-config-contract.ts` descrevem os corpos de Configurações e do
  vínculo de canal em Ativação. Os dois recusam campos desconhecidos e limitam o corpo a 32
  KiB; limites de texto, opções e horários seguem em `validateBusinessPatch` e
  `validateConfigPatch`.
- `src/account/team-contract.ts` descreve os corpos da Equipe (portal, convite, membro e
  aceite de convite) e `src/account/overview-contract.ts`, o teto mensal da Visão geral. O
  limite é de 32 KiB; tamanhos de nome, papéis, e-mail e escopo de negócios seguem nos fluxos da
  Equipe.
- `src/crm/tracking-contract.ts` descreve os corpos do Rastreamento (configuração da CAPI e
  regras de texto, destinos de webhook e teste da CAPI), com limite de 64 KiB, e o registro de
  venda numa conversa, com 32 KiB. Formato de IDs, tamanhos, eventos válidos e o limite de 30
  regras seguem em `src/routes/tracking.ts` e `src/crm/tracking-repo.ts`.
- `src/account/workspace-contract.ts` descreve a criação e a edição de negócio (nome e
  módulos) e `src/attendance/activation-contract.ts`, a ativação da IA por canal. O limite é
  de 32 KiB; o tamanho do nome e os canais válidos seguem nos fluxos do domínio.
- `src/agenda/agenda-contract.ts` também descreve os bloqueios da Agenda e o modo da agenda no
  cadastro inicial (`/api/onboarding/agenda`). `src/billing/billing-contract.ts` descreve as
  operações do Plano e a administração de ofertas; as regras de planos, ciclos e IDs da Stripe
  seguem nos fluxos de `src/billing/`. Todos com limite de 32 KiB.
- `readJsonBody` recusa uma lista onde o esquema espera um objeto, em qualquer nível do corpo,
  porque os esquemas de objeto do Valibot aceitam listas.
- O frontend novo usa Preact (`.tsx`, JSX automático configurado em `scripts/build-client.mjs`, `scripts/run-tests.mjs` e `tsconfig.client.json`). Cada tela migrada junta aparência e comportamento num componente, montado com `mountScreen` dentro do contêiner da tela no painel atual. Testes de componentes renderizam no happy-dom com `tests/helpers/preact-dom.ts`.
- O teste [webhook → fila → IA → entrega](../tests/channels/webhook-queue-reply-e2e.test.ts) exercita ambos os canais, inclusive captura de falhas e retenção.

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
