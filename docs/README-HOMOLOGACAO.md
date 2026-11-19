# Homologação do Pazo

Atualizado em 19/11/2026.

| Etapa | Situação |
| --- | --- |
| 1 · Fundação para agências | Concluída no histórico do projeto. Sem registro localizado de homologação em ambiente isolado. |
| 2 · Estúdio da IA e templates de workspace | Concluída no histórico do projeto. Sem registro localizado de homologação em ambiente isolado. |
| 3 · Tráfego & Integrações | Pendente validar a atribuição e a CAPI com a Meta e receber um webhook assinado em um destino HTTPS de teste. |
| 4 · Mini-CRM e Follow-up | Pendente validar o CRM no navegador e confirmar dois envios reais pelo WhatsApp em ambiente isolado, um de texto e outro de template. |

As migrações `0029` a `0032` já foram aplicadas em produção. A `0032` foi aplicada ao D1 `pazo-db` antes do deploy automático do commit `cee900a`. A página inicial e `/health` responderam HTTP 200 após a publicação. Na Etapa 4, `npm run build:client`, `npm run typecheck` e `npm test` passaram antes do push. Esses resultados registram a publicação e a validação automatizada. Os cenários abaixo verificam o comportamento no navegador e nas integrações externas.

## Ambiente de homologação

- [ ] Preparar um Worker com D1 e fila próprios, isolados de produção. Aplicar as migrações até a [`0032`](../migrations/0032_crm_pipeline_and_followup.sql) antes de publicar o Worker de homologação. Confirmar que o cron de um minuto está ativo.
- [ ] Conectar uma conta WhatsApp Business (WABA) de teste ao webhook desse Worker. Configurar as credenciais de teste via secrets e usar um número destinatário autorizado. Separar um template `APPROVED`, com nome e idioma conhecidos e variáveis posicionais de texto no corpo ou no cabeçalho.
- [ ] Separar Dataset ID, token CAPI, Test Event Code e, para verificar o fallback sem clique, o Facebook Page ID. Preparar um anúncio Click-to-WhatsApp controlado e um receptor HTTPS de teste com acesso ao corpo bruto da requisição.

O `pazo-paddle-sandbox` é dedicado a cobrança e bloqueia os fluxos de atendimento necessários para esses testes.

## Etapas 1 e 2 · Regressão recomendada

O projeto registrou essas etapas como concluídas. Reaproveite o ambiente de homologação para registrar o resultado destas verificações caso ainda falte evidência.

- **Etapa 1.** Criar ou selecionar dois workspaces, alternar entre eles e conferir o isolamento das conversas e configurações. Exercitar os papéis de owner, admin e member e verificar se os módulos habilitados aparecem no workspace correto.
- **Etapa 2.** Salvar uma instrução no Estúdio da IA, aplicar um template de workspace em outro workspace de teste e conferir que apenas a configuração reutilizável foi copiada. Enviar uma mensagem pelo WhatsApp de teste e verificar a resposta da IA, o transbordo e um agendamento vinculado à conversa.

## Etapa 3 · Tráfego & Integrações

- [ ] **Atribuição Click-to-WhatsApp.** Abrir o anúncio de teste pelo WhatsApp, enviar a primeira mensagem e conferir o selo de anúncio e o indicador de clique no chat. Em uma nova conversa sem anúncio, conferir que uma regra de texto casa somente no primeiro inbound de texto.
- [ ] **Meta CAPI.** Preencher Dataset ID, token e Test Event Code e executar o teste com uma conversa elegível. Conferir `LeadSubmitted` na aba **Eventos de Teste** do Gerenciador de Eventos. Em seguida, registrar uma venda de teste pelo chat e conferir `Purchase`, o valor esperado e a moeda `BRL`. Registrar os IDs dos eventos no resultado da homologação.
- [ ] **Webhook assinado.** Cadastrar o receptor HTTPS com um segredo, acionar `webhook.test` e gerar `conversion.recorded` com uma venda. Conferir o envelope JSON e validar `X-Pazo-Event`, `X-Pazo-Delivery-Id` e `X-Pazo-Signature` sobre os bytes originais do corpo. Conferir o resultado no histórico de entregas. [Contrato dos webhooks de saída](tracking-webhooks.md)

Se houver uma conversa de teste sem clique ou com clique vencido, verificar também `Purchase` recente com o Page ID configurado e o fallback de identificação. Para verificar retries de webhook no receptor, devolver um `503` controlado antes de responder `2xx` e comparar o ID de entrega entre as tentativas.

## Etapa 4 · Mini-CRM e Follow-up

- [ ] **Funil e venda.** Conferir no navegador a progressão de um lead da entrada à resposta confirmada da IA e ao agendamento. Registrar uma venda no chat e conferir no Kanban e na lista o estágio ganho, a contagem e a soma das vendas. Fechar um card que já tenha venda e verificar que o total não duplica. Marcar outra conversa como perdida com motivo e verificar o cancelamento da cadência pendente.
- [ ] **Texto dentro da janela.** Registrar no chat a autorização do contato, receber uma mensagem válida e aguardar a resposta confirmada da IA. Configurar um passo de texto fixo que caiba no horário permitido em São Paulo e seja enviado até 23h45 da última mensagem do contato. Confirmar o recebimento no aparelho de teste, a mensagem no chat do Pazo e o resultado no histórico de **Follow-up**.
- [ ] **Template após 24 horas.** Configurar um passo com template `APPROVED` da WABA de teste e preencher o mapeamento das variáveis. Usar uma conversa autorizada e elegível com mais de 24 horas desde o último inbound real. Conferir no aparelho o recebimento com o idioma e os parâmetros esperados, além do registro no chat e no histórico de **Follow-up**.
- [ ] **Cancelamento e retomada.** Com um disparo futuro agendado, testar em conversas de teste a chegada de um novo inbound, a pausa e o descadastro. Conferir o motivo no histórico e verificar que o job cancelado não é enviado. Usar **Retomar** e verificar que um novo job depende de uma nova interação elegível e de autorização ativa.
- [ ] **Permissões e módulos.** Verificar que member opera o funil e as conversas do próprio workspace e que a edição da cadência fica restrita a owner/admin. Em um workspace de teste com CRM ativo e tracking desligado, registrar uma venda e conferir o histórico no chat. Habilitar e desabilitar o follow-up e conferir a visibilidade dos controles.

## Registro dos resultados e piloto

Para cada teste, registrar data, ambiente, versão ou commit, resultado e evidência. Usar IDs de evento, entrega ou job, respostas HTTP e capturas com dados mascarados. Manter tokens, segredos, números de telefone e identificadores de clique fora do registro.

- [ ] Depois de homologar os dois envios reais da Etapa 4, habilitar o follow-up em um workspace piloto autorizado. Acompanhar envios, cancelamentos e erros da Meta pelo histórico. O módulo vem desligado por padrão.
