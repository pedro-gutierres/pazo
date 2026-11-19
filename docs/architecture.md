# Arquitetura do Pazo

## Estado operacional

O WhatsApp é o único transporte ativo. Outros canais podem ter configurações e
identidades de conversa registradas, mas não recebem nem enviam mensagens reais.
O negócio tem uma agenda compartilhada e conversas independentes por canal e conta.

## Contratos atuais

- `tenants.bot_config` guarda fatos e políticas do negócio. As instruções de
  atendimento ficam em `bot_config.channels.<canal>`.
- `GET`/`PATCH /api/business/config` lê e atualiza dados compartilhados.
  `GET`/`PATCH /api/channels/whatsapp/config` faz o mesmo para o WhatsApp.
- `/api/channels/<canal>/conversations` lista conversas. A identidade persistida
  combina negócio, canal, conta conectada e contato externo. Mensagens, polling,
  pausa, envio e limpeza usam o ID da conversa, sempre no escopo do negócio e canal.
- A agenda pertence ao negócio. Um agendamento criado a partir de conversa guarda
  o canal e o ID da conversa de origem. A confirmação automática só é enviada pelo
  WhatsApp quando a origem e a conta conectada correspondem.

## Caminho de uma mensagem WhatsApp

O webhook da Meta valida a assinatura e envia o trabalho para a fila. O consumidor
identifica negócio e conversa, deduplica a mensagem, grava ou recupera mídia,
consulta pausa e permissão de operação, monta o prompt com negócio, canal e agenda,
chama a IA e envia/grava a resposta. Falhas transitórias retornam à fila. O mesmo
histórico aparece no painel e pode ser pausado para atendimento humano.

## Organização do código

- `src/index.ts` despacha entradas HTTP, fila e tarefas agendadas em menos de 90 linhas.
  As rotas HTTP ficam organizadas por domínio em `src/routes/`:
  - `pages.ts`: renderização das telas públicas e privadas.
  - `account.ts`: autenticação, registro, senha e administração.
  - `clinic.ts`: perfil do negócio, usuários e equipe interna.
  - `whatsapp-connect.ts`: Meta Embedded Signup, status, diagnóstico e desconexão de número.
  - `whatsapp-webhook.ts`: recebimento e validação de assinatura de webhooks da Meta.
  - `agenda.ts`: consultas, agendamentos e gestão de profissionais.
  - `config.ts`: leitura e gravação segura de configurações do negócio e do canal.
  - `conversations.ts`: endpoints da API multicanal (listagem, mensagens, envio, pausa e limpeza).
  - `media.ts`: download e streaming seguro de mídias de atendimento.
- `src/api-access.ts` e `src/api-auth.ts` concentram as políticas de permissão, plano e sessão.
- `src/repositories/` contém consultas D1 por domínio (`business`, `conversations`, `channel-conversations`, `agenda`, `users`). `src/db.ts` é a superfície de exportação consolidada.
- `src/channel-transport.ts` define a identificação de entrada e o envio de texto para adaptadores de canal (com o WhatsApp implementado).
- `src/client/` contém os módulos de desenvolvimento do painel (`chat-page.js`, `training-page.js`, `settings-page.js`, `whatsapp-connect.js`), com APIs dedicadas e a ponte de estado `state.js`. O comando `npm run build:client` compila os scripts correspondentes para `public/js/inbox/` via esbuild.

## Publicação

As migrações D1 `0026` a `0028` devem ser aplicadas ao banco remoto antes de
publicar o código que usa conversas multicanal. Registrar backup e verificar uma
conversa real após a publicação. Refatorações de organização não devem introduzir
novas migrações ou alterar esses contratos.
