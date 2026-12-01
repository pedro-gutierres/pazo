# Handoff — Teste de DM real do Instagram no Pazo

**Data:** 1º de dezembro de 2026  
**Objetivo:** uma DM enviada por @palice.z para @phbgutierres deve aparecer automaticamente em Conversas → Instagram no Pazo, e a resposta enviada pelo Pazo deve chegar a @palice.z pelo fluxo normal (webhook → fila → D1 → polling da UI). Sem recuperação manual. Quando funcionar, gravar o fluxo para o App Review do Instagram.

---

## Estado atual

### O que foi confirmado

| Item | Resultado |
|---|---|
| DM real enviada (~10h55 BRT, 1º dez) | Nenhum POST `/webhook/instagram` nos logs do Worker |
| D1 após o teste | Zero mensagens de entrada para o perfil conectado |
| Exemplo da Meta (~10h56 BRT) | Chegou ao Worker, recebeu HTTP 200, log `[INSTAGRAM_WEBHOOK_RECEIVED]` com `parsed:0, queued:0` |
| Assinatura `messages` | Confirmada no app e no perfil |
| Permissões do app | `instagram_basic`, `instagram_manage_messages`, `instagram_manage_events` — todas com acesso padrão |
| Testadores | @phbgutierres e @palice.z aparecem como testadores; aceite de @palice.z confirmado no Instagram |
| Linktr.ee-IG | Único app de mensagens listado nas configurações avançadas da Página PG HOLD; `Assumir o controle` desativado |
| `is_owner` da conversa | Erro Graph 100 — portfólio/roteamento a esclarecer |
| Envio de WhatsApp | Pendente (com `whatsapp_business_messaging` e `whatsapp_business_management`); Meta bloqueia novo envio enquanto esse estiver aberto |
| Código | Sem alterações no commit mais recente relacionado ao Instagram (835db49 — remoção da recuperação manual) |

### Por que o exemplo não entrou na fila

O log `parsed:0` vem de `extractInstagramJobs` em `/src/channels/instagram/instagram.ts`.  
O payload de exemplo da Meta usa `object: "instagram"`, mas os campos de remetente, destinatário e `message.mid` provavelmente não correspondem a um evento real de mensagem. O parser descarta entradas sem `sender`, sem `mid` válido ou com `is_echo`. Isso é esperado para o payload de exemplo; **não é evidência de problema no parser para eventos reais**.

O que importa confirmar: se um evento real chegar, o campo `entry[].id` (ID da conta no Instagram) precisa bater com um `external_account_id` cadastrado no D1. Se não bater, o webhook loga `unknownAccount++` e descarta silenciosamente.

---

## Hipóteses em aberto (ordem de probabilidade)

1. **A Meta não está entregando o webhook para esse perfil de teste.**  
   Perfis com acesso padrão em modo de desenvolvimento têm restrições de entrega de webhooks. O Instagram pode não enviar eventos de DM entre testadores quando o app não passou pelo review de `instagram_manage_messages`. Referência: [documentação de webhooks do Instagram](https://developers.facebook.com/docs/instagram-platform/webhooks).

2. **Roteamento para outro app (Linktr.ee-IG).**  
   Linktr.ee-IG está listado como app de mensagens na Página PG HOLD. Mesmo com `Assumir o controle` desativado, pode estar recebendo os eventos e o PAZO não recebe. Isso explicaria a ausência nos logs do Worker sem erro de assinatura.

3. **`external_account_id` não bate com o `entry[].id` do webhook.**  
   Se a Meta enviar o ID numérico da conta profissional e o D1 tiver um valor diferente, o webhook retorna `unknownAccount++` e HTTP 200 sem enfileirar nada. Verificar: o valor de `external_account_id` na tabela `instagram_accounts` deve ser igual ao `id` que aparece em `entry[].id` nos logs do webhook.

4. **Problema de borda ou Worker antes do log.**  
   Ausência de log no Worker não prova que o POST nunca chegou — pode ter sido bloqueado antes (rate limit da borda, problema de rota, Worker em cold start). Confirmar com os logs de tráfego da Cloudflare (painel → Workers → Logs de Invocação, filtro `POST /webhook/instagram`).

---

## Como retomar

### Passo 1 — Novo teste com horário anotado

1. Anotar o horário exato (HH:MM:SS BRT).
2. Enviar uma DM de texto simples de @palice.z para @phbgutierres.
3. Dentro de 60 segundos, abrir os **Logs de Invocação** do Worker `pazo` no painel da Cloudflare (filtro `POST /webhook/instagram`).
4. Se aparecer um POST: copiar o corpo e conferir os campos `entry[].id`, `sender.id`, `recipient.id` e `message.mid`.
5. Se não aparecer nenhum POST: a Meta não entregou — ir para o Passo 3.

### Passo 2 — Se o POST chegou ao Worker

Verificar o log `[INSTAGRAM_WEBHOOK_RECEIVED]`:

- `parsed > 0` e `queued > 0` → mensagem entrou na fila; seguir até o consumidor da fila (`/src/channels/core/pipeline.ts`) e conferir o D1.
- `parsed > 0` e `queued = 0` → mensagem foi parseada mas descartada; conferir `unknownAccount` e `beforeConnection`. Se `unknownAccount > 0`, o `entry[].id` não bate com nenhum `external_account_id` no D1.
- `parsed = 0` → o payload não passou por `extractInstagramJobs`; comparar o payload real com a estrutura esperada pelo parser.

**Não alterar o parser sem um payload real em mãos para comparar.**

### Passo 3 — Se o POST não chegou

Hipóteses a verificar nessa ordem:

1. **Acesso padrão + modo de desenvolvimento:** testar se o app em desenvolvimento entrega webhooks de `instagram_manage_messages` entre testadores. Se não entregar, o único caminho é avançar no App Review ou mudar temporariamente para Live Mode (com cuidado — exige permissões aprovadas).
2. **Roteamento para o Linktr.ee-IG:** remover ou desativar temporariamente o Linktr.ee-IG nas configurações avançadas da Página PG HOLD e repetir o teste. **Não fazer isso sem o consentimento do titular** — pode afetar outros fluxos.
3. **Verificar a assinatura do webhook no perfil:** chamar `instagramWebhookStatus` (em `/src/channels/instagram/instagram-inbox.ts`) para confirmar que o campo `messages` está subscrito sob o app PAZO (2185740141977159) e não sob outro.

### Passo 4 — Se a mensagem chegar ao D1

Abrir o Pazo no navegador com a conversa de teste ativa. O polling (`/src/client/core/polling.ts`) roda a cada 3,5 s e verifica `has_new_global`. Se a conversa não aparecer:

1. Confirmar que o `tenant_id` e o `channel_account_id` no D1 batem com o workspace de teste.
2. Verificar se o endpoint `/api/conversations/sync` retorna `has_new_global: true` para esse workspace.
3. Inspecionar o console do navegador em busca de erros silenciosos no polling.

---

## Arquivos relevantes

| Arquivo | Função |
|---|---|
| `/src/routes/instagram-webhook.ts` | Recebe o POST, verifica assinatura, chama o parser e enfileira |
| `/src/channels/instagram/instagram.ts` | `extractInstagramJobs` — parser dos eventos |
| `/src/channels/instagram/instagram-inbox.ts` | `instagramWebhookStatus` e `instagramConversationStatus` — diagnóstico |
| `/src/channels/core/pipeline.ts` | Consumidor da fila |
| `/src/client/core/polling.ts` | Atualização automática da UI a cada 3,5 s |
| `migrations/0001_schema.sql` | Schema D1 — tabela `instagram_accounts` (campo `external_account_id`) |

---

## Gravação para o App Review

Quando o fluxo funcionar, gravar conforme o roteiro em `docs/architecture.md` (linha 161):

1. Iniciar com a sessão do Pazo encerrada.
2. Entrar como titular → abrir Instagram → conectar → mostrar perfil conectado.
3. Enviar DM da segunda conta → mostrar em Conversas → responder → mostrar resposta recebida.
4. Para `instagram_manage_events`: usar o painel de Tráfego & Integrações → Testar envio na Meta → Instagram → mostrar resultado no painel e no Gerenciador de Eventos.

Gravar em 1080p, sem áudio, com legendas em inglês. Ocultar senhas e tokens.

---

## O que não fazer sem evidência

- Não alterar o parser nem o webhook handler sem um payload real para comparar.
- Não tocar no Linktr.ee-IG sem confirmar que ele está bloqueando a entrega.
- Não reativar a recuperação manual de mensagens (removida no commit 835db49).
- Não enviar um novo formulário de envio na Meta enquanto o de WhatsApp estiver pendente.
- Não mudar permissões ou roteamento sem reproduzir o problema na borda primeiro.
