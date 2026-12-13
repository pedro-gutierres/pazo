# O que apareceu no navegador

**Método.** Chromium local, 1366 × 768 e 390 × 844 em pixels CSS, cliente compilado do repositório, requisições interceptadas para o Worker real em Node com `tests/helpers/d1-mock.ts`, schema consolidado em memória e sessão fictícia de titular. Sem credenciais externas. A tela estreita testa layout responsivo em Chromium, não teclado virtual, toque físico ou Safari. Sem login real, provedor de IA, autorização Meta, envio, cobrança ou medição com participantes.

A planilha “Pazo-UX” lista 86 fontes TSX e 246 ocorrências. São ocorrências de código, inclusive condicionais. As 12 prioridades orientaram a verificação. Não são 246 perguntas nem uma contagem de interações. As referências da planilha acompanham a branch. Para repetir este diagnóstico, usar a revisão indicada no [índice](README.md).

## Observado em desktop

1. Com Free, a criação pelo servidor do segundo negócio retornou limite de um. Para comparar operações usei oferta Ultra fictícia. Criei um salão solo pelo serviço de ramo e uma operação de links pelo serviço de modelos. As demais operações sem pacote foram montadas pelo servidor.
2. Abri Novo negócio no painel e escolhi Salão, três vezes Não, Studio Bella, Com equipe, endereço vazio e horários sugeridos. [Horários](evidencias/horas.png) traz cinco dias de 8h às 18h, quatro seletores por dia ativo. Poucos cliques para aceitar o padrão, muito trabalho potencial para alterá-lo. Não havia confirmação de que esses horários estavam disponíveis para reservas.
3. Começar abriu Início. Em [Configurações após a criação](evidencias/apos.png), vi “Com o meu nome”, “Seu nome” vazio e exigência de descrição. O nome informado já estava em Nome no painel. A leitura local do perfil confirmou nome comercial, dias e respostas, sem escolha persistida de equipe. A origem é detalhada na [matriz](campos.md).
4. No outro salão, Serviços listou sete sugestões incompletas. [Atendimento](evidencias/atender1366.png) disse “Adicione itens ao catálogo para escolher aqui”. O filtro de elegibilidade oculta todos. A ação mais útil seria “Complete um dos 7 serviços”, levando à primeira ficha. As abas de canal ficam acima de campos compartilhados e há botões diferentes para salvar canal e ofertas. A hierarquia sugere um alcance mais estreito que o real.
5. Em Configurações de Studio Bela digitei um endereço sem salvar. Escolhi Bela Cursos pelo seletor. Mudou o negócio e permaneceu `#workspace-settings`. Ao reabrir o primeiro endereço, o campo voltou vazio. Sem escolha explícita de preservar o rascunho. Isso demonstra perda da edição local, sem evidência de gravação no outro negócio.
6. Abri Configurações nos sete modelos sem personalização adicional. Mesmo em venda por link vi Entrega e retirada, Endereço e Como chegar. No varejo sem ramo, o menu disse Cardápio embora o modelo use a página de produtos. Repetir com vocabulário de loja antes de generalizar. O Consultivo mostrou Funil e Agenda.
7. Em [Meus negócios com dez operações](evidencias/dez.png), duas duplas de nomes com prefixos iguais ficaram visualmente indistinguíveis. A grade em três colunas repete “Falta pouco” e “Continuar de onde parei”. A última linha começa perto do limite da tela. Os links de continuação nesses negócios incompletos apontaram para Início. Isso testa densidade e diferenciação, não a administração de dez titulares independentes.

## Observado em tela estreita

| [Início](evidencias/inicio390.png) | [Serviços](evidencias/serv390.png) | [Atendimento](evidencias/atender390.png) | [Configurações](evidencias/config390.png) |
|---|---|---|---|
| ![Quatro próximos passos](evidencias/inicio390.png) | ![Coluna de situação fora do recorte](evidencias/serv390.png) | ![Requisitos por canal](evidencias/atender390.png) | ![Identidade e barra de salvamento](evidencias/config390.png) |

- Com o menu fechado, a identificação do negócio cede lugar ao título duplicado. Em Serviços há uma terceira ocorrência. O documento cabe em 390 px, mas a coluna de situação da tabela fica fora do recorte inicial. A rolagem horizontal interna não resolve a descoberta.
- Testar como cliente é fácil de localizar. Em Atendimento, as pendências vêm antes das ofertas. O suporte flutuante alcança o canto do botão de salvar. Em Configurações a barra inferior compete com o texto da descrição. Não foi comprovado bloqueio de clique.
- Preservar o destaque da próxima ação em Início. Rever quebras que alternam botões na lateral e abaixo. O último cartão leva ao WhatsApp mesmo para quem pretende começar pelo Instagram.

**Falta verificar** com teclado, leitor de tela, zoom de 200%, modo escuro, largura de 320 px, aparelho físico, nomes semelhantes, equipe convidada, canais em estados mistos e dados de operação preenchidos. Confirmar foco após voltar, erro e fechamento de diálogo. Não inferir tempo, contraste aprovado ou taxa de erro das capturas.

## Cobertura da planilha e componentes

Conferência local das abas Controles e Fontes TSX — a soma das ocorrências coincide com as 246 linhas. Todos os 86 arquivos existem e as referências numeradas cabem nos respectivos arquivos. Isso não garante que cada rótulo extraído seja o rótulo apresentado. Dos 101 arquivos TSX de `src/client`, os 15 restantes são as peças comuns de `components/`. A contagem exclui, por construção, perguntas do pacote em TypeScript.

| Área da planilha | Ocorrências | Revisão recomendada |
|---|---|---|
| Verticais | 47 | Separar executar um pedido de configurar opções e entrega |
| Negócio | 38 | Validar cada seção pelo que ela muda |
| Agenda | 31 | Reaproveitar horários e identidade sem sobrescrever exceções |
| Regras | 22 | Mostrar preferências efetivas e onde são alteradas |
| CRM | 21 | Identificar origem e resultado da conversa |
| Catálogo | 20 | Mostrar pendência do item e onde já está em uso |
| Atendimento | 19 | Separar dados compartilhados de ativação por destino |
| Demais áreas | 48 | Incluir perguntas dinâmicas, convites e estados de erro na homologação |

Reaproveitar [TextField](../../src/client/components/field.tsx) para relacionar rótulo, dica e erro. O [Switch](../../src/client/components/switch.tsx) já expõe estado acessível e serve a mudanças imediatas simples. Para uma ativação com revisão, manter ação verbal e confirmação. Usar os estados vazios para distinguir ausência de itens de ausência de itens elegíveis. Reutilizar o editor de horários existente e acrescentar reaplicação por dia antes de inventar outro calendário.

A [barra lateral](../../src/client/core/sidebar.tsx) tenta preservar a última seção. Só quando não recebe destino o [seletor](../../src/client/core/workspaces.ts) usa Atendimento para gestão e Conversas para membro. O [roteador](../../src/client/core/router.ts) prefere Início para gestão. A afirmação de que toda troca abre Atendimento não se confirmou.

O desenho proposto também foi percorrido em Chromium nas larguras de 320, 390 e 1366 px, incluindo as duas escolhas de negócio, teste do corte, revisão, ativação fictícia, ofertas compartilhadas e teste da mentoria. Não houve transbordamento horizontal da página nesse percurso. O roteiro de 320 px das telas reais permanece pendente.
