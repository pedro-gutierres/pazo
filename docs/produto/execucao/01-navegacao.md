# Lote 01 — Onde estou, o que posso fazer e para quem

## 01.1 Entrada e estrutura fixa

Editar `src/account/{api-auth,team-access}.ts`, `src/shared/dashboard-navigation.ts`, `src/client/core/{router,workspaces,navigation,fetch,state,workspace-permissions}.ts`, `src/client/core/{sidebar,workspace-selector,dashboard-header}.tsx` e `src/client/dashboard/shell.tsx` nos pontos afetados. Caminhos com chaves indicam arquivos distintos.

- Preservar cadastro em três passos e login existente. No principal, um negócio próprio ativo abre direto. Zero ou vários abrem Meus negócios. Sem negócio, destacar “Criar meu negócio”. Em convite ou portal delegado, respeitar a sessão daquele portal. Nunca misturar dados do principal com os da equipe.
- Fora do negócio, manter barra superior, sem lateral. Ordem Meus negócios, Acessos, Plano e Conta, respeitando permissões. Novo negócio mantém endereço próprio. Dentro do negócio, “Meus negócios” volta à carteira do contexto atual. Nome e seletor logo abaixo. Com um único negócio, nome visível sem seta de troca.
- Extrair função pura de destino em `dashboard-navigation.ts`. Entrada com negócio e sem destino usa `#inicio` para gestão, `#conversas` para membro. Troca pelo seletor é entrada genérica. Remover uso implícito de `lastNavHash` na troca. Atalho explícito de pendência preserva apenas aba e seção autorizadas do destino. A permissão final é verificada depois de obter o acesso do novo negócio. Sem capacidade, cair na entrada daquele negócio. Sem acesso ao negócio, retornar ao portal permitido sem abrir outro cliente automaticamente.
- Manter as URLs, hashes, IDs e ações do guia. Não transportar ID de conversa, item, pessoa, conexão, paginação ou busca na troca. Abrir por URL em navegação completa, sem trocar o contexto global no meio de uma edição.

### Menu final de gestão

Derivar de `business-presets.ts`, `sidebar-items.ts` e vocabulário. Não criar um array por ramo. Usar a ordem abaixo. Crescimento mostra só ferramentas ligadas e autorizadas. Rodapé sempre Conexões e Configurações para gestores. Não repetir uma aba em duas zonas.

| Modelo | Dia a dia | Do negócio | Crescimento possível |
|---|---|---|---|
| Agenda | Início, Agenda, Conversas | Serviços, Equipe, Atendimento | Follow-up, Funil, Tráfego |
| Agenda com produtos | Início, Agenda, Conversas | Serviços, Produtos, Equipe, Atendimento | Follow-up, Funil, Tráfego |
| Cardápio | Início, Pedidos, Conversas | Cardápio, Equipe, Atendimento | Follow-up, Tráfego |
| Varejo | Início, Pedidos, Conversas | Produtos, Equipe, Atendimento | Follow-up, Tráfego |
| Venda por link | Início, Conversas | Produtos, Equipe se houver equipe, Atendimento | Funil, Follow-up, Tráfego |
| Consultivo | Início, Funil, Agenda, Conversas | Serviços, Equipe, Atendimento | Follow-up, Tráfego |
| Orçamentos | Início, Orçamentos, Conversas | Serviços, Equipe, Atendimento | Follow-up, Funil, Tráfego |

Usar Consultas quando o vocabulário for odontológico. Corrigir fallback da página `products` do varejo sem nicho. Ele hoje pode virar Cardápio. No Consultivo sem termo específico, dar preferência a Serviços para a página `services`. Preservar nomes específicos de negócios existentes. Com venda por link solo, oferecer “Adicionar pessoa” dentro de Configurações usando a mesma ficha de Equipe. Exibir o item da lateral após inclusão. Operadores veem somente ações diárias autorizadas e Funil quando habilitado.

## 01.2 Carteira e troca

Em `src/client/overview/overview-{page,screen}` e `src/app/overview*.ts`, preservar dados autorizados e período da cota. Até três negócios, cartões. A partir de quatro, lista compacta. Se o total exceder a página, pesquisa e ordenação acontecem antes da paginação no servidor. Reutilizar os componentes de lista parcial. Evitar uma consulta por negócio.

1. Cabeçalho com “Meus negócios” e “Novo negócio” quando permitido. Mostrar consumo e período apenas a quem pode vê-los. Se o limite tiver sido alcançado, informar antes do formulário e levar ao Plano quando permitido. O servidor continua validando o limite atomicamente na criação.
2. Busca sem distinção de caixa e acentos por apelido e nome público. Filtros “Todos”, “Precisam de atenção”, “Em preparação”, “Atendendo” e “Pausados”. Prioridade de ordenação — caso grave ou falha de conexão, demais pendências, preparação, demais negócios. Desempate por nome e identificador. Exibir contagem filtrada e ação “Limpar busca” se não houver resultado.
3. Cada linha mostra apelido completo, nome público se diferente, identificador curto estável baseado no slug quando houver homônimos, situação e uma ação principal. Pós-lote 09 mostrar “2 de 3 com IA ligada” e estado de falha separado. Sem conexão, usar linguagem de preparação. Sem acesso a métricas, omitir o bloco. Não mostrar zeros fictícios.
4. Ação do nome abre destino genérico. Ação de pendência abre correção no cliente identificado. Mover “Editar limite” para ações secundárias, mantendo a permissão do titular e nome completo no diálogo. Com dez clientes, nenhuma informação essencial deve depender de passar o mouse.
5. Em `workspace-selector.tsx`, aplicar o mesmo padrão de identificação e busca a partir de quatro. Indicar selecionado por texto acessível e ícone. Escape fecha, foco retorna ao acionador. Ao reduzir para um negócio remover apenas o controle de troca.

## 01.3 Edições, troca e abas simultâneas

Criar `src/client/core/pending-edits.ts`. Cada controlador com edição registra ao montar e remove ao desmontar uma entrada com chave de tela, identificador do negócio capturado ao abrir, `dirty`, `saving`, validação, função assíncrona de salvar e descarte. Usar sinais e callbacks. Começar em Configurações, ficha de oferta, pessoa, Atendimento, regras e convite. Incluir criação e editor de automação nos lotes respectivos.

- Antes de trocar de negócio, sair para a conta ou abandonar edição que seria destruída, se houver mudança perguntar “Sair de Studio Bela sem salvar?”. Mostrar “Continuar aqui”, “Descartar e sair” e “Salvar e sair” quando a ficha for válida e houver permissão. Identificar a seção. Com várias edições, resolver uma de cada vez, na ordem em que foram abertas. Só navegar após todas resolvidas. Não enviar mensagens, convites ou ativações como parte de salvar rascunho.
- Durante gravação, aguardar resultado antes de navegar. Falha ou conflito mantém dados e foco no primeiro erro. Em fechar aba ou recarregar usar proteção de saída do navegador apenas com edição pendente quando suportada. Não gravar rascunho sensível em armazenamento persistente. Ao sair da sessão limpar memória.
- Cada requisição captura negócio e revisão de tela. Ignorar resposta se chave ou revisão mudou. Cancelar leituras antigas quando possível, interromper polling da tela ao sair. Revalidar páginas restauradas pelo histórico antes de aceitar ações. Não confiar na última seleção da sessão para uma escrita. Usar cabeçalho explícito do negócio já capturado e validar no servidor. Não compartilhar seleção mutável entre abas.
- Implementar confirmação com utilitários existentes e diálogo Preact para três escolhas. Operações irreversíveis não se repetem em duplo toque. Abrir detalhes de um item de outra aba no mesmo negócio preserva o retorno à origem com estado validado.

## 01.4 Papéis e convites

Revisar `src/client/team/{team-screen.tsx,team-page.ts,team-directory.tsx}`, `src/client/auth/invite.tsx`, `src/account/team*.ts` e `src/routes/team-routes.ts`.

| Ação | Titular | Administrador delegado | Atendente |
|---|---|---|---|
| Operar Conversas e tarefas do modelo | Sim | No escopo | No escopo |
| Gerir agenda de profissionais, catálogo, atendimento, conexões e ferramentas | Sim | No escopo, respeitar bloqueios específicos | Não |
| Alterar plano, subcotas, equipe da conta | No portal principal | Não | Não |
| Reconstruir, expandir ou encerrar negócio | Titular conforme validações existentes | Não | Não |

Manter controles específicos de cada rota. Não ampliar acesso só porque o menu mostra uma página. Em especial, operar agendamentos difere de editar profissionais. Preservar suporte e administração isolados do painel comercial.

- Novo convite inicia em `member`, `all_workspaces=false`, sem seleção na conta. Ao vir de um negócio autorizado, pré-selecionar só aquele negócio. A ação que abrange todos, inclusive futuros, exige seleção deliberada e confirmação com consequência. Não alterar alcance de vínculos existentes ao abrir a tela.
- No servidor exigir booleano explícito, lista não vazia e sem duplicidade quando limitado, IDs do titular e lista vazia quando global. Revalidar papel, portal, revogação, expiração e escopo no aceite e em alterações. Preservar limites e proteção já aplicados pelo servidor. Convites antigos conservam a autorização efetivamente concedida.
- Gerar resumo por negócio a partir do modelo, recursos ligados e papel. Exibir no formulário, revisão e aceite. Para Pedidos incluir “Atualizar pedidos”, para Orçamentos “Responder orçamentos”, para Agenda “Gerenciar horários” quando aplicável. Em negócio de terceiro nunca antecipar dados além dos autorizados pelo convite. Não listar roteiros internos ou credenciais.
- Confirmar revogação pelo nome e alcance. Se uma aba perder autorização, interromper carregamento e ações sobre o cliente, remover conteúdo em memória e retornar ao acesso permitido. Distinguir acesso revogado de indisponibilidade transitória.

## 01.5 Regras visuais para todas as entregas

Usar Onest local, tokens existentes, `src/client/components/` e SVG de `src/shared/icons.ts`. Seguir os breakpoints já usados na moldura. Nenhuma biblioteca nova. O modo escuro acompanha os tokens. Estado não depende só de cor.

- Desktop com lateral aberta — nome do negócio no seletor, um título por página, uma ação primária por tarefa. Formulários de leitura em coluna de até 760 px, listas usam o espaço disponível. Não duplicar título no cabeçalho e no conteúdo. Manter título semântico acessível.
- Celular com lateral recolhida — primeira linha com menu e negócio, ações globais já existentes, título da página uma única vez abaixo. Nomes podem quebrar em duas linhas, oferecer identificação completa no seletor. Linhas de tabela viram blocos de nome, situação e ação em ordem de leitura. Alvos de toque de pelo menos 44 px nas ações principais. Evitar esconder situação em rolagem lateral.
- Barra inferior de formulário reserva espaço equivalente no conteúdo, inclui área segura e não sobrepõe suporte. Diálogo longo ocupa a tela estreita, escrola no corpo e mantém voltar e confirmar acessíveis. Teclado não pode ocultar campo com foco. Preservar rótulos, ajuda, erro associado, foco visível, retorno ao acionador e atributos usados pelos testes.
- Todos os carregamentos distinguem vazio, sem permissão, falha e sucesso. Não mostrar dados do cliente anterior enquanto carrega. Repetir apenas leituras seguras automaticamente. Em falha de escrita, manter edição. Em resultado incerto, consultar o estado antes de repetir.
