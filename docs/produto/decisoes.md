# Decisões de produto e critérios de avanço

## Em vigor

- [Guia do projeto](../../AGENTS.md) e ADRs de [arquitetura modular](../adr/0001-domains-monorepo-worker.md), [credenciais](../adr/0002-encrypted-tokens-per-tenant.md), [gatilhos](../adr/0003-gatilhos-do-banco.md) e [integrações](../adr/0004-base-de-integracoes.md). Pré-lançamento, preservar dados e recursos, nenhum novo passo para o revisor da Meta. Não alterar suas credenciais, conexões ou instruções. O painel precisa continuar oferecendo os caminhos citados no guia.
- O plano local `~/Documents/pazo-nichos/marco-3-5-presets-e-ux.md` de 07/12/2026 separa conta e negócio, páginas de ofertas e Início em dois momentos. A criação via Sonnet foi superada pelo desenho aprovado em `~/Documents/pazo-ramos/desenho.md` de 11/12/2026. Prevalecem pacotes de dados, perguntas fixas, só ramos prontos, retorno autorizado após atendimento, dúvidas ao dono e tratamento especial de casos graves. Preservar negócios de outros modelos. A proposta de reduzir ou mudar perguntas ainda depende de aprovação.
- Direção atual do titular em 13/12/2026 — até dez experiências, uma vaga livre, três perfis de uso flexíveis e múltiplas conexões como necessidade futura. A lista de seis novos ramos é hipótese. O desenho [dos pilotos](pilotos.html) é ilustrativo. Não altera contratos.
- Em caso de divergência, conferir schema e código. O README raiz ainda menciona `tenants.bot_config` e seleção de regra em `channel_settings`. Hoje o perfil é `business_profile`, a seleção consultiva está em `consultive_channel_rules` e `channel_settings` guarda digitação. O documento de webhooks usa nomenclatura anterior de navegação. Não usar esses trechos como especificação da nova interface.

## Recomendações para validar

| Ordem | Escolha proposta | Custo ou risco | Critério para seguir |
|---|---|---|---|
| 1 | Antes de ampliar a carteira, identificar o negócio em todas as larguras, proteger rascunhos e limitar convites | Uma confirmação adicional apenas quando há perda ou expansão de acesso | Nenhuma gravação ou permissão indevida, inclusive em duas abas |
| 2 | Criar por ramo e primeira oferta, com acesso opcional para quem prepara um cliente | A apresentação pode ficar genérica se faltarem fatos | A pessoa reconhece a resposta e chega ao teste com menos perguntas repetidas |
| 3 | Derivar fatos comerciais do item e centralizar pendências por tarefa | Exige resolver divergências de dados existentes sem apagar valores | Exceção de sinal, horário e taxa recebe resposta consistente no teste e na operação |
| 4 | Pilotar Infoprodutor com checkout, um atendimento efetivo por conexão e vários itens | Não cobre roteamento automático por campanha ou venda consultiva complexa | O vendedor explica quais links cada número pode enviar e prevê o impacto de uma edição |
| 5 | Começar agência com acesso delegado e carteira do titular | Titulares independentes não ganham automaticamente um painel único | Validar titularidade, cobrança e saída antes de oferecer gestão unificada |

## Sequência de validação, ainda sem compromisso de implementação

1. **Comparar os pilotos.** Abrir o HTML local no navegador. Selecionar Studio Bela, testar, conferir e simular a ativação. Em Bela Cursos, rever as ofertas e testar o pedido de Mentoria. Preços, números e respostas são exemplos fixos. O desenho não cobre cadastro, edição real, conexão ou mensagens. Comparar com as [capturas atuais](evidencias.md). Testar sem orientar o participante, no desktop e no celular.
2. **Medir esforço e compreensão.** Do clique em Novo negócio à primeira resposta correta para uma oferta própria, registrar tempo, perguntas obrigatórias repetidas, retornos entre telas, abandono e ajuda solicitada. Anotar etapa exata do erro. Repetir com ordem alternada entre versões. Medir separadamente o tempo para conectar, sem atribuir espera externa à edição. Não usar o exemplo fixo como prova de resposta correta do motor.
3. **Validar trabalho diário e risco.** Pedir troca entre dois nomes parecidos com formulário aberto, identificação de quem receberá um convite e previsão dos números afetados por uma edição. Meta proposta de zero ação no cliente errado, zero envio indevido e zero repetição obrigatória de informação já conhecida. Comparar medianas de tempo só após obter linha de base.
4. **Provar a arquitetura localmente antes da mudança de cardinalidade.** Usar os [testes de conexões](conexoes.md), regressões do catálogo, isolamento, ativação, cotas e [homologação](../homologacao.md). Para o piloto simples, confirmar que uma conexão não exige nomear uma estratégia, escolher perfil ou preencher uma matriz.
5. **Decidir a expansão comercial.** Medir reservas válidas no salão e encaminhamentos ao link correto no digital. Não contabilizar link enviado como venda. Medir separadamente conversões confirmadas, pendências humanas e custo por atendimento. Os limites de referência de [plans.ts](../../src/billing/plans.ts) são 1, 3 e 10 negócios para Free, Pro e Ultra. A oferta efetiva governa o limite. Não cobrar um negócio por número nem prometer conexões ilimitadas sem medir custo e suporte.

**Decisão prioritária para o titular.** Validar primeiro a unidade da experiência — criar uma oferta utilizável e testá-la antes de pedir detalhes secundários. Isso orienta a próxima rodada de protótipos sem depender da mudança do banco. Formalizar ADR técnico apenas quando o desenho de múltiplas conexões for escolhido.
