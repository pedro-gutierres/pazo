# Jornada e navegação propostas

## A primeira escolha

**Recomendação.** Manter o cadastro de identidade curto. Na criação, perguntar “Com o que você trabalha?” e mostrar exemplos de resultado nos cartões, como “Salão de beleza — marcar horários” e “Cursos digitais — vender por link”. Incluir o atalho discreto “Estou preparando para um cliente” junto da escolha do negócio. Esse atalho deve esclarecer quem ficará responsável pela conta e pelo plano antes de criar dados. Quem foi convidado entra no negócio autorizado sem criar outro.

“Meu negócio”, “Minhas ofertas” e “O negócio de um cliente” misturam propriedade e tarefa. Uma afiliada vende ofertas próprias e de terceiros. Uma agência pode configurar o próprio salão. A pergunta introduz uma escolha que não resolve como fechar a venda. Testar essa alternativa apenas se o atalho contextual passar despercebido. Quando o ramo for ambíguo, perguntar pelo desfecho, por exemplo “Você recebe o pedido aqui ou manda o link da loja?”. Permitir trocar a preferência de início sem afetar plano, tipo da operação ou permissões.

| Perfil de uso, combinável | Primeira ação sugerida | Revelar quando fizer sentido | Nunca presumir |
|---|---|---|---|
| Empreendedor | Completar uma oferta e ver como a IA oferece | Outra pessoa, produto ou conexão ao adicionar | Que sempre trabalha só ou quer um único negócio |
| Vendedor digital | Escolher oferta e link, testar uma objeção | Comparar quais números vendem o quê | Que precisa de conta de agência ou de um negócio por campanha |
| Agência | Identificar cliente e titular, delegar o acesso correto | Carteira pesquisável, modelos sem dados privados e consumo por cliente | Que o titular é profissional do cliente ou pode ceder a conta depois |

## Onde fica cada tarefa

O menu de hoje vem de [sidebar-items.ts](../../src/client/core/sidebar-items.ts) e [router.ts](../../src/client/core/router.ts). Preservar quatro zonas, o teto de oito itens nas duas primeiras e as páginas específicas de ofertas. A mudança principal é **dentro das telas**.

| Lugar | Hoje | Proposta para desktop e celular |
|---|---|---|
| Conta | Meus negócios, Acessos, Plano, Conta e endereço próprio de criação | Manter barra superior. Cartões para poucos negócios, lista com busca e filtros para carteira grande. Cota e ciclo próximos de Plano |
| Dia a dia | Início para gestor, operação do modelo e Conversas | Início com primeira pendência acionável. Agenda, Pedidos, Orçamentos ou Funil conforme o caso. Conversas mostra remetente antes de enviar |
| Do negócio | Páginas de oferta, Equipe conforme o modelo e Atendimento | Fichas específicas com estado e pendência. Equipe identifica quem presta serviços e quem recebe conversas. Link separado para Acessos |
| Crescimento | Funil, Follow-up, Tráfego conforme modelo, acesso e ferramentas | Mostrar quando disponíveis. Manter descoberta em Mais ferramentas. Não repetir Funil no Consultivo |
| Rodapé | Conexões e Configurações | Conexões cuida de vínculo, saúde, reconexão e integrações. Configurações reúne identidade, local, fatos e ferramentas. Nenhuma cópia de preço ou taxa |
| Atendimento | Canal, requisitos, teste, ofertas e preferências em sequência | Primeiro mostrar o que será oferecido e como responder. Depois mostrar onde está valendo. Exibir alcance da edição antes de salvar e revisar cada destino antes de ligar |

**Padrão de interação.** No desktop, manter o contexto na barra lateral e a ação principal no conteúdo. No celular, primeira linha com negócio e seletor, título da tarefa uma vez, lista com nome, situação e ação no mesmo bloco. Retirar a tabela larga da jornada crítica. Reservar espaço para suporte, teclado e barra de ação. Preservar Onest, contraste claro e escuro, seleção em preto ou branco, foco visível e ícones do Pazo. Erro junto ao campo, retorno à etapa anterior sem redigitar. Diálogo de ação externa identifica negócio, destino e consequência, com foco inicial em Cancelar.

## Quatro provas de produto

### 1. Salão, uma profissional e um WhatsApp

**Hoje** há oito telas de entrada contando a escolha do ramo. O Início propõe horários, ofertas, teste e conexão. A criação sugere sete serviços e o canal ainda precisa de seleção apta. **Proposta** após escolher Salão e nome, mostrar “Qual serviço vamos testar?” com Corte sugerido. Confirmar duração, preço ou avaliação, quem atende e horários em um só percurso. Sinal inicia sem cobrança até escolha explícita. Oferecer “Usar estes horários” para a primeira profissional. Sugerir um teste de preço e horário. Revisar local se presencial, conectar e ligar com número visível.

**Aceite.** Uma oferta basta. As outras seis podem esperar. Sem horário validado, a IA não promete vaga. Testar pedido de horário ocupado e um serviço sem sinal ao lado de outro com sinal. Em produção, Início passa a destacar pendências, horários e retornos.

### 2. Infoprodutor, quatro ofertas e três números

**Hoje** o modelo existe, a criação pública desse ramo e três WhatsApps simultâneos não. **Proposta** começar pela oferta A, validar o link, testar pergunta e objeção, adicionar B, C e D. Só ao conectar outro número oferecer “Usar o mesmo atendimento” ou “Escolher outras ofertas”. Exemplo no [desenho](pilotos.html#digital) e na [matriz de conexões](conexoes.md). Manter funil e atribuição por conversa.

**Aceite.** Editar o preço de B uma vez, mostrar destinos afetados, testar o mesmo contato nos três números e pausar só um. Um link de C jamais sai no número restrito a A e B. O vendedor identifica qual número está respondendo sem consultar Configurações.

### 3. Uma empreendedora, salão e loja

**Hoje** o seletor pode preservar a tela e o cartão pode levar ao Início. **Proposta** entrada genérica abre Início para gestão e Conversas para operação. Preservar destino explícito somente se existir e for permitido. Não transportar identificador de conversa, oferta, rascunho ou filtro de cliente. Ao sair com mudanças, oferecer continuar em A, salvar em A quando válido ou descartar. Reconsultar permissões e dados no destino.

**Aceite.** Abrir Serviços no salão e trocar para loja sem Serviços. Conferir título, endereço, menu, lista, ação e remetente. Voltar pelo navegador, repetir em duas abas e com respostas atrasadas. Nenhuma edição pode aparecer ou ser gravada no negócio vizinho.

### 4. Agência, dez clientes

**Hoje** a grade concentra negócios do titular. O portal delegado e o plano do titular delimitam o trabalho. **Proposta** preferir titularidade do cliente para operações que ele levará consigo. Quando a agência for titular, esclarecer cobrança e saída. Na carteira, buscar apelido e marca, mostrar nome completo, pendência, conexões ativas sobre total e consumo permitido. Ordenar primeiro o que requer ação. Comparar resultados com mesmo período e definição.

**Aceite.** Encontrar dois clientes com prefixo igual, convidar alguém para apenas um, revogar e validar que perde acesso inclusive em aba aberta. Para reaproveitar um atendimento, copiar só estrutura e textos genéricos revisados. Excluir clientes, histórico, mídias, credenciais, Pix, links, pessoas, identificadores, conexões e consentimentos. Nascer desligado. Validar com o titular a saída, exportação e cobrança antes de comercializar gestão centralizada entre contas.
