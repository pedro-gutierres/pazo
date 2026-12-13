# Várias conexões dentro do mesmo negócio

**Conclusão.** Manter os dois índices por enquanto. A restrição de uma conta conectada por canal é um pressuposto espalhado pela aplicação. O produto já identifica a conversa com precisão maior do que usa para escolher o atendimento e entregar a resposta. Não há neste diagnóstico demonstração de vazamento entre negócios.

## O que preservar

No [schema](../../migrations/0001_schema.sql), `channel_accounts.id` identifica uma conexão interna. A unicidade de negócio, canal e conta externa permite recuperar a linha ao reconectar. `idx_connected_channel_account` reserva um número ou perfil conectado para um único negócio. **Preservar essa exclusividade.** Só `idx_connected_workspace_channel` limita a quantidade por negócio e canal. O registro contém credencial criptografada, saúde, versão da conexão e estado e versão da IA.

Conversa é única por negócio, canal, conta e contato externo. Mensagem tem índice por conta e ID externo, além da unicidade separada de `wa_message_id`. O contato comercial tem chaves por negócio para telefone, BSUID e identificador do Instagram. Uma pessoa pode ter duas conversas independentes sem que se devam somar históricos, autorizações ou origens. Preservar a ocultação atual de conversas desconectadas e a recuperação ao reconectar a mesma identidade. Uma futura consulta a arquivo seria decisão separada.

## Auditoria de dependências

Caminhos relativos a `src/`. Coluna central verificada no código ou no schema. Última coluna descreve o trabalho proposto antes de permitir a segunda conexão.

| Superfície e referência | Suposição atual | O que precisa mudar ou ser provado |
|---|---|---|
| Cadastro WhatsApp, `channels/whatsapp/whatsapp-signup-repo.ts` | Tentativa única por negócio, geração do negócio e desconexão da linha anterior na troca | Distinguir adicionar, substituir e reconectar. Serializar tentativas ou escopar a tentativa ao destino. Não invalidar outro telefone ao renovar |
| Instagram, `channels/instagram/instagram-accounts-repo.ts` | Há leitura por negócio e leitura pela conexão da conversa. Desconectar usa subconsulta por negócio | Endereçar vínculo e retorno OAuth por intenção e conta, preservar validação de sessão e exclusividade externa |
| Hidratação, `app/tenant-repo.ts`, `channels/whatsapp/whatsapp-accounts-repo.ts` | `Tenant.whatsapp` singular, vista `whatsapp_accounts`, projeção escalar e versão máxima por negócio | Resumo de conexões sem segredos para listar. Resolver uma conta específica no servidor para cada operação. Versionar por conexão |
| Conta e painel, `account/workspaces-repo.ts`, `app/overview-repo.ts`, `app/onboarding.ts` | JOIN da vista pode multiplicar negócios. Resumo escolhe uma conta por canal. Acesso é objeto com duas chaves | Agregar por negócio antes de juntar. Mostrar quantas operam, quais falharam e por quê. Evitar duplicar receita, consumo e cartões |
| Configuração, `channels/core/channel-settings-repo.ts`, `rules/consultive-channel-repo.ts` | Digitação e seleção consultiva usam negócio e canal. `Tenant.channels` só distingue plataforma | Separar preferência de transporte por conexão da estratégia compartilhável. Preservar teste antes de existir uma conexão |
| Estratégia, `attendance/attendance-loader.ts`, `app/attendance-snapshot.ts` | Agenda, Loja, Pedidos e Orçamentos devolvem uma seleção do negócio. Consultivo resolve por canal. Preferências gerais têm uma linha por negócio | Resolver ofertas e comportamento efetivos por estratégia. Não duplicar logística, formas de cobrança, pessoas ou catálogo para cada número |
| Ativação, `app/attendance-activation.ts`, `attendance/activation-repo.ts`, `attendance/channel-ai-repo.ts` | Ligar compara estado, ID e versões. Pausar pode atualizar todo o canal. Algumas edições pausam canais em lote | Revisar destino e dependências efetivas. Pausar só os afetados, manter ação coletiva distinta e explícita. Rejeitar revisão vencida |
| Entrada, `channels/core/pipeline.ts`, `inbound.ts`, `channel-conversations-repo.ts` | A conta externa identifica o destino, conversa inclui conta, mas há leitura de credencial do WhatsApp no negócio | Resolver canal e identidade externa no ingresso. Propagar ID interno, negócio e versão. Isolar mídia, leitura, digitação, eco e deduplicação |
| Resposta e filas, `shared/types.ts`, `channels/core/reply-context.ts`, `delivery.ts` | WhatsApp compara telefone do trabalho e da conversa com o número único do negócio. Instagram já resolve pela conversa | Revalidar vínculo, IA, política, pausa, versão e cota na retomada e a cada parte. Trabalho antigo nunca muda de remetente. Falha e repetição identificam o destino sem expor credencial |
| Envio manual e avisos, `channels/core/conversations-repo.ts`, `conversations-service.ts`, `business-notice.ts` | Há busca de telefone sem ID explícito. Aviso WhatsApp compara conta da conversa com a atual do negócio | Resolver sempre via conversa. Sem conta correspondente, impedir envio. Cobrir áudio, resposta do dono, orçamento, cobrança e aviso de pedido |
| Coexistência, `channels/whatsapp/whatsapp-coexistence-repo.ts` | `whatsapp_sync` e mídias usam negócio e geração, contatos já incluem telefone | Escopar importação, lotes, histórico, cursores, ecos e mídias pela conexão e geração. Revisar unicidade global de mensagem sem presumir colisão |
| Saúde, `whatsapp-health-repo.ts`, gatilhos do schema | Há saúde individual e alertas com identificação de negócio. Troca de versão pode revogar IA | Associar alerta e recuperação à conta certa. Conferir credenciais vencidas, desconexão e renovação simultâneas |
| Agenda, `agenda/confirmations-repo.ts`, `returns-repo.ts` | JOIN da vista por negócio junto com conta da conversa | Impedir duplicação de lembretes. Preservar autorização pós-atendimento e modelo da WABA correta. Sem origem explícita em horário manual, pedir destino ou não enviar |
| Follow-up, `crm/followup-repo.ts`, `crm/crm-repo.ts` | Há vínculo com conversa, mas consultas de WABA por negócio. O gatilho `followup_whatsapp_account_guard` cancela pendências pelo negócio inteiro | Escopar cancelamento por conversa da conta afetada. Manter cancelamento global na desativação do negócio. Não transferir consentimento entre números, inclusive na mesma WABA |
| Tráfego, `crm/integration-deliveries-repo.ts`, `tracking-settings-repo.ts` | WhatsApp junta WABA por negócio. Instagram tem caminhos por conta e cancelamento por ID externo. Configuração de tráfego é do negócio | Vincular origem, evento de teste, credencial, conjunto de dados e repetição à conversa. Revisar contrato externo se precisar expor identificador opaco. Não enviar evento em duplicidade |
| Integrações e pagamentos, `app/payments-settlement.ts`, `integrations-calendar.ts` | Pagamento pertence ao negócio e objeto cobrado. Agenda externa pode ser da pessoa | Manter esses donos e recuperar a conexão da conversa para qualquer aviso posterior. Uma mudança de número não redireciona aviso pendente |
| Simulação e Início, `attendance/simulation.ts`, `simulation-repo.ts`, `app/workspace-home.ts` | Teste aceita canal e regra. Primeiro teste é marco do negócio. Operação de um canal pode completar a jornada | Testar estratégia sem transporte, ou reproduzir uma conexão escolhida. Distinguir primeiro teste de revisão válida. Destacar operação parcial |
| Acesso e custo, `account/api-auth.ts`, `app/workspace-session.ts`, `billing/plans.ts` | Acesso e subcota são por negócio. Equipe depende de portal e escopo | Não prometer acesso restrito por número sem cobrir listas, busca, mídia, CRM, métricas e envio. Manter cota do titular e subcota do negócio. Medir custo por conexão antes de precificar |

## Composição proposta para os pilotos

**Começar com um atendimento efetivo por conexão de cada vez.** Ele pode ser usado em várias conexões e priorizar várias ofertas. Uma oferta pode aparecer em vários atendimentos. Assim, a relação entre conexão e oferta é indireta. Um atendimento padrão existe antes da conexão e permite testar. Oferecer “Usar o mesmo” ou “Criar uma variação”. Uma variação referencia os mesmos produtos. Não copiar preços, links ou clientes. Não introduzir roteamento dinâmico por campanha até existir um caso em que uma seleção de várias ofertas seja insuficiente.

| Número fictício | Atendimento | Ofertas autorizadas | IA |
|---|---|---|---|
| Final 1101 | Formação | A e B | Ligada |
| Final 1102 | Formação | A e B | Pausada |
| Final 1103 | Avançado | B, C e D | Ligada |

**A** é Curso inicial, **B** é Oficina, **C** é Mentoria e **D** é Especialização. Editar Formação afeta 1101 e 1102. Editar a ficha de B tem impacto nos três. Pausar 1101 não muda 1103. Uma conexão pausada permanece pausada após edição. Ativar sempre exige revisão atual.

**Conhecer, priorizar e executar** são decisões diferentes. Manter o acesso informativo ao catálogo e a prioridade da seleção. Preservar a autorização de ação fora da seleção no servidor. Nos números restritos, deixá-la desligada. Se o vendedor exigir sigilo entre ofertas, o comportamento atual de conhecer o catálogo inteiro não satisfaz o requisito. Isso exige outra política e teste de isolamento de conteúdo.

**Estrutura mínima a avaliar.** Reutilizar `channel_accounts` e o catálogo. Provar primeiro uma resolução comum que receba negócio, conexão e conversa quando existir, devolvendo estratégia, permissões, versões e itens efetivos. Para estratégias realmente independentes, avaliar identidade e revisão próprias com vínculo da conexão ao atendimento do mesmo negócio. Escopar seleção por atendimento onde houver variação. Manter um padrão por negócio e as exceções explícitas. Nenhuma tabela nova aprovada. Nenhuma associação baseada só em ID informado pelo navegador.

## Critérios para liberar o segundo número

1. Inventariar leitura, gravação, gatilhos e consumidores assíncronos. Criar banco descartável de teste do desenho futuro. Manter a restrição atual no produto até provar os caminhos.
2. Testar dois negócios, mesmo contato em dois números, três números em duas WABAs e dois perfis Instagram. Verificar concorrência, reconexão, histórico, troca de conta, perda de permissão, mensagens duplicadas e apagadas. Atacar ambiguidades com testes negativos de IDs trocados entre negócios. Falha deve impedir leitura ou envio e não alterar dados.
3. Intercalar pausa, edição de oferta compartilhada, desconexão durante resposta, cobrança confirmada, retorno e repetição de fila. Conferir entregas, cotas, CRM, cancelamentos e atribuição exatamente uma vez no escopo correto. Estender [teste ponta a ponta](../../tests/channels/webhook-queue-reply-e2e.test.ts) com dublês.
4. Ensaiar transição preservando IDs, versões, preferências, conversas, estados e consentimentos. Conferir contagens e `PRAGMA foreign_key_check`. Substituir a unicidade por negócio e canal apenas na mudança coordenada do schema, mantendo a exclusividade externa. Atualizar proprietários de dados, testes, ADR e contratos. Se já houver várias contas, contingência é bloquear novas conexões e pausar envios ambíguos. Não restaurar índice incompatível nem apagar linhas.
5. Preservar o caminho do revisor descrito no [guia](../../AGENTS.md) e [homologação Meta](../meta-app-review.md). Alteração de nome ou caminho requer aviso antes de publicação. Trabalho remoto e publicação dependem de pedido separado.
