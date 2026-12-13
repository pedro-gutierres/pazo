# Plano de execução do Pazo para o Google Neon

**Base examinada** · `b34d81d`, 13/12/2026. **Estado** · especificação para implementação futura. A revisão de origem foi testada localmente. Nenhuma etapa desta especificação é declarada pronta só porque a documentação existe.

## Instrução de execução

Leia o [AGENTS.md](../../../AGENTS.md) na íntegra. Use este índice como ordem de trabalho. Abra apenas o caderno e os testes do lote em execução. O [diagnóstico](../README.md) explica o motivo das mudanças. Os desenhos e a planilha de auditoria são referências históricas. Quando houver alternativas na pesquisa, siga a decisão explícita deste plano. Instruções posteriores do titular e regras do repositório prevalecem.

Implemente localmente em ordem crescente. Cada lote deve terminar utilizável com o limite de conexões vigente naquele momento. Mantenha as decisões de produto, nomes e responsabilidades abaixo. Resolva diferenças de assinatura, imports, caminhos movidos e falhas de regressão no próprio lote. Não crie outro protótipo, um segundo painel, um gerador de telas, uma aplicação separada ou documentos de sessão. Não reescreva áreas alheias. Não faça publicação, push, alteração remota, envio externo, cobrança ou login em contas reais. Este documento não concede essas autorizações.

## Decisões que orientam todos os lotes

1. Uma pessoa mantém a mesma identidade ao mudar sua forma de uso. Sem coluna de perfil comercial, escolha obrigatória de persona ou plano novo. Uma operação com base de clientes, conhecimento e acessos próprios corresponde a um negócio.
2. Preservar cinco verticais, sete modelos e catálogo único. Limite inicial de nove experiências nomeadas e uma vaga sem cartão. Liberar somente pacotes completos. Seleção por tarefa apenas onde há dois desfechos possíveis.
3. A primeira meta é testar uma oferta utilizável. O teste é recomendado. Nunca torná-lo barreira nova para um negócio existente. Criar por ramo, nome público e, quando indispensável, forma de fechamento. Completar o restante no negócio.
4. Usar uma única estratégia inicial, implícita, com várias ofertas. Uma conexão pode estar sem atendimento enquanto é preparada. Com IA ligada, exige exatamente um atendimento válido. Muitos números ou perfis podem compartilhá-lo. Um mesmo item pode participar de várias estratégias.
5. Negócio é a fronteira de dados. Conexão é o remetente. Campanha é atribuição. Profissional presta o serviço. Usuário recebe acesso. Titular paga. Um indivíduo pode acumular essas funções somente por vínculo adequado.
6. Decisão de escopo para a primeira entrega multiconexão — estratégias com seleções independentes em Agenda e Loja, regras independentes no Consultivo, operação de Pedidos e Orçamentos compartilhada por negócio. Todos os canais admitem ativação individual. Não duplicar políticas de logística ou cobrança. Não prometer isolamento de conhecimento entre números.
7. Manter as palavras e o percurso usados pela revisão da Meta. Proteger conta, negócio, ligações e segredos descritos no guia. Nenhum dado do revisor em exemplos, testes ou ferramentas locais. Se uma alteração exigir mudar esse percurso, registrar o impacto na entrega e avisar o titular antes de publicar.

## Ordem fechada

| Lote | Entrega demonstrável | Ler antes de executar | Aceite obrigatório |
|---|---|---|---|
| 00 | Base local reproduzível e falhas caracterizadas | Este índice e [provas](05-provas.md) | T00 |
| 01 | Contexto do negócio, troca segura, carteira e convites | [Navegação](01-navegacao.md) | T01–T04 |
| 02 | Fonte única de pendências e destinos de correção | [Jornada](02-jornada.md) | T05–T06 |
| 03 | Fichas de identidade, local, pessoas, horários e cobrança | [Jornada](02-jornada.md) | T07–T10 |
| 04 | Criação curta e salão completo até o teste | [Jornada](02-jornada.md) | T11–T13 |
| 05 | Atendimento reorganizado e infoprodutor com um número | [Atendimento e ramos](03-atendimento-ramos.md) | T14–T16 |
| 06 | Identidade de conexão em entrada, filas, histórico e envio | [Conexões](04-conexoes.md) | T17–T19 |
| 07 | Atendimentos persistentes, vínculos, versões e revisão | [Conexões](04-conexoes.md) | T20–T23 |
| 08 | Automações, coexistência, métricas e integrações endereçadas | [Conexões](04-conexoes.md) | T24–T27 |
| 09 | Adição de contas do mesmo canal e interface final | [Conexões](04-conexoes.md) e [Atendimento](03-atendimento-ramos.md) | T28–T31 |
| 10 | Expansão dos cinco ramos restantes e gestão de carteira | [Atendimento e ramos](03-atendimento-ramos.md) | T32–T35 |
| 11 | Ensaio de dados, acessibilidade e regressão integral | [Provas](05-provas.md) | T36–T39 e todos os anteriores |

A ordem de implementação separa a experiência inicial da alteração de cardinalidade. Até o lote 08, manter o índice de uma conexão ativa por canal no schema do produto. Nos lotes 06–08, usar uma cópia descartável do schema em memória para provar a segunda conta. Não criar caminhos alternativos em produção para simular essas provas.

## Lote 00 e rotina de cada entrega

1. Conferir `git status --short`, revisão, `.nvmrc`, guia vigente e alterações do titular. Não sobrescrever o trabalho local, inclusive a planilha. Não depender de documentos externos ao repositório. Usar Node 24+ e dependências do lockfile. Nunca copiar segredos em testes. Compilar o cliente antes de carregar os templates.
2. Executar a cadeia abaixo para conhecer a base. No snapshot auditado foram 113 suítes aprovadas. A quantidade deve crescer com cobertura. Nunca fixar essa quantidade como regra. Reproduzir os estados de [evidências](../evidencias.md) com dados sintéticos.
3. Antes de alterar uma área, localizar todos os consumidores com busca por símbolo, rota, tabela, gatilho, texto e seletor. Criar teste que falhe pelo comportamento a corrigir. Preservar cobertura das outras capacidades. Adaptar expectativas antigas quando a especificação mudar o comportamento.
4. Ordem interna de cada lote — contratos e invariantes, persistência e dados locais, aplicação, handlers finos, controlador, Preact, testes e documentação. Uma mudança de contrato atravessa seus consumidores no mesmo lote. Não manter versões concorrentes. Cada tela usa o roteador e os pontos de montagem existentes.
5. Executar suítes direcionadas com `npm test -- <trecho-do-nome>`. Rodar a cadeia integral antes de concluir cada lote. Corrigir falhas, jamais subir tetos, desabilitar testes ou relaxar validações para avançar. Toda redução das catracas atualiza o máximo correspondente.
6. Conferir o diff, estado do Git e matriz de aceite. Relatar IDs aprovados, falhas, evidência e riscos na resposta ou PR. Se houver autorização para commits, usar um por entrega coesa, verbo no presente em português. Nunca incluir build gerado ou dados locais. Ao retomar, verificar pelo código e testes qual o primeiro lote incompleto.
7. Se faltar credencial externa, continuar com dublês e identificar a homologação que depende do titular. Se houver conflito de propriedade de dados, perda potencial de histórico, nova cobrança ou necessidade de mudar o percurso Meta, preservar o comportamento seguro e isolar o ponto bloqueado. Avançar nos itens independentes sem definir política comercial por conta própria.

```sh
npm run lint && npm run format:check && npm run typecheck && npm run build && npm run check:docs && npm test
```

Em qualquer mudança de D1, rodar também `npm run db:check` local, seguir o [runbook](../../runbooks/d1-migration.md) e a seção de transição em [Conexões](04-conexoes.md). Atualizar [arquitetura](../../architecture.md), [homologação](../../homologacao.md), README e contratos alterados. Criar ADR de multiconexão ao implementar o lote 06. Manter decisões de autorização e migração verificáveis no repositório.

## O que fica fora

Transferência entre titulares, carteira federada entre portais de clientes independentes, clonagem de negócios, autorizações granulares por número, roteamento automático por campanha, precificação nova, décimo ramo, prontuário, estoque completo, saldos de pacotes e alteração da integração de pagamentos. Preservar as funcionalidades existentes dessas áreas. Não incluir botões sem ação ou promessas dessas capacidades.

## Limites entre as etapas

- **01 e 02** não dependem de reformulação do schema de conexão. Ler o acesso atual por canal. Para manter o contrato de prontidão estável, omitir IDs que ainda não existem. Ao introduzi-los nos lotes 06 e 07, substituir as leituras singulares sem conservar dois caminhos.
- **03 e 04** devem passar pelos pedidos completos de criação e edição em cada etapa. No 03, remover a pergunta de sinal da lista de perguntas que alimenta a criação atual e manter compatíveis os demais passos desse lote. No 04, substituir de uma vez o contrato de criação e remover os passos gerais antigos. O apelido e o nome público continuam independentes. Mudanças de tipo de operação passam apenas pelas escolhas e expansões previstas.
- **05** usa seleção compartilhada e configuração geral atuais. Não mostrar criação de estratégia, personalização ou múltiplas contas enquanto o servidor não suportar essas ações. **06** carrega conta explícita no processamento interno mantendo o limite vigente. **07** substitui referências de canal nas gravações e ajusta o cliente mesmo com uma única conexão. **08** fecha os efeitos assíncronos e o cadastro. **09** libera a cardinalidade somente com os testes de duas contas passando. A partir daí, não reintroduzir fallback por canal.
- **10** inclui cinco experiências adicionais, cada qual com critérios próprios. Em todas as etapas, cadastro de conta, login, recuperação, suporte, administração, fluxo de pagamentos e integração externa conservam seus contratos não afetados. Não modificar permissões com base na aparência do painel.
- **11** conclui o trabalho local. Não marcar como homologada a infraestrutura externa ou o comportamento de provedores reais a partir de dublês. Não avançar para publicação.
