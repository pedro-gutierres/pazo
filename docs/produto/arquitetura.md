# O que o Pazo já consegue fazer

## Código atual

O registro em [verticals-registry.ts](../../src/app/verticals-registry.ts) compõe cinco motores. [business-presets.ts](../../src/shared/business-presets.ts) define sete combinações. O banco deriva a vertical principal de `preset_id`. O [pacote de ramo](../../src/shared/niche-packs.ts) pode escolher entre combinações, orientar a IA e sugerir itens. Apenas três pacotes estão liberados na criação. Ter um vocabulário ou um modelo de teste ainda não entrega uma experiência pronta.

| Conceito visível | Implementação e limite atual | Direção proposta |
|---|---|---|
| Conta | Usuário, sessões, plano, consumo e acessos. Há usuários apenas de equipe. A assinatura é do titular | Preservar a identidade e separar carteira própria de trabalho delegado |
| Negócio | `tenants`, perfil, catálogo, pessoas, contatos, conversas, permissões e subcota | Criar outro quando mudam responsabilidade, acesso ou base de clientes que precisa ficar isolada |
| Ramo | `niche_template`, respostas e pacote. Uma escolha pode mudar o modelo ao crescer | Personalizar perguntas e sugestões. Nunca autorizar ações só por texto |
| Oferta | `catalog_items`, preço em centavos, disponibilidade, foto, ordem e detalhes do domínio | Uma ficha por item. Compartilhar referências e distinguir rascunho, apto, selecionado e autorizado |
| Atendimento | Preferências comuns, seleção operacional da vertical ou qualificação por canal, simulador e ativação | Uma estratégia padrão implícita. Só exibir versões específicas ao divergir |
| Canal e conexão | WhatsApp e Instagram são canais. Cada número ou perfil tem linha em `channel_accounts` | Usar a conexão como destino da operação e manter o canal como filtro |
| Campanha | Origem da conversa, atribuição e conversão no CRM. Ver [envelope](../tracking-webhooks.md) | Manter origem desconhecida quando faltar evidência. Só dar cadastro próprio se houver gestão de campanha. Nunca escolher o remetente pela atribuição |

**Regra de produto proposta.** Duas marcas com clientes e acessos independentes pedem dois negócios. Quatro cursos do mesmo vendedor com números distintos podem compartilhar um negócio. Se a confidencialidade das ofertas impedir compartilhar conhecimento ou contatos, separar os negócios até existir isolamento comprovado nesse nível.

### Inventário por tarefa

- **Preparar.** [Criação](../../src/app/business-creation.ts) determinística, catálogo por página e importação por foto para revisão, pessoas, permissões, políticas, horários e integrações. Reconstrução de negócio vazio e crescimento permitido têm validação própria em [workspace.ts](../../src/account/workspace.ts).
- **Atender.** Entrada por WhatsApp e Instagram, conversas, pausa, retomada, envio manual, mídias, coexistência e importação do WhatsApp, mensagens apagadas no Instagram. O [motor](../../src/attendance/engine.ts) compartilha ferramentas e instruções com o teste. Casos graves, passagem a humano e perguntas ao dono têm finalidades distintas. Preservar o atendimento em caso de dúvida recuperável.
- **Concluir.** Agenda com profissionais, conflitos, bloqueios, confirmação e retorno. Loja com link de compra. Consultivo com qualificação, repasse ou reunião. Pedidos com opções, zonas, totais e andamento. Orçamentos com perguntas, anexos, propostas e aceite. Comprovante informado exige confirmação conforme a forma de cobrança.
- **Acompanhar.** Início com pendências, números, pausas e bloqueios. Funil, Follow-up, Tráfego, CAPI e webhooks dependem de capacidades e acesso. A conta acompanha uso e limites. Suporte do Pazo e administração da plataforma ficam fora do atendimento ao consumidor.
- **Integrar.** [Google Agenda](../runbooks/google-agenda.md) por pessoa ou negócio, [Mercado Pago](../runbooks/mercado-pago.md) para o negócio e Stripe para a assinatura do Pazo têm finalidades diferentes. Disponibilidade depende de ambiente e autorização. Um adaptador previsto em ADR não constitui uma oferta comercial validada.

## Mapa de lançamento proposto

| Experiência | Estado na criação | Modelo e motores | Primeiro resultado e condição de entrada |
|---|---|---|---|
| Dentista | Disponível | `agenda_services` · Agenda | Avaliação ou consulta, convênio condicional, urgência e passagem segura |
| Salão de beleza | Disponível | `agenda_services` ou `agenda_services_products` · Agenda com Loja opcional | Corte com horário. Produtos podem entrar depois |
| Estética | Disponível | `agenda_services` · Agenda | Avaliação ou procedimento, preparo e exceções por serviço |
| Infoprodutor | Hipótese, vocabulário `infoproduct` | `link_sales` · Loja | Um curso com link válido. Qualificação complexa precisa de piloto separado |
| Consultor ou mentor | Hipótese | `consultive_leads` · Consultivo com Agenda | Qualificar e encaminhar ou marcar reunião. Sessão direta cabe em Agenda |
| Prestador de serviços | Hipótese | `quotes_services` · Orçamentos | Coletar dados e fotos para cotação humana. Preço fixo com horário cabe em Agenda |
| Pizzaria | Hipótese | `orders_menu` · Pedidos | Pizza com sabores, borda, taxa e total corretos |
| Fast-food | Hipótese | `orders_menu` · Pedidos | Combo com adicionais e retirada. Usar `burger_shop` como referência, validar amplitude |
| Loja de produtos | Hipótese | `orders_retail` · Pedidos ou `link_sales` · Loja | Perguntar se fecha o pedido na conversa ou envia para o site |
| Décima vaga | Livre | Sem modelo escolhido | Abrir só diante de demanda e tarefa mal atendida |

A coluna de alternativas indica **enquadramento futuro**, não troca livre de modelo. Hoje o caminho explícito de crescimento é Agenda ganhar produtos. Alterar de volta a resposta do salão não desfaz esse crescimento. Evitar prometer reversibilidade de estrutura ao permitir mudar preferências pessoais.

**Critério de expansão proposto.** Cada novo ramo precisa demonstrar uma conversa comercial distinta, exemplos de catálogo, perguntas que alteram respostas ou ações, exceções, pendências, linguagem e testes. Pizzaria e fast-food podem compartilhar a mesma experiência de pedidos e divergir nas sugestões. Se só mudar o nome, manter uma variação de vocabulário. Reservar esforço para o segundo piloto antes de liberar todos os ramos.

**Reuso técnico.** Manter Worker, D1, domínios donos das gravações, registro, contratos puros e composição em `src/app`. Derivar do pacote condições e textos. Derivar do modelo páginas, jornada e capacidades. Derivar da sessão permissões. A interface combina os três e o servidor repete as validações. Manter componentes Preact e editores por tipo de operação. Evitar um editor universal de formulários, uma tabela por perfil ou uma cópia da tela por ramo.

## Entrada e permissões verificadas no código

O [cadastro público](../../src/client/auth/register.tsx) já tem três etapas, e-mail, código e senha. O [acesso inicial](../../src/account/team-access.ts) leva quem tem um único negócio próprio direto a ele. Quem tem vários chega à conta. No portal de equipe, o membro entra em Conversas do primeiro negócio acessível quando disponível. Outros papéis do portal passam pela visão da conta. Preservar login direto de contas existentes.

| Papel ou vínculo | Alcance de hoje | Consequência para o desenho |
|---|---|---|
| Titular | No portal principal só acessa os próprios negócios. Gestão e cobrança, esta fora do portal delegado | Mostrar plano e concessão de acessos na conta. Crescimento e reconstrução têm verificações de titularidade próprias |
| Administrador convidado | Gestão dos negócios liberados no portal da equipe, sem gestão do plano | Oferecer configuração e revisão da IA. Não prometer que pode mudar a estrutura ou administrar toda a conta |
| Atendente | Operação conforme modelo e escopo. Pode avançar pedido ou agir em orçamento. Gravar zonas e preferências de atendimento exige gestão | Gerar resumo do convite a partir das capacidades reais. Separar alterar um pedido de definir como pedidos são aceitos |
| Pessoa do negócio | Recurso de agenda ou destinatário de repasse, com vínculo de usuário opcional | Mostrar serviço, escala e disponibilidade separados do convite |
| Administração da plataforma | Caminho reservado fora da sessão operacional comum | Não confundir com gestor de cliente |

[Autenticação e seleção](../../src/account/api-auth.ts) verificam sessão, versão, conta ativa, portal e acesso revogado. A escolha por cabeçalho, endereço ou sessão apenas identifica o negócio. [Autorização](../../src/app/workspace-session.ts) revalida atividade e papel. O portal de equipe limita a busca aos negócios do titular daquela equipe. Ver também [Pedidos](../../src/routes/orders-routes.ts), [Orçamentos](../../src/routes/quotes-routes.ts) e [Equipe](../../src/routes/team-routes.ts). Uma carteira que agregue clientes de titulares independentes exigiria outro desenho de autorização e agregação.

**Ponto de recuperação.** [emptyWorkspaceSql](../../src/account/workspaces-repo.ts) exige ausência de qualquer item, conta de canal ou conversa para reconstruir. As sugestões são itens de verdade, inclusive incompletas. Assim, o próprio pacote pode impedir que o dono refaça a escolha logo após criar. Permitir voltar e revisar antes de criar. Se for preciso corrigir depois, distinguir uma sugestão intocada de uma oferta editada antes de propor qualquer remoção. Não relaxar o critério apagando dados.
