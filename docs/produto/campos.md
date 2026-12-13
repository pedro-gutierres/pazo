# Matriz de perguntas e consequências

As duas primeiras colunas descrevem a implementação. As demais são recomendações. Cada linha contém um teste de decisão. Editar um valor pré-preenchido pode ser útil. Digitar de novo ou escolher entre duas verdades concorrentes é o problema.

## Criação e identidade

[Etapas](../../src/client/creation/creation-steps.ts), [contrato](../../src/app/business-creation-contract.ts), [criação](../../src/app/business-creation.ts), [perfil inicial](../../src/account/workspace.ts), [pessoa inicial](../../src/account/workspaces-repo.ts) e [rascunho](../../src/client/business/business-draft.ts).

| Dado | Código atual | Destino e momento propostos | Verificação |
|---|---|---|---|
| Ramo | Primeiro cartão, seguido de perguntas visíveis e quatro etapas comuns | Manter primeiro. Mostrar o resultado esperado | Só escolhas disponíveis e sem pedir modelo |
| Nome | Criação preenche `tenants.name` e `business_name`. Painel pede dois caracteres, contrato aceita um | Perguntar “Que nome seus clientes conhecem?” e iniciar o apelido com ele. Alinhar validação | Editar apelido sem alterar a fala da IA |
| Nome no painel | Primeiro bloco de Configurações | Mover apelido opcional para Meus negócios e identificação do negócio | Agência diferencia unidades sem expor nome interno |
| Nome pessoal e marca | Solo inicia em apresentação pessoal sem `solo_profile_name`. O rascunho pode deixar marca vazia apesar do nome público inicial | Mostrar a apresentação resultante. Oferecer nome prévio da pessoa apenas se ela atende. Marca usa nome já informado | “Aqui é a Bia, do Studio Bela” só se confirmado |
| Sozinho ou com equipe | Obrigatório. A criação devolve `team_structure`, mas o cliente usa nome e slug. O servidor insere o titular com papéis de recurso e repasse. A [contagem](../../src/account/people-repo.ts) considera todas as pessoas ativas | Substituir por “Quem faz este serviço?” ao validar o primeiro serviço. Oferecer “Eu” ou outra pessoa. Preparar para cliente não deve colocar o gestor na agenda | Escolher equipe conduz à primeira ficha. Adicionar atendente sem agenda não altera escalas |
| Descrição | Alimenta a apresentação e participa da validação de salvamento | Sugerir frase baseada em dados confirmados e permitir editar depois | Alterar local isoladamente sem escrever sobre o negócio inteiro |
| Endereço | Etapa comum pulável em branco. Não é obrigatório no contrato | Pedir quando há visita ao local ou retirada. Separar endereço informado ao cliente da área atendida | Operação remota não publica endereço |
| Dias e horários | Ao menos um dia na interface, campo opcional no contrato. O perfil nasce com dias e modo programado | Pedir ao preparar uma reserva. Aplicar aos dias úteis em um gesto, com exceções | Confirmar o primeiro horário viável antes de ligar |

**Contagem reproduzível.** Escolha de ramo + perguntas visíveis + nome, equipe, endereço e horários. Salão tem 8 etapas, dentista 10 ou 11, estética 9 ou 10. Exclui tela final, criação da conta e preenchimentos após entrar. O endereço pode ser pulado. Não confundir etapas com campos obrigatórios.

## Perguntas dos pacotes

[Pacotes](../../src/shared/niche-packs.ts), [fatos enviados à IA](../../src/attendance/prompt/prompt-niche.ts), [ficha profissional](../../src/client/agenda/professional-modal-fields.tsx), [vínculo no solo](../../src/agenda/solo.ts), [validação de itens](../../src/catalog/catalog-service.ts).

| Pergunta atual | Uso ou risco verificado | Edição proposta | Verificação |
|---|---|---|---|
| Dentista aceita convênio? Quais? | Segunda pergunta só aparece com Sim | Manter condição em Convênios antes de responder sobre cobertura | Ao mudar para Não, não citar nomes antigos |
| Encaixa dor no mesmo dia? | Fato de política, não garante vaga | Política na Agenda e tratamento de exceções do ramo | Sem horário livre, não prometer encaixe |
| Como é a primeira consulta? | Avaliação grátis, paga ou tratamento direto. Sugestão de catálogo é criada separadamente | Confirmar na oferta de avaliação e derivar a resposta | Avaliação paga não aparece como gratuita |
| Nome do responsável, CRO e estado | Dados do ramo e da pessoa. Ao gravar horários solo em saúde, `syncSoloProfessional` usa nome solo antes do responsável e aproveita o CRO do ramo | Identificar responsável por vínculo com a pessoa. Permitir responsável sem agenda. Uma fonte do CRO por pessoa | Trocar horário não troca credencial. Não atribuir o CRO do responsável a todo profissional |
| Salão vende produtos? | Escolhe o modelo composto. Rever em Configurações pode expandir a estrutura, sem caminho inverso equivalente | Oferecer “Também vendo produtos” ao preparar catálogo. Explicar o que será acrescentado | Negar depois não deve apagar itens nem prometer remover a página |
| Aceita sem hora marcada? | Política informativa | Mover para Agenda perto dos horários | Distinguir chegada espontânea de vaga reservada |
| Salão e estética cobram sinal? | Sim ou Não vira fato geral. `deposit_percent` efetivo pertence ao serviço pago de preço fixo. São fontes independentes | Retirar pergunta geral. Começar sem sinal, oferecer percentual ou total no serviço. Ação opcional de aplicar em outros serviços com revisão | Corte sem sinal e escova de preço fixo com 30% geram falas e cobranças coerentes |
| Estética faz injetáveis? | Resposta do ramo não filtra o conjunto fixo de sugestões na criação | Usar para filtrar sugestões e confirmar cada procedimento | Resposta negativa não gera oferta ativa por sugestão |
| Exige avaliação antes? | Política do ramo orienta instruções | Definir padrão e exceção por procedimento quando necessário | Não marcar procedimento que dependa de avaliação pendente |
| Vende pacotes? Como funcionam? | Detalhes em texto só com Sim, inclusive exemplo de preço | Manter explicação, vincular condições comerciais à oferta confirmada | Não prometer saldo de sessões ou inventar preço a partir do exemplo |

## Operação, IA e acesso

[Onde e quando](../../src/client/business/business-operation-section.tsx), [origem das condições](../../src/client/business/settings-page.ts), [edição do perfil](../../src/routes/config-routes.ts), [preferências](../../src/attendance/attendance-settings-repo.ts), [convites](../../src/client/team/team-screen.tsx).

| Campo ou ação | Código atual | Destino proposto | Verificação |
|---|---|---|---|
| Como chegar e estacionamento | Bloco incondicional. Detalhes online e presenciais podem coexistir porque `services` é verdadeiro fora de Loja | Local físico confirmado. Revelar acessibilidade e transporte sob demanda. Usar modalidade dos itens em negócios mistos | Aula online não recebe instruções de estacionamento |
| Funcionamento, escala e feriados | Perfil informa horários. Ao salvar dias ou modo no solo, há gravação da escala. Modo contínuo pode gerar 00h a 23h59 todos os dias | Distinguir resposta da IA, expediente e vaga. Escalas na Agenda com bloqueios e ocupado externo. Confirmar propagação | IA disponível à noite não implica corte à meia-noite |
| Atrasos | Perfil usado fora do agendamento e política de reserva em `attendance-task-prompt.ts` | Centralizar política na Agenda e reutilizar na resposta aplicável | Perguntar antes e durante a reserva |
| Entrega e retirada | Texto aparece sem serviços, com produto físico ou texto anterior. Pedidos tem zonas, taxa e opções próprias. Sobreposição condicional | Zonas e taxas em Atendimento de Pedidos. Texto apenas para orientações. Ocultar no digital | Alterar taxa de um bairro modifica total e resposta sem reescrever texto |
| Tom e espera | Preferências e comportamento da regra coexistem. `attendanceBehavior` aplica o geral por último. Motor e `channels/core/inbound.ts` usam essa composição | Um editor comum. Só oferecer exceção explícita se houver necessidade. Mostrar valor efetivo e origem | Preferência geral preenchida vence hoje. Inverter precedência exige decisão e testes |
| Ofertas e permissão adicional | Seleção e `allow_catalog_actions` são distintas. O motor pode conhecer outros itens | Mostrar “Pode oferecer” e “Pode vender ou agendar se pedirem” com alcance visível | Item fora da seleção não ganha autorização por estar no contexto |
| Pessoa que presta serviço e usuário | `business_people` pode ter vínculo com usuário. Acesso depende de equipe, papel e escopo | Equipe para quem atende. Acessos para quem entra. Convidar é ação explícita | Cadastrar profissional não cria login nem concede acesso |
| Convite | Padrão `member` com `all_workspaces: true`, incluindo futuros. Texto enumera só Conversas, Funil e Agenda | Seleção explícita, começar pelo negócio atual ou nenhum na conta. Mostrar capacidades reais e alcance futuro em separado | Atendente em Pedidos ou Orçamentos entende o que pode fazer antes de aceitar |
| Ferramentas extras | Configurações altera recursos que mudam menu e trabalho pendente | Manter descoberta e explicar efeitos ao desativar | Desligar Follow-up informa interrupção de pendências antes de confirmar |

## Quatro respostas diferentes para “está pronto?”

1. [Perfil](../../src/account/business-rules-contract.ts). `workspaceSettingsMissing` inclui descrição e campos pessoais. Alimenta o aviso. Separadamente, `draftMissing` exige descrição, identidade e horários aplicáveis para salvar em [business-page.ts](../../src/client/business/business-page.ts). `businessDataBlockers` tem outro propósito, inclusive nome, horários e serviço com duração na Agenda.
2. [Início](../../src/app/workspace-home.ts). Verifica página com item marcado e nome, agenda preparada, marco de teste por negócio e operação de algum canal. Não certifica seleção atual de cada conexão. O passo de teste não é exigência universal para ativar.
3. [Simulação](../../src/attendance/simulation.ts). Exige gestão, entrada válida e seleção ou regra aceitável. Pode aceitar rascunho consultivo. O cálculo de `can_simulate` em [workspace-readiness.ts](../../src/app/workspace-readiness.ts) antecede a conexão, mas não é a própria validação do endpoint.
4. [Ativação](../../src/app/attendance-activation.ts). Considera acesso, negócio ativo, dados úteis, estratégia, catálogo e agenda conforme a tarefa, conexão e diagnóstico WhatsApp. A revisão vincula versões. Nome, horário e duração por si sós não comprovam que a IA possa operar.

**Proposta.** Compor no servidor uma lista de pendências por ação com motivo, destino, campo, alcance e gravidade. Reutilizar nos cartões e botões, respeitando validadores específicos. Salvar uma seção exige sua integridade. Testar exige contexto suficiente para a pergunta. Ativar exige revisão atual do destino. Exibir sugestões separadas. Exemplo de correção quando há rascunhos e zero elegíveis — “Complete o preço do corte para testar” apenas quando preço for de fato a pendência. Sem ofertas, usar “Adicione seu primeiro serviço”.

**Reuso imediato para o piloto.** [catalog-service.ts](../../src/catalog/catalog-service.ts) já devolve `pending`, `eligible` e profissionais vinculados. O [filtro de Atendimento](../../src/client/attendance/attendance-offers.ts) descarta os itens inelegíveis antes da apresentação. Usar essa mesma resposta para distinguir três situações, preservando o filtro de seleção.

| Situação | Texto proposto | Ação |
|---|---|---|
| Nenhum serviço cadastrado | Qual serviço você quer oferecer? | Cadastrar serviço |
| Há sugestões, nenhuma pronta | Complete um serviço para testar | Abrir o item e apontar o primeiro dado que falta |
| Há serviços aptos, nenhum escolhido | Quais serviços a IA pode agendar? | Selecionar e testar |

Respeitar os tipos de preço. Por exemplo, Mechas nasce “a partir de”. Não sugerir sinal percentual como se já houvesse valor final. Uma ficha incompleta e um item deliberadamente indisponível também precisam de estados diferentes.
