# Arquitetura do Pazo

## Estado operacional

O Atendimento suporta WhatsApp e Instagram Direct. O negócio tem uma agenda compartilhada
e conversas independentes por canal, conta e contato. Cada canal tem sua própria prontidão
para responder com IA. A chave de ativação do workspace pode ser ligada quando pelo menos
um canal estiver pronto.

O WhatsApp usa as credenciais existentes em `tenants`. O Instagram usa uma conta
profissional ativa por workspace, com credencial criptografada em `channel_accounts`.
Reconectar o mesmo perfil recupera suas conversas. Contas anteriores ficam disponíveis
para leitura no histórico.

## Contratos atuais

- `tenants.bot_config` guarda fatos e políticas do negócio. As instruções de
  atendimento ficam em `bot_config.channels.<canal>`.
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
chama a IA e envia/grava a resposta. Falhas transitórias retornam à fila. O mesmo
histórico aparece no painel e pode ser pausado para atendimento humano.

As rotas `/webhook` e `/webhook/instagram` usam a mesma fila. O consumidor aceita jobs
legados de WhatsApp e vincula os jobs do Instagram à versão da conexão. A IA responde
em texto no Instagram. O painel envia texto, foto e áudio dentro da janela de 24 horas.
Os anexos ficam no R2 privado. O envio manual de mídia concede à Meta acesso temporário
ao arquivo assinado e o histórico serve mídia com sessão e autorização por workspace.

## Homologação do Instagram

- Usar um Worker de homologação com D1, fila e R2 próprios. Aplicar a migração
  `0034_instagram_multichannel_base.sql` antes de publicar o código.
- No App Dashboard da Meta, configurar **Instagram API with Unified Login** com
  `instagram_basic` e `instagram_manage_messages`. Cadastrar os endpoints HTTPS
  `/api/channels/instagram/callback` e `/webhook/instagram`, com o campo `messages`.
- Definir `META_APP_ID`, `META_IG_CONFIG_ID` e `META_IG_REDIRECT_URI`, com a URL
  completa cadastrada para o callback. Usar os secrets `META_APP_SECRET` ou
  `META_APP_SECRETS`, `IG_VERIFY_TOKEN` e a chave de criptografia já configurada
  para o Worker. O valor de `IG_VERIFY_TOKEN` deve corresponder ao usado pela Meta.
- Conectar um perfil profissional de teste sem Página vinculada e enviar DMs reais
  de texto, foto e áudio. Confirmar a resposta da IA e os envios manuais nos três
  formatos. Desconectar, testar o bloqueio de envio e reconectar o mesmo perfil.
  Para atender clientes externos, liberar o app na Meta com Advanced Access.

[Guia de configuração da Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)

## Organização do código

- `src/index.ts` despacha entradas HTTP, fila e tarefas agendadas.
  As rotas HTTP ficam organizadas por domínio em `src/routes/`:
  - `pages.ts`: renderização das telas públicas e privadas.
  - `account.ts`: autenticação, registro, senha e administração.
  - `clinic.ts`: perfil do negócio, usuários e equipe interna.
  - `whatsapp-connect.ts`: Meta Embedded Signup, status, diagnóstico e desconexão de número.
  - `instagram-connect.ts`: conexão, consulta de estado e desconexão por Unified Login.
  - `whatsapp-webhook.ts` e `instagram-webhook.ts`: recebimento e validação de assinatura de webhooks da Meta.
  - `agenda.ts`: consultas, agendamentos e gestão de profissionais.
  - `config.ts`: leitura e gravação segura de configurações do negócio e do canal.
  - `conversations.ts`: endpoints da API multicanal (listagem, mensagens, envio, pausa e limpeza).
  - `media.ts`: download e streaming seguro de mídias de atendimento.
- `src/api-access.ts` e `src/api-auth.ts` concentram as políticas de permissão, plano e sessão.
- `src/repositories/` contém consultas D1 por domínio (`business`, `conversations`, `channel-conversations`, `agenda`, `users`). `src/db.ts` é a superfície de exportação consolidada.
- `src/channel-transport.ts` define a identificação de entrada e o envio de texto para adaptadores de WhatsApp e Instagram.
- `src/client/` contém os módulos de desenvolvimento do painel (`core-page.ts`, `chat-page.ts`, `training-page.ts`, `settings-page.ts`, `agenda-page.ts`, `professionals-page.ts`, `support-page.ts`, `billing-page.ts`, `onboarding-page.ts`, `ui.ts`, `checkout.ts`, `plan-checkout.ts`), com APIs dedicadas e tipagem forte em TypeScript. O comando `npm run build:client` compila todos os scripts diretamente para `public/js/` e `public/js/inbox/` via esbuild.

## Banco de Dados e Migrações

O repositório contém migrações D1 de `0001` a `0034`. Aplique as migrações
pendentes em ordem em cada ambiente antes de publicar um Worker que dependa delas.
