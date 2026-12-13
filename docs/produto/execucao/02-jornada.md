# Lotes 02 a 04 — Da criação à primeira conversa

## 02.1 Contrato de prontidão

Arquivos centrais em `src/app/` — `workspace-readiness.ts`, `onboarding.ts`, `workspace-home.ts`, `workspace-home-contract.ts`, `attendance-activation.ts`. Criar `src/shared/readiness-contract.ts` puro. Em `src/account/business-rules-contract.ts` manter validação de perfil. Em `src/attendance/simulation.ts` manter validação de rascunho, acesso e consumo. Extrair fatos comuns sem importar app em domínio.

```ts
type ReadinessUse = 'simulate' | 'activate'
type ReadinessIssue = {
  code: ReadinessCode
  blocks: ReadinessUse[]
  scope: 'business' | 'offer' | 'person' | 'attendance' | 'connection'
  target: { tab: string; section?: string; field?: string; itemId?: string }
  attendanceId?: string
  channelAccountId?: number
  channel?: 'whatsapp' | 'instagram'
}
```

Criar união fechada de códigos da tabela abaixo. Tab e seção saem de mapa fechado de destinos. IDs vêm do negócio autenticado. Mensagens em português ficam no cliente com vocabulário do ramo. Uma pendência sem bloqueios é uma recomendação. Falta de acesso, negócio inativo, limites e falha de transporte continuam verificados na operação correspondente. Não transformar restrições de segurança em avisos descartáveis.

| Ordem e código | Condição e ação | Bloqueia |
|---|---|---|
| 1 `identity` | Nome público ausente. Abrir identidade | Teste e ativação |
| 2 `offer_missing` | Nenhum item da página principal quando exigido. Abrir página de oferta | Ambos |
| 3 `offer_incomplete` | Não há elegível ou um item selecionado ficou inválido. Indicar pendência concreta | Ambos |
| 4 `professional` | Serviço sem profissional ativo compatível. Abrir vínculo no serviço | Ambos para agenda necessária |
| 5 `schedule` | Sem escala ou agenda preparada quando é preciso agendar. Abrir a pessoa ou revisão da Agenda | Ambos para agendamento |
| 6 `selection` | Sem seleção principal ou regra consultiva válida. Ir a Atendimento | Ambos, exceto rascunho consultivo válido no teste |
| 7 `operation` | Dados operacionais exigidos pela vertical, modalidade de entrega, pagamento ou responsável por reunião ausentes | Ambos quando a tarefa depende deles |
| 8 `connection` | Sem conexão escolhida, credencial inválida ou diagnóstico obrigatório faltando | Só ativação daquela conexão |
| 9 `review` | Alteração desde a revisão, inclusive troca de conta ou seleção | Confirmar ativação com revisão anterior |
| 10 `description`, `secondary`, `first_test` | Descrição opcional, ferramenta secundária sem uso ou primeiro teste ainda não realizado | Nenhum por si só |

Não introduzir novo impedimento em operação existente funcional. Antes de endurecer exigência de nome ou agenda no simulador, comparar com os cenários válidos atuais. Aplicar `schedule` ao teste que promete reservar horário, não à demonstração de perguntas informativas já suportada. Preservar restrições mais específicas do motor, inclusive validade da regra, catálogo, reunião e permissões. Regra de agendamento só passa com disponibilidade configurada, ainda que o dia solicitado esteja cheio. Dia cheio é resposta comercial, não falha de configuração.

- Reaproveitar `catalog-service.ts` para ler `eligible`, `pending` e profissionais. Representar os motivos com identificadores estáveis, não comparar textos traduzidos. Se o único motivo for profissional ou escala, usar o código específico em vez de repetir `offer_incomplete`. Item desativado não é sugestão para completar.
- Fonte para o painel é a mesma composição do servidor usada ao rever e ativar. Derivar `ready`, `can_simulate`, `can_operate` e próximo destino. Eliminar cálculo alternativo de bloqueio em `business-readiness.ts`, `workspace-permissions.ts` e `onboarding-page.ts` quando seus consumidores já lerem a composição. Aviso amarelo só no destino que resolve bloqueio real. Recomendações não deixam o menu em alerta.
- Para oferta principal e secundária, priorizar a principal. Ausência de produto opcional não impede a Agenda. Uma seleção vazia nunca significa “todos”. No Consultivo sem reunião, não exigir escala. Reunião exige profissional válido. Teste sem conexão usa estratégia escolhida e canal simulado.
- Distinga revisar de ligar. Permitir pedir revisão quando todos os bloqueios operacionais forem resolvidos. O identificador devolvido é exigido para confirmar, sem criar dependência circular.
- Em Início mostrar uma ação primária, listar próximos passos e recomendações separadamente. Ordem para salão — completar serviço, confirmar quem atende e horários, testar, conectar e ligar. Se já conectado, ir a Atendimento. Sem conexão, oferecer WhatsApp ou Instagram na mesma etapa. Após a primeira IA operante mostrar resumo do dia, pendências graves primeiro, dúvidas, cobranças, conversas, falhas e números do ramo. Se tudo pausar e já existir atendimento preparado, destacar “Retomar atendimento”, sem reiniciar a criação.

## 02.2 Destinos e retorno

Em `src/client/home/{home-page.ts,home-screen.tsx}`, `core/router.ts` e controladores de destino, passar intenção tipada por opções de navegação. Não formar seletor CSS com valor recebido. O controlador espera sua montagem, carrega a entidade e foca a referência associada. Ao concluir, reconsultar estado e retornar ao ponto de origem quando aberto por pendência. Se o recurso sumiu, explicar e abrir a lista atual. Em troca de negócio, limpar intenção.

Exemplo — Corte incompleto abre a própria ficha com o primeiro dado pendente. Salvar recalcula elegibilidade. Se faltar profissional, o próximo gesto abre a ficha da pessoa no mesmo contexto. Se o atendimento já tiver outra seleção, nunca substituir sem confirmação.

## 03.1 Identidade e seções independentes

Alterar `src/account/{business-profile-contract,business-repo,tenant-config}.ts`, `src/routes/config-routes.ts` e `src/client/business/`. Manter `GET/PATCH /api/business/config`. Mostrar em `#workspace-settings` uma lista de seções com resumo do valor atual, “Preencher” quando vazio e expansão de uma seção por vez. Em tela estreita abrir a seção sozinha com voltar. Manter dados ao alternar, título e ação “Salvar” próximos.

| Seção | Campos e condição | Dono efetivo |
|---|---|---|
| Identidade | Nome público de 2 a 120 caracteres após trim, descrição opcional até 300, apresentação pessoal ou marca quando aplicável | `business_profile.business_name`, descrição e modo. Apelido interno em `tenants.name` |
| Nome no painel | Em Meus negócios, ação “Editar apelido”, também acessível por link de Identidade. Inicializar com nome público | Alterar só `tenants.name` pelo contrato autorizado. Não enviar apelido à IA como marca |
| Localização | Perguntar “Você recebe clientes neste endereço?” apenas com atendimento local ou retirada. Só após Sim exibir endereço, estacionamento, acessibilidade e referência | Perfil, respeitar limites existentes. Domicílio usa orientações de deslocamento sem divulgar endereço particular |
| Atendimento online | Só com serviço online ou misto. Como ocorre o atendimento | Perfil. Link de reunião individual permanece com profissional ou reunião |
| Funcionamento | Horário informado ao cliente, feriados, atalho “Ver horários da equipe” | Perfil para expediente, Agenda para vagas, Pedidos para aceitação de pedido |
| Políticas | Perguntas do pacote ainda aplicáveis. Atrasos, encaixe e atendimento espontâneo quando houver Agenda | Perfil para política informativa. Remover segunda edição de tolerância da seleção |
| Pagamentos | Exibir somente meios aplicáveis e links a Conexões, serviços, Pedidos ou Orçamentos | Não guardar sinal, taxa ou Pix duplicado no perfil |
| Mais ferramentas | Funil, Follow-up, Tráfego permitidos, efeito da desativação | `business_addons` e rotas atuais |

Salvar somente campos da seção. Ausente significa preservar, `null` explícito limpa campo permitido. Acrescentar `profileRevision` opaca ao GET e `expectedRevision` ao PATCH, derivada do perfil persistido e nome interno. Conferir os mesmos valores na escrita condicional, incluindo permissão e negócio ativo. Retornar nova revisão. Em conflito, 409, conservar edição e oferecer recarregar. Não repetir envio aplicando a revisão nova sem revisão do usuário. Para respostas do ramo, mesclar com as atuais no servidor, validar chaves, remover dependentes que perderam condição e gravar atomicamente. Manter visível a opção de limpar dados anteriores ocultos, excluí-los do contexto da IA quando inaplicáveis.

Apresentação pública inicia pela marca informada. Em modo pessoal, selecionar pessoa confirmada do negócio e derivar nome dela. Não copiar automaticamente o usuário autenticado. Mostrar prévia textual antes de salvar. Manter apresentação existente em dados já preenchidos. Guardar referências opcionais `presentation_person_id` e `responsible_person_id` no perfil com validação da pessoa ativa do mesmo negócio, sem expor identidade interna. Se inativar a pessoa, exigir substituição ou remover referência na mesma operação e voltar à marca. Incorporar mudanças na revisão de atendimento.

## 03.2 Equipe, horários e serviços

- Em `src/account/workspaces-repo.ts`, retirar criação automática de titular como recurso nos negócios novos ao entregar a nova criação no lote 04. Preparar agora suporte a zero pessoas. Preservar pessoas existentes. Em `people-repo.ts` e `business-profile-contract.ts`, separar contagem de pessoas ativas da contagem de recursos aptos para agenda. Zero recursos abre “Quem atende?”, um usa edição simplificada e dois ou mais exibem escalas individuais. Acrescentar atendimento humano sem escala não muda o expediente.
- `#pessoas` mantém título Equipe. Cada linha informa nome, função, serviços e horários quando aplicáveis. “Adicionar pessoa” permite escolher prestar serviço ou receber conversa, conforme os papéis existentes. Login não é obrigatório. Ação distinta para Acessos só se o usuário puder gerenciar convites. Usar `business_people.professional_registry` para CRO/CRM. Vínculo de responsável pode apontar para pessoa sem escala. Preservar várias pessoas e registros distintos.
- Implementar a ficha com `agenda/professional-modal*.tsx`, `professionals-page.ts`, `/api/professionals` e repositórios donos. Para cadastro sem escala, separar a peça de pessoa da de horário, sem gerar expediente fictício. Não aceitar criação por ID de usuário ou pessoa de outro cliente. Se o ramo exigir responsável sem agenda, permitir perfil de pessoa sem função de reserva, sem conceder acesso.
- “Eu” é escolha explícita. Reutilizar pessoa ativa vinculada ao usuário no negócio quando existir. Se não houver, confirmar nome antes de criar vínculo. “Outra pessoa” nunca herda e-mail, nome ou agenda do gestor. Repetir gravação da mesma escolha não duplica profissional.
- Reutilizar `business/schedule-editor.tsx`. Dias úteis 08h–18h apenas como sugestão editável. “Aplicar aos dias selecionados” copia intervalo e pausa após revisão. Exigir dia ativo, início anterior ao fim, intervalo dentro da jornada, fuso e cálculos já usados na Agenda. Considerar horários distintos por dia, bloqueios, duração, ocupado externo e conflitos. Não criar vaga pelo simples fato de a IA operar continuamente.
- `agenda_schedules` é a referência para reserva. Ao criar a primeira escala, permitir “Usar o horário do negócio” como cópia explícita. Depois, só editar escalas na Agenda ou na mesma ficha aberta pela Equipe. Remover a propagação implícita de `syncSoloProfessional` ao salvar perfil e preservar escala real, nome e CRO. Preservar modos de agenda e confirmações exigidas para controle externo. Atualizar prontidão após vínculo e horário confirmados.
- Em `catalog/catalog-editor-fields.tsx`, ordem do serviço — nome, preço, duração, modalidade, quem atende, antecipação. Mostrar orientações e retorno em opções adicionais. Para preço fixo pago, aceitar 0 a 100% conforme contrato. Acima de zero exigir dados de cobrança aplicáveis. Grátis, sob avaliação ou a partir de não recebem percentual. Se trocar tipo com sinal existente, mostrar consequência e zerar dependências na mesma gravação confirmada. Nunca aplicar um percentual em lote automaticamente.
- A pergunta geral `deposit` sai dos pacotes, sugestões, resumo e fatos enviados à IA. Responder sobre sinal por serviço selecionado. Se houver condições diferentes e o cliente não especificou, perguntar qual serviço. Tolerância fica em `business_profile.delay_tolerance`. Ao migrar, usar o valor de reserva quando faltar o do perfil. Se divergirem, preservar originais no ensaio, não escolher silenciosamente. Revisar `prompt/business.ts`, `prompt/attendance-task-prompt.ts`, `simulation-ai.ts` e contratos de seleção juntos.

## 04.1 Criação curta

Substituir `creation-steps.ts`, `creation-flow.ts`, `creation-screen.tsx`, `app/business-creation-contract.ts`, `app/business-creation.ts` e consumidores de `POST /api/workspaces` e `POST /api/workspace/rebuild` coordenadamente.

1. “Com o que você trabalha?” com cartões de ramo e ação de resultado. Opção discreta “Estou preparando para um cliente” apresenta titularidade e cobrança. Informar que criar aqui usa o plano do titular atual. Se o cliente deve ser titular, orientar a criar na conta dele e conceder acesso. Não criar usuário, convite ou transferência automaticamente. A preferência fica local.
2. Só se houver mais de um fechamento suportado, perguntar pelo resultado. Salão começa com Agenda. “Também vendo produtos” fica no catálogo e usa crescimento explícito pelo titular. Não perguntar número de pessoas, endereço, sinal ou horários.
3. “Que nome seus clientes conhecem?” com exemplo do ramo. Na mesma tela mostrar ramo, resultado e ação “Alterar”. Voltar conserva nome, descarta respostas incompatíveis e nunca cria registro. “Criar negócio” faz um único pedido. Desabilitar durante envio. Em sucesso ir a `#inicio` do slug recebido. Eliminar a tela intermediária “Começar”. Em limite, preservar entrada e exibir destino autorizado.
4. Corpo final estrito `{ niche, name, answers, requestId }`. `answers` contém apenas escolhas de criação permitidas pelo pacote. Validar tipo, tamanho, valores e combinações obrigatórias no servidor. Não aceitar modelo arbitrário. `requestId` UUID gerado no cliente para a submissão. Reutilizar em repetição idêntica após falha de rede. Gerar outro depois de alteração consciente. Para criação, garantir unicidade por titular com chave opcional nas linhas antigas de `tenants` e hash do corpo canônico inicial. Mesmo ID e conteúdo devolvem o negócio criado se ainda autorizado. Mesmo ID com dados diferentes retorna conflito. Não usar nome como chave. Reconstrução exige também destino e verificação de vazio no banco. Nunca reconstruir com base só no nome.
5. Preservar geração de slug, limite de plano, isolamento e lote atômico. Negócio novo inicia com perfil público, sem conexão nem IA ativa. Não inserir automaticamente as sugestões em `catalog_items`. Renderizar sugestões do pacote em bloco separado, com chave estável por sugestão. Só ao confirmar uma ficha criar item real. Manter itens existentes, mesmo incompletos. Evitar repetir sugestão já adotada por chave gravada com o item e única no negócio quando presente. Em dados sem chave, omitir sugestão de mesmo nome normalizado na página, sem atualizar ou apagar o item.
6. Com negócio vazio, preservar “Refazer” no Início. Não apagar dados para satisfazer o critério. Ampliar proteção do rebuild para impedir perda de pessoas, escalas, integrações ou configurações operacionais já utilizadas. Não considerar a mera existência de linhas padrão automaticamente semeadas como trabalho do usuário. Revalidar dentro do lote de gravação.

## 04.2 Percurso do salão

Início abre “Qual serviço vamos testar?” com primeira sugestão de corte e alternativas, “Cadastrar outro serviço” e “Foto do catálogo”. A ficha aproveita nome, duração e retorno sugeridos. Preço nunca inventado. Ao informar Bia, confirmar escala e finalizar a ficha, dar a opção “Usar no atendimento e testar”. Reaproveitar os formulários de Serviços e Equipe, inclusive no celular. Não criar um segundo editor de onboarding.

Persistir na ordem dos vínculos válidos dos contratos atuais. Se serviço exigir profissional, concluir primeiro a pessoa e escala, depois vincular o serviço pelo editor existente. Se o serviço puder ficar incompleto, conservar seu ID até completar. Uma falha intermediária mantém as etapas salvas e permite retomar sem duplicar. A seleção via `/api/attendance/selection` só ocorre depois de elegibilidade confirmada. Não sobrescrever seleção existente. Ao adicionar, mostrar itens preservados e alcance antes de salvar.

Abrir Testar como cliente com pergunta sugerida “Quanto custa o corte e tem horário na sexta?”. Aguardar gesto para iniciar. Usar o motor real da aplicação com efeitos simulados. Sem reserva, envio ou pagamento reais. Mostrar como corrigir preço, horário e resposta. Depois oferecer conexão e revisão. Em ambiente de desenvolvimento usar dublês. A captura da prévia HTML não serve como resultado funcional.
