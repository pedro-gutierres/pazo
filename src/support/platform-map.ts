// Mapa do painel do Pazo para o assistente de suporte: telas, caminhos e glossário em linguagem
// simples. O teste de suporte confere que todo item do menu lateral tem uma entrada aqui.

export interface PlatformScreen {
  /** Abas do painel que mostram esta tela. */
  tabs: string[];
  name: string;
  where: string;
  purpose: string;
  tasks?: string;
}

export const platformScreens: PlatformScreen[] = [
  {
    tabs: ['overview'],
    name: 'Meus negócios',
    where:
      'botão Conta, no alto da tela > Meus negócios (ou, dentro de um negócio, clicar no nome dele, no topo do menu lateral, e em "Ver todos os negócios")',
    purpose:
      'os negócios da conta em lista (quem precisa de atenção vem primeiro), com o nome e como cada um está: Atendendo, Pausado, Em preparação ou Precisa de atenção. Negócios arquivados ficam no fim da página, em "Arquivados", com "Trazer de volta" e "Excluir", que apaga tudo de vez e pede o nome do negócio para confirmar. Quem também trabalha na equipe de outra conta vê ali o endereço dela. Quem tem um negócio só entra direto nele ao fazer login.',
    tasks:
      'criar um novo negócio pela linha "Novo negócio" da lista (ou pelo endereço /novo-negocio), arquivar um negócio e definir um limite de respostas da IA por mês para cada um (com 2 negócios ou mais), pelos três pontinhos do negócio.',
  },
  {
    tabs: ['inicio'],
    name: 'Início',
    where:
      'menu lateral > Início (primeiro item dentro do negócio; para quem cuida do negócio e, só com os números do dia, para quem entra como cliente)',
    purpose:
      'antes de a IA atender, mostra os 3 ou 4 passos que faltam para este tipo de negócio (por exemplo: horários, serviços, testar como cliente, conectar e ligar a IA), cada um com um botão que leva direto à tela certa. Depois que a IA atende, mostra o dia em gráfico (os horários, os pedidos por hora, as vendas da semana, os orçamentos ou os contatos, conforme o negócio), "Precisa de você" (caso urgente, dúvida que a IA não soube responder, conversa esperando alguém, Pix para conferir, orçamento esperando preço, canal desconectado, IA pausada), com um botão em cada um, e os gráficos da semana.',
    tasks:
      'seguir o próximo passo até a IA atender, responder às dúvidas da IA ali mesmo e ver como está o dia. Para pausar ou ligar a IA, use Atendimento; para fechar a agenda de todos num dia, use Horários bloqueados, na Agenda, com "Todos". Enquanto o negócio está vazio, "Não era bem isso? Conte de novo" refaz as perguntas e monta o negócio de novo. Quem só trabalha com horário marcado pode passar a vender produtos por "Quer vender produtos por aqui também?" (também na página Serviços).',
  },
  {
    tabs: ['acessos'],
    name: 'Pessoas e acessos',
    where: 'botão Conta, no alto da tela > Pessoas e acessos (só para quem criou a conta)',
    purpose:
      'ver quem entra no Pazo e, em "Convidar pessoa", convidar alguém para "Só acompanhar" (vê os números do dia, as conversas e o dia a dia, sem responder nem mudar nada) ou "Cuidar do negócio", escolhendo os negócios liberados. No botão de três pontos ao lado de cada nome dá para mudar o acesso, remover a pessoa, reenviar ou cancelar o convite. O endereço por onde a equipe entra é criado no primeiro convite e pode ser trocado embaixo da lista. Quem cuida do negócio de outra empresa cria o negócio na própria conta e convida a pessoa para só acompanhar. Quem atende dentro de um negócio, com horários e serviços, fica em Equipe, no menu do negócio.',
  },
  {
    tabs: ['conversas'],
    name: 'Conversas',
    where: 'menu lateral > Conversas',
    purpose:
      'caixa de entrada com as conversas do WhatsApp e do Instagram. Dá para ler o que a IA respondeu, assumir a conversa manualmente, pausar a IA só para aquele contato (quando a IA transfere para a equipe e ninguém responde em 12 h, ela volta a atender sozinha; a pausa manual só sai quando alguém reativa) e ver a origem do contato e a qualificação.',
  },
  {
    tabs: ['crm'],
    name: 'Funil',
    where: 'menu lateral > Funil',
    purpose:
      'quadro com os contatos organizados em estágios (os padrões são Novo, Qualificando, Agendado, Fechado e Perdido, e dá para personalizar). O Pazo move os contatos sozinho: para Qualificando quando o cliente responde a primeira pergunta de qualificação, para Agendado quando a IA agenda, para Fechado quando a venda é registrada e para Perdido quando o cliente não comparece ou passa 15 dias sem responder. Cliente perdido que volta a escrever volta para Novo, e cliente que já comprou e demonstra nova compra (agenda, responde a qualificação ou avisa um pagamento) entra de novo no quadro; as compras anteriores aparecem como "Já comprou". Quando um cliente diz na conversa que pagou um produto, a IA avisa a equipe sem confirmar o pagamento, e o aviso aparece em "Pagamentos informados", no topo do Funil, para alguém conferir e confirmar. Mostra resultados como contatos recebidos, agendamentos e vendas registradas.',
    tasks:
      'mover contatos entre estágios, registrar uma venda, marcar como perdido com motivo e gerenciar os estágios.',
  },
  {
    tabs: ['pedidos'],
    name: 'Pedidos',
    where: 'menu lateral > Pedidos',
    purpose:
      'quadro de pedidos organizados em colunas (Novos, Preparando, Saiu ou Pronto e Entregues), com avanço em um toque, aviso sonoro, impressão do pedido e conferência de comprovantes Pix. Pedidos marcados para pagar na entrega ficam pagos automaticamente ao concluir.',
    tasks:
      'avançar pedidos de coluna, anotar pedido manual, imprimir a comanda e confirmar pagamentos Pix informados pelos clientes.',
  },
  {
    tabs: ['orcamentos'],
    name: 'Orçamentos',
    where: 'menu lateral > Orçamentos',
    purpose:
      'quadro dos pedidos de orçamento em colunas (Esperando preço, Enviados, Aprovados e Concluídos, mais Recusados). A IA coleta o caso com as perguntas de cada serviço, junta fotos e áudios e nunca inventa preço. O dono responde o valor (uma ou mais opções, com uma observação) e o cliente recebe o orçamento na conversa, com validade e condições. Se o cliente não responde, a IA lembra uma vez no dia seguinte. No aceite, se o negócio pede sinal, a IA manda o Pix e o comprovante fica para o dono conferir. A data combinada é anotada no próprio orçamento.',
    tasks:
      'responder o preço, marcar como aprovado ou concluído, anotar a data combinada, recusar e confirmar o sinal Pix informado pelo cliente.',
  },
  {
    tabs: ['agenda'],
    name: 'Agenda',
    where: 'menu lateral > Agenda',
    purpose:
      'calendário com os agendamentos feitos pela IA ou pela equipe, confirmações e horários bloqueados (folgas, feriados, compromissos). Quando um horário passa, ele aparece em "Para confirmar": o negócio diz se o atendimento aconteceu e foi pago, ainda não pagou (fica em "A receber") ou se o cliente não compareceu, e o Pazo registra a venda com o preço do catálogo e atualiza o funil. O que ninguém confirmar em 14 dias é concluído sem venda, com uma nota.',
  },
  {
    tabs: ['pessoas'],
    name: 'Equipe',
    where: 'menu lateral > Equipe',
    purpose:
      'cadastro de quem atende no negócio: dias e horários de trabalho, intervalo, papéis e quais serviços cada pessoa faz. A IA usa esses horários para agendar. Estar na Equipe não dá acesso ao Pazo: para isso, o convite é em Pessoas e acessos.',
  },
  {
    tabs: ['followup'],
    name: 'Follow-up',
    where: 'menu lateral > Follow-up',
    purpose:
      'mensagens automáticas para retomar contatos que pararam de responder. Monta-se uma sequência de passos (quanto tempo esperar e o que enviar). No WhatsApp, depois de 24 horas sem resposta só é possível enviar modelos aprovados pela Meta.',
  },
  {
    tabs: ['atendimento'],
    name: 'Atendimento',
    where: 'menu lateral > Atendimento',
    purpose:
      'onde se liga ou pausa a IA no WhatsApp e no Instagram, se define o que ela oferece, o jeito de falar, perguntas frequentes e objeções, e se testa a conversa como se fosse um cliente. Em negócios consultivos, também ficam aqui as regras de qualificação e encaminhamento.',
    tasks:
      'ligar ou pausar a IA em cada canal, ajustar ofertas e preferências, criar ou editar regras no Consultivo e testar com "Testar como cliente" ou "Simular rascunho" antes de atender clientes de verdade.',
  },
  {
    tabs: ['servicos', 'produtos', 'cardapio'],
    name: 'Catálogo',
    where:
      'menu lateral > Serviços, Produtos ou Cardápio (cada negócio tem as páginas do que vende; o nome acompanha o nicho, como Consultas ou Imóveis)',
    purpose:
      'cadastro do que o negócio oferece, em páginas separadas, cada uma com os campos dela. Serviços são o que a IA pode agendar (duração, preço, quem atende, pagamento antecipado). Produtos são o que se vende ou se entrega de graça (por exemplo, um e-book de brinde), por link ou com instruções; o produto gratuito usa um link de entrega no lugar do link de pagamento, e quem vende só pelo link precisa do link em todo produto. Cardápio (e os produtos da loja de bairro) tem preço fixo ou pelas opções, seção e as opções do item: tamanhos, sabores, meio a meio e adicionais. Dá para enviar uma foto da tabela ou do cardápio para a IA extrair os itens e revisar antes de salvar. A IA só oferece e agenda itens cadastrados.',
  },
  {
    tabs: ['conexoes'],
    name: 'Conexões',
    where: 'menu lateral > Conexões',
    purpose:
      'conecta o WhatsApp Business e o Instagram profissional do negócio e concentra integrações e webhooks (em Avançado).',
  },
  {
    tabs: ['tracking'],
    name: 'Tráfego',
    where: 'menu lateral > Tráfego',
    purpose:
      'para quem anuncia: identifica quais conversas vieram de anúncios, envia conversões para a Meta pela CAPI (para os anúncios aprenderem quem compra) e escolhe quais avisos enviar.',
    tasks:
      'conferir se está funcionando com o botão "Mandar um teste", em Avançado, e com "Eventos enviados", que mostra cada envio e se deu certo; criar frases de campanha para identificar a origem de contatos. O aviso de contato de anúncio só é enviado para conversas que começaram num anúncio; agendamentos e vendas podem ser enviados também para contatos orgânicos.',
  },
  {
    tabs: ['workspace-settings'],
    name: 'Configurações',
    where: 'menu lateral > Configurações (último item)',
    purpose:
      'dados do negócio que a IA usa para responder (nome, apresentação, equipe, endereço, horários, atendimento online e orientações de saúde quando aplicável), Recebimentos (chave Pix e Mercado Pago), Mais ferramentas (Funil, Follow-up e Tráfego) e arquivar o negócio. Um alerta aparece no ícone quando falta algo importante.',
  },
  {
    tabs: ['account'],
    name: 'Meus dados',
    where: 'botão Conta, no alto da tela > Meus dados',
    purpose:
      'nome, e-mail, senha, "Sair de todos os aparelhos" e "Excluir minha conta" (leva às instruções do pedido).',
    tasks:
      'para trocar o e-mail, a pessoa informa a senha e digita o código enviado ao e-mail novo; a aparência do painel (Sistema, Claro ou Escuro) fica em botão Conta > Aparência; em Sistema, acompanha o aparelho da pessoa.',
  },
  {
    tabs: ['plan'],
    name: 'Plano e cobrança',
    where: 'botão Conta, no alto da tela > Plano e cobrança (só para quem criou a conta)',
    purpose:
      'plano atual e próxima cobrança, uso do mês (com mais de um negócio, tocar numa barra mostra quanto cada um gastou), botão Mudar de plano, cartões salvos (adicionar, escolher o principal, remover) e faturas. Desativar a renovação fica no menu ⋯ ao lado de Mudar de plano.',
  },
];

export const platformGlossary: [term: string, meaning: string][] = [
  ['Negócio', 'cada empresa atendida na conta, com canais, conversas e configurações próprias.'],
  ['Regra', 'o "roteiro" que diz à IA o que ela deve buscar na conversa e como falar.'],
  ['Lead', 'pessoa interessada que entrou em contato.'],
  [
    'Qualificar',
    'fazer algumas perguntas para saber se o contato tem o perfil antes de passar para a equipe.',
  ],
  ['Encaminhar (handoff)', 'a IA passa a conversa para uma pessoa da equipe.'],
  ['Funil (CRM)', 'quadro que mostra em que etapa cada contato está, do primeiro contato à venda.'],
  ['Follow-up', 'mensagem automática para retomar quem parou de responder.'],
  [
    'Modelo aprovado pela Meta (template)',
    'mensagem pré-aprovada que o WhatsApp exige para escrever depois de 24 horas sem resposta do cliente.',
  ],
  [
    'CAPI (Conversões da Meta)',
    'envio das vendas e agendamentos para a Meta, para os anúncios encontrarem pessoas parecidas com quem compra.',
  ],
  ['Webhook', 'aviso automático que o Pazo manda para outra ferramenta quando algo acontece.'],
  [
    'Simular rascunho',
    'conversar com a IA como se fosse um cliente, para testar a regra antes de ativá-la.',
  ],
];

export function platformGuide(): string {
  const screens = platformScreens.map(
    (screen) =>
      `- ${screen.name} (${screen.where}): ${screen.purpose}${screen.tasks ? ` Dá para: ${screen.tasks}` : ''}`,
  );
  const glossary = platformGlossary.map(([term, meaning]) => `- ${term}: ${meaning}`);
  return [
    'TELAS DO PAINEL',
    ...screens,
    '',
    'GLOSSÁRIO (termo e explicação simples)',
    ...glossary,
  ].join('\n');
}

export function screenForTab(tab: unknown): PlatformScreen | undefined {
  if (typeof tab !== 'string' || tab.length > 60) return undefined;
  return platformScreens.find((screen) => screen.tabs.includes(tab));
}
