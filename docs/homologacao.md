# Homologação do Pazo

Atualizado em 13/12/2026.

| Etapa | Situação |
| --- | --- |
| 1 · Fundação multi-workspace e equipes | Concluída no histórico do projeto. Sem registro localizado de homologação em ambiente isolado. |
| 2 · Regras de atendimento e catálogo | Concluída no histórico do projeto. Sem registro localizado de homologação em ambiente isolado. |
| 3 · Tráfego & Integrações | Pendente validar a atribuição e a CAPI com a Meta e receber um webhook assinado em um destino HTTPS de teste. |
| 4 · Mini-CRM e Follow-up | Pendente validar o CRM no navegador e confirmar dois envios reais pelo WhatsApp em ambiente isolado, um de texto e outro de template. |

O schema de pré-lançamento, incluindo o registro de falhas em filas, está consolidado em [`migrations/0001_schema.sql`](../migrations/0001_schema.sql). Os cenários abaixo verificam o comportamento no navegador e nas integrações externas.

## Ambiente de homologação

- [ ] Preparar um Worker com D1, R2 e dois pares de filas (origem e DLQ) próprios, isolados de produção. Verificar o schema D1 antes de publicar e confirmar que os três crons do `wrangler.jsonc` estão ativos. Seguir os runbooks de [D1](runbooks/d1-migration.md) e [filas](runbooks/queue-dead-letters.md).
- [ ] Conectar uma conta WhatsApp Business (WABA) de teste ao webhook desse Worker. Configurar as credenciais de teste via secrets e usar um número destinatário autorizado. Separar um template `APPROVED`, com nome e idioma conhecidos e variáveis posicionais de texto no corpo ou no cabeçalho.
- [ ] Ter à mão o código da tela de testes do Gerenciador de Eventos e, para testar o pixel próprio, um pixel com uma chave de usuário do sistema. Preparar um anúncio Click-to-WhatsApp controlado e um receptor HTTPS de teste com acesso ao corpo bruto da requisição.

Ambientes dedicados apenas a testes de cobrança (Stripe Billing sandbox) devem ser mantidos separados do ambiente de homologação de atendimento para não bloquear fluxos de mensageria.

## Etapas 1 e 2 · Regressão recomendada

O projeto registrou essas etapas como concluídas. Reaproveite o ambiente de homologação para registrar o resultado destas verificações caso ainda falte evidência.

- **Etapa 1.** Criar ou selecionar dois workspaces, alternar entre eles e conferir o isolamento das conversas e configurações. Exercitar os papéis de owner, admin e member e verificar se os módulos habilitados aparecem no workspace correto.
- **Etapa 2.** Salvar uma instrução no Estúdio da IA, aplicar um template de workspace em outro workspace de teste e conferir que apenas a configuração reutilizável foi copiada. Enviar uma mensagem pelo WhatsApp de teste e verificar a resposta da IA, o transbordo e um agendamento vinculado à conversa.

## Etapa 3 · Tráfego & Integrações

- [ ] **Atribuição Click-to-WhatsApp.** Abrir o anúncio de teste pelo WhatsApp, enviar a primeira mensagem e conferir o selo de anúncio e o indicador de clique no chat. Em uma nova conversa sem anúncio, conferir que uma regra de texto casa somente no primeiro inbound de texto.
- [ ] **Meta CAPI.** Com o WhatsApp conectado com `whatsapp_business_manage_events`, abrir Tráfego e conferir o WhatsApp como "Ligado" (o Pazo pede o conjunto de dados sozinho). Em Avançado → Mandar um teste, escolher uma conversa elegível, colar o código de teste e conferir `LeadSubmitted` no Gerenciador de Eventos. Em seguida, registrar uma venda de teste pelo chat e conferir `Purchase`, o valor esperado e a moeda `BRL`. Repetir com um pixel próprio em Avançado. Registrar os IDs dos eventos no resultado da homologação.
- [ ] **Instagram Direct.** No App Dashboard da Meta, habilitar `instagram_manage_events` na configuração de login do Instagram e autorizar novamente o perfil profissional de teste. Em Tráfego, conferir o Instagram como "Ligado" e mandar um teste com uma conversa do Instagram; o evento aparece na Visão geral do conjunto de dados (até 30 min). Depois, verificar uma entrada Click to Instagram Direct e registrar uma venda de teste. Conferir a origem no Funil, o webhook `lead.created` e os avisos do canal em "Eventos enviados". [Guia da Meta para CAPI de mensagens](https://developers.facebook.com/documentation/ads-commerce/conversions-api/business-messaging)
- [ ] **Webhook assinado.** Cadastrar o receptor HTTPS com um segredo, acionar `webhook.test` e gerar `conversion.recorded` com uma venda. Conferir o envelope JSON e validar `X-Pazo-Event`, `X-Pazo-Delivery-Id` e `X-Pazo-Signature` sobre os bytes originais do corpo. Conferir o resultado no histórico de entregas. [Contrato dos webhooks de saída](tracking-webhooks.md)

Se houver uma conversa de teste sem clique ou com clique vencido, verificar também `Purchase` recente com o telefone em hash e `whatsapp_phone_number_id`. Para verificar retries de webhook no receptor, devolver um `503` controlado antes de responder `2xx` e comparar o ID de entrega entre as tentativas.

### Pagamento pelo Mercado Pago

- [ ] **Conectar.** Com as contas de teste (vendedor e comprador, do mesmo país), conectar o vendedor de teste em Conexões numa janela anônima e conferir "Conectado" com o apelido da conta. Mudar parcelas e validade do link do pedido e recarregar a tela.
- [ ] **Pedido.** No WhatsApp de teste, fechar um pedido no Pix, passar o e-mail quando a IA pedir e conferir o copia e cola numa mensagem só dele e o pedido em "Esperando pagamento". Pagar o Pix com o comprador de teste e conferir o pedido em Novos, "Pago pelo Mercado Pago" e o aviso ao cliente.
- [ ] **Vencimento.** Deixar outro link vencer e conferir o pedido cancelado com "O link de pagamento venceu" e o aviso ao cliente. No Agenda, fazer o mesmo com um serviço com sinal e conferir que o horário volta a ficar livre.
- [ ] **Mandar link.** Em Pedidos e em Orçamentos aprovados com sinal, usar "Mandar link" e conferir a mensagem na conversa.
- [ ] **Aviso falso.** Enviar ao webhook um aviso sem assinatura válida e conferir `401` sem nada gravado.

### Google Agenda

- [ ] **Conectar.** Com uma conta Google de teste, conectar em Conexões (negócio com uma pessoa) ou em Equipe (duas ou mais) e conferir "Google: <e-mail>". Desmarcar a opção da agenda na tela do Google e conferir o aviso para deixá-la marcada.
- [ ] **Ocupado.** Criar um compromisso ocupado no Google e conferir que o horário some no Testar como cliente e que a Agenda recusa marcar por cima. Um compromisso marcado como livre não fecha nada.
- [ ] **Levar ao Google.** Marcar, remarcar e cancelar um horário no Pazo e conferir, em até 2 minutos, o evento criado, movido e removido no Google. Trocar a pessoa do horário e conferir que ele muda de agenda.
- [ ] **Desconectar.** Desconectar e conferir que os eventos continuam no Google e que os horários deixam de fechar.

## Ramos prontos (dentista, salão e estética)

- [ ] **Criar pelo ramo.** Em Novo negócio, criar um dentista, um salão e uma clínica de estética respondendo às perguntas fixas. Conferir que cada um nasce com os serviços sugeridos (sem preço esperam o dono), o menu com as palavras do ramo e as Configurações com as perguntas dele.
- [ ] **Jeito do ramo.** No Testar como cliente de cada um, mandar as conversas de teste do pacote (por exemplo, "Vocês aceitam Amil?" no dentista) e conferir a resposta com os fatos informados. Mandar o caso grave (dor com sangramento, couro cabeludo com bolhas, lábio inchado e roxo) e conferir que a IA avisa que alguém da equipe vai falar com a pessoa.
- [ ] **Pede você.** Perguntar algo que o negócio não informou e conferir que a conversa segue, sem pausa, e que a dúvida aparece no Início em "Pede você". Responder ali com a janela de 24h aberta e conferir a mensagem no aparelho de teste.
- [ ] **Caso grave em produção.** Pelo WhatsApp de teste, mandar o caso grave e conferir a conversa pausada, a pendência no Início e o e-mail "Um cliente precisa de você agora".
- [ ] **Ajustes rápidos.** No Início, bloquear um horário, fechar o dia e pausar a IA, e conferir cada efeito na Agenda e no atendimento.
- [ ] **Retorno.** Num serviço com "Chamar de volta depois de quantos dias?" preenchido, concluir um horário vindo do WhatsApp e conferir, no dia seguinte entre 10h e 11h, o modelo `pazo_pos_atendimento` no aparelho (na primeira vez, o modelo é criado no WABA e só sai depois da aprovação da Meta). Responder que gostou, aceitar o retorno e conferir `agenda_returns` com `consented`. A confirmação de véspera chega pelo modelo `pazo_confirmacao_vespera` quando ele estiver aprovado.

## Etapa 4 · Mini-CRM e Follow-up

- [ ] **Funil e venda.** Conferir no navegador a progressão de um lead da entrada à resposta confirmada da IA e ao agendamento. Registrar uma venda no chat e conferir no Kanban e na lista o estágio ganho, a contagem e a soma das vendas. Fechar um card que já tenha venda e verificar que o total não duplica. Marcar outra conversa como perdida com motivo e verificar o cancelamento da cadência pendente.
- [ ] **Texto dentro da janela.** Registrar no chat a autorização do contato, receber uma mensagem válida e aguardar a resposta confirmada da IA. Configurar um passo de texto fixo que caiba no horário permitido em São Paulo e seja enviado até 23h45 da última mensagem do contato. Confirmar o recebimento no aparelho de teste, a mensagem no chat do Pazo e o resultado no histórico de **Follow-up**.
- [ ] **Template após 24 horas.** Configurar um passo com template `APPROVED` da WABA de teste e preencher o mapeamento das variáveis. Usar uma conversa autorizada e elegível com mais de 24 horas desde o último inbound real. Conferir no aparelho o recebimento com o idioma e os parâmetros esperados, além do registro no chat e no histórico de **Follow-up**.
- [ ] **Cancelamento e retomada.** Com um disparo futuro agendado, testar em conversas de teste a chegada de um novo inbound, a pausa e o descadastro. Conferir o motivo no histórico e verificar que o job cancelado não é enviado. Usar **Retomar** e verificar que um novo job depende de uma nova interação elegível e de autorização ativa.
- [ ] **Permissões e módulos.** Verificar que member opera o funil e as conversas do próprio workspace e que a edição da cadência fica restrita a owner/admin. Em um workspace de teste com CRM ativo e tracking desligado, registrar uma venda e conferir o histórico no chat. Habilitar e desabilitar o follow-up e conferir a visibilidade dos controles.

## Filas e monitoramento

- [ ] Executar `npm test -- webhook-queue-reply-e2e` para validar assinatura, fila, resposta e entrega dos dois canais, além da captura e da purga de falhas, sem enviar mensagens reais.
- [ ] No Worker isolado, verificar a captura das duas DLQs conforme o [runbook de filas](runbooks/queue-dead-letters.md). Conferir os totais e as ocorrências em `/admin` com um superadmin e confirmar que uma conta comum não acessa os indicadores.

## Registro dos resultados e piloto

Para cada teste, registrar data, ambiente, versão ou commit, resultado e evidência. Usar IDs de evento, entrega ou job, respostas HTTP e capturas com dados mascarados. Manter tokens, segredos, números de telefone e identificadores de clique fora do registro.

- [ ] Depois de homologar os dois envios reais da Etapa 4, habilitar o follow-up em um workspace piloto autorizado. Acompanhar envios, cancelamentos e erros da Meta pelo histórico. O módulo vem desligado por padrão.


## Múltiplas conexões, perfis de atendimento e ramos prontos (Lotes 06 a 11)

Os cenários abaixo estão cobertos em testes automatizados com dados sintéticos e transportes simulados (T17–T38). A homologação externa em ambiente isolado com números e perfis reais da Meta permanece pendente de autorização explícita do titular.

- [ ] **Múltiplas conexões (WhatsApp e Instagram):** adicionar 2+ números WhatsApp (na mesma WABA e em WABAs distintas) e 2+ perfis Instagram sem desconectar anteriores; validar reconexão com identidade diferente bloqueada (`IDENTITY_MISMATCH` / `identity_mismatch`), filtro por conexão em Conversas, Tráfego por conexão e pausa individual vs coletiva no Início.
- [ ] **Os nove ramos prontos:** validar criação e operação em Dentista, Salão de beleza, Estética, Infoprodutor, Consultor ou mentor, Prestador de serviços, Pizzaria, Fast-food e Loja de produtos (pedido na conversa vs link no site).
- [ ] **App Review da Meta:** manter intacta a conta `revisor@pazo.dev` e o roteiro de 5 passos documentado em [`docs/meta-app-review.md`](meta-app-review.md).

### Pilotos no Worker e D1 locais

Use um D1 descartável e as referências de [provas do plano](produto/execucao/05-provas.md).
No infoprodutor, entre pelo menu Atendimento e confira a seleção antes de interagir com a lista.
Troque de atendimento com uma edição pendente, confira o nome do perfil em Conexões e
revise o número exato antes de ativar. Em Follow-up, use duas contas empresariais com
um modelo aprovado de mesmo nome e idioma. Confirme que o número escolhido determina a
consulta de modelos e que a sequência volta a abrir com o alcance gravado.

Separe no resultado as ações verificadas no navegador com o Worker local, as exercitadas
com provedores simulados e as que ainda dependem de uma conta externa. Para converter
dados antigos, use a [auditoria de transição](runbooks/d1-migration.md#diagnóstico-de-uma-transição-possivelmente-já-executada)
em cópias verificadas.
