# Lotes 05, 09 e 10 — Atendimento e experiências por ramo

## 05.1 Hierarquia da tela

Preservar `#atendimento`, “Testar como cliente”, “Ativar IA”, “Conversas”, “Enviar”, “Conexões”, fluxos de login Meta e “Tráfego → Avançado → Mandar um teste”. Manter a entrada e os identificadores de automação. Alterar `src/client/attendance/attendance-*`, `src/client/onboarding/onboarding-page.ts`, controlador de regras e `src/client/simulation/`. Localizar os pontos em que o painel carrega dados antes de mover componentes. Não desmontar campos ainda em edição ao trocar a aba interna.

**Cabeçalho** com negócio, título, situação e Testar como cliente. Com uma estratégia, omitir seletor e nome técnico. Com várias, mostrar o nome ativo e “Trocar atendimento”. Ao entrar por uma conexão, selecionar o atendimento vinculado. Ao entrar genericamente, abrir o padrão. No celular manter três abas curtas, com foco por teclado e estado selecionado. Primeira visita sem oferta abre Ofertas, exceto Consultivo que abre Como atender. Se a entrada veio de uma pendência, abrir o destino solicitado.

| Aba | Conteúdo na ordem de leitura | Escrita e alcance |
|---|---|---|
| Como atender | Apresentação com link para Identidade. Tom, tempo para responder, áudio se disponível. Perguntas frequentes e objeções. Quando chamar alguém. Orientações avançadas recolhidas | Preferências do negócio com indicação “Vale para todos os atendimentos”. No Consultivo acrescentar qualificação e destino da conversa no editor existente |
| Ofertas | Selecionadas primeiro, outras elegíveis, incompletas com motivo e ação. Link para editar item no catálogo. Permissão de agir fora da seleção em Mais opções | Seleção da estratégia atual. Preço, duração, pagamento e link só na ficha do item |
| Onde atende | Conexões com número ou perfil, vínculo atual, saúde, estado da IA, ação. Depois “Adicionar conexão” | Revisar, ligar, pausar ou trocar vínculo daquela conexão. Autorização externa em Conexões |

**Variações.** Pedidos substitui a seleção genérica por acesso ao Cardápio ou Produtos e ao componente existente de entrega, retirada, encomendas e pagamentos. Orçamentos mostra serviços, perguntas, validade e sinal. Consultivo mantém o editor de qualificação e ofertas referenciadas pela regra. Não oferecer ação de selecionar itens que o contrato da vertical não admite. Em negócio composto mostrar serviços e produtos separadamente, com indicação de recurso adicional. Não obrigar a preencher a página opcional para testar a principal.

### Regras de comportamento

1. Usar `attendance/settings` para os campos comuns. Manter o comportamento atual de `attendanceBehavior` na migração. Se um campo geral está definido, ele prevalece na resolução do comportamento anterior. Não inverter precedência silenciosamente. Retirar edição duplicada de tom e espera do editor consultivo e mostrar resumo com origem.
2. No lote 07, permitir personalização explícita de tom, espera e orientação por atendimento. O padrão é herdar. Só criar exceção ao acionar “Usar outro neste atendimento”. Resolver cada chave pela ordem exceção explícita, valor comum, valor de regra existente quando aplicável e padrão do motor. Ausente herda, zero e falso explícitos valem. “Voltar ao padrão” remove a chave. Para regras existentes com valor próprio sem geral, preservar a semântica até conversão verificada. Não duplicar editor de FAQ ou de política de segurança.
3. Na edição compartilhada, listar antes de gravar quem será afetado, incluindo números pausados. Botão com ação específica, por exemplo “Salvar para os dois números”. Alteração cosmética sem mudança efetiva não pausa. Com impacto operacional aplicar o lote 07. Nunca ligar algo como efeito de salvar.
4. Na permissão adicional, mostrar a tarefa concreta “Pode vender outros produtos se o cliente pedir?” ou equivalente de reserva. Inicializar desligada em novas seleções. Nunca inferir autorização a partir do texto de instrução. Manter catálogo informativo completo, priorizar o selecionado, bloquear ferramenta e entrega de link indevido no servidor. Não exibir link de compra em contexto informativo de produto restrito.
5. Para pendências do negócio usar a origem correta. Dúvida comum gera pendência ao dono, pedido de pessoa permite transferência e caso grave preserva pausa e aviso. Nenhum novo aviso real nos testes.

### Testar como cliente

Abrir painel lateral no desktop e página de diálogo no celular. Mostrar negócio e atendimento. Com uma conexão, identificá-la. Com várias, seletor restrito às vinculadas, com nome de canal e final ou perfil. Permitir teste antes de conectar por canal simulado. Trocar contexto abre conversa de teste limpa com confirmação se houver histórico. Identificar rascunho sem salvar. Rascunho de regra consultiva mantém validação própria. Não misturar valores recém-editados e salvos. Oferecer salvar antes do teste quando não houver suporte a rascunho.

Usar mesma resolução de configurações, catálogo, permissões e ferramentas de produção. Em testes automatizados, respostas e provedores externos são dublês. Nenhum efeito de reserva, envio, pedido, compra, follow-up ou conversão real. Preservar limites, consumo e idempotência do simulador. O marco de primeira simulação continua do negócio e não autoriza ativação futura.

## 05.2 Infoprodutor

Adicionar `infoproduct` em `src/shared/niche-pack-contract.ts` e pacote de dados em `niche-packs.ts`. Reutilizar a definição existente de Loja e `link_sales`. Não cadastrar curso fictício. Sugestões são modelos de preenchimento com nome editável e todos os dados comerciais em branco. Padrão digital. Não sugerir endereço, expediente físico, estacionamento, entrega, profissional ou sinal.

1. Novo negócio → Infoprodutor → nome público → Início. Próximo passo “Qual produto vamos vender?”.
2. Abrir Produtos com ficha digital. Ordem — nome, descrição do que inclui, preço conforme contrato, link de compra obrigatório, orientações de acesso e dúvidas frequentes em opções adicionais. Usar o contrato atual do catálogo. Não criar colunas para informações que já cabem em descrição e orientações. Não presumir garantia, desconto, prazo, disponibilidade ou resultado.
3. Validar link conforme contrato do servidor, impedir protocolos não autorizados e respeitar o formato de URL previsto. Um item sem link nunca pode ser vendido. Se o contrato permitir gravar incompleto, mostrar pendência. Revisar valor e destino sem navegar automaticamente.
4. Selecionar a primeira oferta com ação explícita. Abrir teste “O que está incluído e como faço para comprar?”. Repetir com objeção de preço, oferta indisponível, pedido de outro produto e dúvida sem resposta. Em dúvida de acesso, coletar só dados necessários, evitar pedir senha, encaminhar quando necessário.
5. Antes da expansão, operar com um WhatsApp e um Instagram compartilhando a oferta. No lote 09, validar três números com conjuntos distintos. Início mostra novos contatos e vendas confirmadas conforme métricas existentes. Um link enviado não é conversão.

## 09.1 Interface final para várias conexões

Em `src/client/channels/`, preservar as telas de autorização já existentes. Adicionar listagem agrupada por WhatsApp e Instagram com uma linha por conexão. Exibir nome ou perfil, número reconhecível, conexão saudável ou requer atenção, atendimento atribuído e IA ligada ou pausada. Um canal vazio conserva o caminho direto de conexão do guia. Mover digitação e confirmação de leitura para opções do número compatível. Não repetir seleção de ofertas em Conexões.

- “Adicionar WhatsApp” ou “Adicionar Instagram” usa a autorização existente sem escolher uma conta anterior para substituir. Após sucesso, com um só atendimento válido, sugeri-lo. Com vários, exigir escolha. Novo vínculo sempre inicia desligado. Sem atendimento pronto, permitir concluir a conexão e apontar a correção.
- Na primeira divergência exibir “Usar o mesmo atendimento” e “Criar outro”. Criar outro sugere nome editável. Permitir começar vazio ou copiar a seleção atual e as exceções permitidas no mesmo negócio. Cópia usa IDs de ofertas, não duplica catálogo, não copia conversas, credenciais ou ativações. Em Pedidos e Orçamentos exibir apenas vínculo à operação comum.
- “Trocar atendimento” mostra conexão, origem, destino e impacto. Se estiver ligada, pausar aquela conta no mesmo lote da troca. Exigir nova revisão para ligar. Impedir excluir padrão, vínculo usado ou estratégia com revisão pendente em outra aba sem conferir versão. Só permitir arquivar estratégia desvinculada. Manter dados históricos.
- “Reconectar” exige mesma identidade externa. Se retornar outra, interromper a substituição e explicar como adicioná-la separadamente. “Desconectar” identifica negócio e conta e explica que a conversa deixará a lista ativa. Não apagar histórico. Uma conta com erro continua identificável para reparo.
- Em Conversas manter abas por canal. Adicionar filtro “Todas” e escolhas por conexão quando houver mais de uma autorizada. Em cada linha e cabeçalho mostrar remetente. Compositor usa a conversa aberta, sem seletor de remetente que permita enviar por outra. Preservar pausa humana, retomada, mídia e estado de mensagem apagada. Em Funil e Tráfego identificar também a origem. Em Mandar um teste, primeiro canal, depois conexão quando necessário, depois conversa compatível, mantendo caminho atual quando só há uma.
- Em Início distinguir “Pausar esta conexão” de “Pausar todas”. Uma ação individual nunca chama operação coletiva. Para pausar todas, mostrar contagem e lista e executar o lote coletivo do servidor. Sem botão global de ligar.

## 10.1 Pacotes de ramo

Manter `niche_template` compatível com o modelo. Usar `ReadyNicheId` para a escolha de criação e um mapeamento declarativo do par ramo e resultado para modelo e vocabulário. Para Loja usar `neighborhood_store` em Pedidos e `online_store` em venda por link. Resolver o mesmo pacote visual pelas duas combinações, sem décimo cartão duplicado. Para Prestador, adicionar vocabulário genérico `service_provider` em Orçamentos e permiti-lo no contrato de modelo e validar a combinação na camada de aplicação. Não usar assistência técnica como nome para toda profissão.

Cada pacote declara nome, resultado, ícone já disponível, modelos possíveis, perguntas por momento, sugestões compatíveis com o formulário, seções, fatos, instruções, casos de transferência, indicadores e conversas de teste. Adaptar o tipo de sugestão para distinguir serviço, produto, item de pedido e serviço sob orçamento. Separar a lista em arquivos de dados com nomes únicos se necessário para a catraca. O núcleo não importa verticais. Não criar roteador, página ou componente exclusivo de um ramo quando o que muda são dados.

| Cartão | Chave de ramo e modelo inicial | Campos condicionais e destino | Prova mínima |
|---|---|---|---|
| Dentista | `dentist`, Agenda | Convênio e lista só se aceita. Encaixe em Agenda. Responsável e CRO em Equipe. Primeira consulta vinculada à avaliação ou tratamento | Convênio desconhecido, avaliação gratuita ou paga, dor grave e transferência |
| Salão de beleza | `salon`, Agenda | Sem hora marcada em Agenda. Sinal por serviço. Vender produtos pelo crescimento permitido | Corte sem sinal, escova com sinal, pedido de produto, reação grave |
| Estética | `aesthetics`, Agenda | Injetáveis filtra sugestões. Avaliação antes do procedimento e pacotes só se aplicáveis. Não inventar controle de sessões | Avaliação obrigatória, pacote confirmado e complicação |
| Infoprodutor | `infoproduct`, Loja | Link e orientações da ficha digital | Compra, objeção, link de oferta fora da seleção |
| Consultor ou mentor | `consulting`, Consultivo com Agenda | Qualificação, repasse ou reunião. Exigir escala só se marcar | Qualificado, ainda sem dados, chamada com profissional indisponível |
| Prestador de serviços | `service_provider`, Orçamentos | Perguntas por serviço, fotos opcionais, condições e sinal de orçamento quando houver | Coletar dados, receber foto e encaminhar cotação sem inventar valor |
| Pizzaria | `pizzeria`, Pedidos por cardápio | Tamanhos, sabores, meio a meio, bordas, adicionais e taxa por zona | Pizza dividida, total com taxa e área não atendida |
| Fast-food | `burger_shop`, Pedidos por cardápio | Combos, grupos com mínimo e máximo, opcionais e retirada | Adicional pago, quantidade inválida e retirada sem taxa |
| Loja de produtos | `neighborhood_store` como chave do cartão, modelo por resposta | “Como o cliente conclui a compra?” com “Faz o pedido aqui” ou “Vai para o site”. Exibir entrega apenas quando aplicável | Mesmo produto com pedido na conversa versus link, sem misturar tarefas |

Para a primeira versão, Consultor qualifica e Prestador orça. Não abrir escolhas extras de agenda direta nesses dois cartões. Usar os contratos atuais para preço sob avaliação e orçamento. Não prometer que a IA define o preço final de orçamento. No pacote de loja, resposta obrigatória `checkout_mode` com `conversation` ou `website`, usada só na criação e revisão, sem chave solta que permita mudar livremente o modelo depois.

Liberar na ordem Consultor, Prestador, Pizzaria, Fast-food e Loja. Um pacote entra em `READY_NICHE_IDS` no mesmo lote em que todos os seus testes passam. Um modelo sem pacote completo permanece acessível aos negócios existentes. O décimo espaço fica ausente da interface.

## 10.2 Carteira operacional

Depois das conexões, completar a lista do lote 01 com indicadores agregados e autorização verificada. Cenário de dez clientes, duas marcas de prefixo igual, um canal caído, um negócio parcialmente ativo, um sem oferta e um atendente com acesso a um cliente. Garantir ordenação correta e identificação no celular. Mostrar proprietário e portal quando disponíveis e autorizados. Não construir visão agregada de titulares alheios. Reutilização nesta entrega ocorre pelos pacotes e sugestões, nunca pela cópia indiscriminada de uma operação real.
