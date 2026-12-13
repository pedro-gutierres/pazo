# Provas de aceite do plano

Estes são casos a implementar e executar. Não são resultados da auditoria. Cada ID pode exigir mais de um teste. Incluir o ID no nome do teste principal para localizar a cobertura. Usar testes de domínio, integração com D1 em memória e fluxo de tela conforme o risco. Sem chamadas a serviços externos. Não usar um snapshot de HTML como única prova de comportamento.

## Dados de referência

- **Conta A** com titular Bia e oferta efetiva de teste capaz de incluir dez negócios. **Conta B** de outro titular, com negócio de nome semelhante. Criar administrador delegado em dois negócios de A, atendente em um e usuário revogado. Usar sessões distintas do portal principal e de equipe. Dados sintéticos, sem importar cadastros locais preexistentes.
- **Studio Bela** com Bia, agenda de segunda a sexta das 9h às 18h, pausa das 12h às 13h, sexta às 14h ocupada e 16h livre em data futura fixa. Corte R$ 80, 60 minutos, sem sinal. Escova R$ 100, 45 minutos, sinal de 30%. Um WhatsApp final 2040. **Studio Bella** com outra identidade, duas pessoas e política diferente.
- **Bela Cursos** com A Curso inicial, B Oficina, C Mentoria e D Especialização. URLs distintas em domínio reservado de teste. Perfil Formação autoriza A e B nos finais 1101 e 1102. Perfil Avançado autoriza B, C e D no 1103. 1102 inicia pausado. Permissão de agir fora da seleção desligada. 1101 e 1102 pertencem à mesma WABA fictícia, 1103 a outra. Duas contas Instagram distintas. Mesmo cliente externo em mais de uma conversa. Adicionar um caso com permissão extra ligada.
- **Carteira de dez** com os três anteriores e sete negócios fictícios dos modelos disponíveis. Pelo menos dois nomes com prefixo longo idêntico, estados de preparo, falha, pausa e operação parcial. Separar cenário de uma única conta Free e limite do segundo negócio.
- Horário fixo nos testes sensíveis a data. Usar `tests/helpers/{d1-mock,workspace-create,tenant-access,people-fixtures,catalog-fixtures,whatsapp-fixtures,integration-fetch,preact-dom,panel-scripts}.ts`. Estender helpers quando necessário. O cenário de aceitação da criação entra pela UI e contrato real, sem pular a validação com fixture.

## Lotes 00 e 01

| ID | Ação e resultado verificável |
|---|---|
| T00 | Executar a base e confirmar banco local isolado. Reproduzir sugestão inelegível, perda de rascunho, escolha de equipe sem efeito e destino do seletor. Registrar asserções do comportamento desejado antes de corrigir. Não congelar defeitos como requisitos |
| T01 | Entrar com zero, um, dois e dez negócios. Abrir por cartão, seletor, atalho de pendência e URL. Gestão entra em Início, membro em Conversas no negócio permitido. Aba incompatível cai na entrada segura. Outro portal não ganha acesso por URL |
| T02 | Editar endereço de A e tentar trocar para B. Exercitar continuar, descartar, salvar, salvar com erro, conflito, clique duplo e resposta tardia. B jamais mostra dados de A. Voltar e avançar pelo histórico e repetir com duas abas |
| T03 | Abrir convite novo pelo painel e pelo negócio. Sem acesso global pré-marcado. Tentar escopo vazio, estrangeiro e futuro. Aceitar convite válido e revogar com aba aberta. Confirmar que equipe existente não mudou e membro não consegue editar preferências de gestão |
| T04 | Em dez cartões ou linhas, buscar com acento e sem, filtrar estado, diferenciar homônimos e abrir o correto. Conferir ordenação, paginação e subcota. Operador não recebe dados reservados de cobrança |

Estender `tests/account/{team-input,team-portal,workspace}.test.ts`, `tests/app/overview.test.ts`, `tests/frontend/{sidebar-menu,overview-screen,team-screen,frontend-ui}.test.ts`.

## Lotes 02 a 04

| ID | Ação e resultado verificável |
|---|---|
| T05 | Comparar Início, menu, Atendimento e resposta do servidor para nenhum item, apenas incompletos, apenas desativados, apto sem seleção e selecionado inválido. Cada pendência abre o controle correto. Não sugerir adicionar quando basta completar |
| T06 | Sem conexão, testar oferta pronta. Simulação funciona, ativação não. Sem descrição, salvar endereço válido. Produto secundário vazio não bloqueia serviço. Teste anterior não aprova revisão alterada. Negócio existente operacional não ganha bloqueio artificial |
| T07 | Alterar apelido e verificar nome apresentado pela IA. Marca não apaga nome pessoal nem publica o gestor. Em loja digital sem atendimento físico, não exibir estacionamento, entrega ou dados locais antigos no contexto. Em misto, informar somente modalidade pertinente |
| T08 | Criar profissional sem login, convidar atendente sem escala, identificar responsável diferente do profissional, editar horários e verificar CRO intacto. Desativar pessoa referenciada e verificar correção. Não criar agenda para titular de agência |
| T09 | Aplicar dias úteis, alterar uma sexta e salvar. Endereços e escalas persistem independentemente. Horários de IA contínua não criam vaga de madrugada. Testar bloqueio, intervalo, ocupado externo, horário já reservado e conflito simultâneo |
| T10 | Perguntar sinal de Corte e Escova. Resultado esperado sem cobrança e R$ 30. Item grátis ou de preço aberto não cobra percentual. Sem serviço especificado, pedir esclarecimento. Mudança de preço invalida prévia desatualizada |
| T11 | Criar Salão com nome e ramo. Voltar, trocar e reenviar. Mesmo requestId retorna o mesmo negócio sem duplicar. Corpo trocado conflita. Confirmar limite Free no servidor inclusive com duas criações concorrentes. Sugestões não impedem refazer enquanto realmente vazio |
| T12 | Completar apenas Corte, selecionar Bia e escala. Interromper após cada gravação e retomar. Um serviço, uma profissional e uma seleção finais. As outras seis sugestões continuam opcionais. Importação por foto só salva após revisão |
| T13 | No simulador consultar sexta. Não oferecer 14h ocupadas, permitir 16h conforme disponibilidade. Não criar reserva, cobrança ou mensagem real. Testar pedido de humano, dúvida ao dono e caso grave com dublês. Conectar pelo caminho de teste, revisar, ligar e verificar Início operacional |

Estender `tests/app/{business-creation,niche-packs,workspace-home}.test.ts`, `tests/account/{config-input,niche-settings,people}.test.ts`, suítes de Agenda e Catálogo, `tests/frontend/{creation-screen,business-screen,catalog-screen,home-screen,workspace-onboarding,frontend-ui}.test.ts` e `tests/attendance/niche-conversations.test.ts`.

## Lotes 05 a 07

| ID | Ação e resultado verificável |
|---|---|
| T14 | Alternar as três abas e testar a mesma seleção. Preferências comuns indicam alcance. Com regra e preferência geral divergentes, conferir tom e espera efetiva na simulação e no tratamento de entrada. Zero explícito não vira padrão |
| T15 | Criar Infoprodutor, cadastrar produto digital e tentar vender com link ausente, inválido, inativo e correto. O único link autorizado enviado pelo dublê é o do produto elegível. Resposta não cria garantia nem registra venda pelo envio do link |
| T16 | Submeter pergunta sobre produto fora da seleção, solicitar seu link diretamente e induzir chamada da ferramenta. Informação permitida permanece acessível. Execução e link são recusados quando a permissão extra está desligada. Repetir com permissão ligada e item inativo |
| T17 | Receber lote com dois números e dois perfis, mesmo contato e mesmo ID externo em contas diferentes. Quatro conversas independentes. Repetir aviso não duplica. Evento desconhecido não troca de negócio. Eco e mensagem apagada afetam só a conversa correta |
| T18 | Pausar, desconectar e reconectar entre entrada, resposta, partes e repetição. Trabalho antigo não envia por conta nova, não executa efeito posterior indevido e não duplica consumo. Mensagem já recebida permanece no histórico conforme identidade |
| T19 | Misturar IDs de conta, conversa, anexo e negócio nas leituras, mídia, aviso e envio manual. Acesso negado sem revelar dados e sem alterações. Envio humano permitido em conversa com IA pausada respeita janela e usa o remetente da conversa |
| T20 | Criar padrão, personalização e cópia no mesmo negócio. Arquivar padrão ou vínculo ativo falha. FK bloqueia perfil de outro negócio. Testar perfil sem conta. Pedidos e Orçamentos rejeitam estratégia adicional |
| T21 | Alterar Formação e conferir somente 1101 e 1102 como vínculos afetados. 1103 continua operando. Alterar preço de B e conferir alcance nos três. 1102 continua pausado. Mudar nome interno sozinho não pausa |
| T22 | Abrir duas revisões simultâneas e alterar catálogo, política, profissional, versão de credencial ou permissão antes de confirmar. Confirmação obsoleta falha. Induzir falha no último statement e verificar que nenhum efeito parcial permaneceu |
| T23 | Mover apenas 1101 para Avançado, revisar de novo, testar C e retornar. Conteúdo anterior não atravessa mudança de contexto de teste. Verificar herança de tom e espera, exceção individual por perfil, remoção de exceção e histórico original preservado |

Estender `tests/channels/{multichannel,webhook-queue-reply-e2e,instagram-unsent,instagram-echo,ai-auto-resume}.test.ts`, `tests/frontend/{attendance-screen,simulation-panel,connections-screen}.test.ts`, `tests/operations/{tenant-scope,db-triggers}.test.ts`. Adicionar `tests/attendance/attendance-profiles.test.ts` e `tests/app/connection-impact.test.ts`.

## Lotes 08 e 09

| ID | Ação e resultado verificável |
|---|---|
| T24 | Agendar follow-ups nos três números com consentimentos independentes. Desligar 1101 não cancela 1102 ou 1103. Para esta prova, ligar 1102 antes de programar. Trocar WABA, revogar consentimento e desativar negócio. Cancelar apenas o alcance correto em cada caso |
| T25 | Executar confirmação de véspera e retorno com várias contas. Um envio por tarefa, sempre pela origem autorizada. Horário manual ambíguo sem escolha não envia. Não oferecer retorno antes de autorização nem após nova reserva do mesmo serviço |
| T26 | Importar histórico de dois telefones com gerações iguais. Intercalar lotes, cursor, mídia, eco, erro e reconexão. Não misturar filas, arquivos ou status. Alerta aponta conta correta. Renovar uma conexão não invalida a vizinha |
| T27 | Conferir atribuição, CAPI, evento de teste, webhooks e pagamento confirmado com repetição. Verificar WABA ou perfil exato, conjunto de dados, ausência de duplicidade e nenhuma nova cobrança por falha de aviso. Receita, cota e cartões não se multiplicam |
| T28 | Adicionar 1102 e 1103 sem desconectar 1101, depois dois perfis Instagram. Repetir callback e concorrer por mesma identidade em outro negócio. Apenas um vínculo externo ativo. Reconectar com ID diferente não substitui original |
| T29 | Executar piloto com quatro itens e três números. Formação oferece A e B. Avançado oferece B, C e D. Nenhum link de C sai em Formação. Testar também 1102 pausado. Conversas mostra remetente antes de Enviar |
| T30 | Pausar uma conta, pausar todas, alterar lista durante confirmação e reconectar. Nenhuma reativação implícita. Histórico volta somente na mesma identidade e negócio. Em Início, estado parcial permanece legível |
| T31 | Repetir T17–T30 sem schema alternativo. Conferir ausência de `idx_connected_workspace_channel`, presença de `idx_connected_channel_account`, FKs e teste de conexão única com percurso original da Meta |

Cobrir `tests/channels/whatsapp-connect.test.ts`, CRM, Agenda, pagamentos, integrações e `tests/operations/d1-schema.test.ts`. Criar testes específicos no domínio responsável quando faltar suíte.

## Lotes 10 e 11

| ID | Ação e resultado verificável |
|---|---|
| T32 | Percorrer os nove cartões. Cada um produz só modelos permitidos, termos corretos, primeira ação útil e indicadores coerentes. Nenhum décimo cartão. Preservar acesso aos modelos anteriores sem ramo pronto. Testar negativa de pergunta condicional e remoção de fato dependente |
| T33 | Consultor com repasse e reunião. Prestador com foto e orçamento. Verificar que não exige agenda no repasse, não reserva sem profissional e não inventa preço de cotação |
| T34 | Pizza com dois sabores, combo com adicional e Loja nas duas modalidades. Conferir mínimo, máximo, composição do total, zona, taxa, retirada, Pix e pagamento na entrega conforme o caso. Texto descritivo não prevalece sobre cálculo |
| T35 | Carteira completa com dez clientes, dois nomes quase iguais e um operador restrito. Confirmar acesso, revogação, métricas por período e limites. Criar pelo pacote não copia dados de outro cliente |
| T36 | Aplicar transições locais em fixture antiga, repetir com dados ambíguos, conferir interrupção segura e comparar com base nova. Preservar dados e vínculos. Exigir resultado vazio em `PRAGMA foreign_key_check` e integridade do SQLite |
| T37 | Percorrer navegação, criação, cadastro de oferta, teste, revisão, carteira e convite em 320, 390, 768, 1366 e 1440 px, claro e escuro. Conferir foco, Escape, zoom 200%, teclado, leitor de tela quando disponível, toque, retorno e ação inferior sem sobreposição. Nenhuma ação essencial fora da área visível sem indicação |
| T38 | Reproduzir com conta sintética o roteiro do guia da Meta. Login direto, Conexões, rota Facebook e WhatsApp, Atendimento, resposta simulada, Conversas, Enviar, exclusão da mensagem do cliente e Tráfego avançado. Não usar conta de revisor, publicar ou enviar evento real |
| T39 | Rodar cadeia completa do guia e validação local D1. Conferir contratos e documentação, git diff, ausência de artefatos versionados e nenhuma dependência de dados reais. Distinguir testes automatizados, verificação visual e homologação externa pendente |

## Como avaliar a entrega

Acompanhar em cada piloto as etapas até o teste útil, perguntas repetidas, voltas entre telas, dados redigitados, correções de destino e simulações com resultado comercial correto. Medir tempo real apenas com usuário observado. Não afirmar redução percentual sem linha de base comparável. Falha de isolamento, envio indevido, perda de dado ou ativação sem revisão impede considerar o lote concluído. Informar limitações quando aparelho, provedor ou ferramenta de acessibilidade não estiverem disponíveis.
