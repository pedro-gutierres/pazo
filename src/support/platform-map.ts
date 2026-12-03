// Mapa do painel do Pazo para o assistente de suporte: telas, caminhos e glossário em linguagem
// simples. O teste de suporte confere que todo item do menu lateral tem uma entrada aqui.

export interface PlatformScreen {
  /** Rotas do painel (hash) que levam a esta tela. */
  tabs: string[];
  name: string;
  where: string;
  purpose: string;
  tasks?: string;
}

export const platformScreens: PlatformScreen[] = [
  {
    tabs: ['overview'],
    name: 'Visão geral',
    where: 'primeiro item do menu lateral (ou clicando na logo)',
    purpose:
      'resumo da conta: os negócios da conta, os resultados de cada um e o uso de respostas da IA no mês. Enquanto um negócio não está com a IA ligada, aparece no topo o guia "Primeiros passos" com a ordem: Configurações, Catálogo, Regras (e simulador), conexão do WhatsApp ou Instagram e Ativação; ele some quando a IA é ligada.',
    tasks:
      'criar um novo negócio, ver quantas respostas da IA já foram usadas e limitar o uso por negócio.',
  },
  {
    tabs: ['equipe'],
    name: 'Equipe',
    where: 'menu lateral, logo abaixo de Visão geral (só para o titular)',
    purpose:
      'convidar atendentes e gestores, escolher o papel de cada um e quais negócios cada pessoa pode acessar. Também define o portal da equipe, o endereço próprio onde a equipe faz login.',
  },
  {
    tabs: ['conversas', 'conversas/instagram', 'chat', 'whatsapp-conversas', 'instagram-conversas'],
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
      'quadro com os contatos organizados em estágios (os padrões são Novo, Qualificando, Agendado, Fechado e Perdido, e dá para personalizar). O Pazo move os leads sozinho: para Qualificando quando o cliente responde a primeira pergunta de qualificação, para Agendado quando a IA agenda, para Fechado quando a venda é registrada e para Perdido quando o cliente não comparece ou passa 15 dias sem responder. Cliente perdido que volta a escrever volta para Novo, e cliente que já comprou e demonstra nova compra (agenda, responde a qualificação ou avisa um pagamento) abre um novo ciclo; as compras anteriores aparecem como "Já comprou". Quando um cliente diz na conversa que pagou um produto, a IA avisa a equipe sem confirmar o pagamento, e o aviso aparece em "Pagamentos informados", no topo do Funil, para alguém conferir e confirmar. Mostra resultados como leads recebidos, agendamentos e vendas registradas.',
    tasks:
      'mover contatos entre estágios, registrar uma venda, marcar como perdido com motivo e gerenciar os estágios.',
  },
  {
    tabs: ['agenda'],
    name: 'Agenda',
    where: 'menu lateral > Agenda',
    purpose:
      'calendário com os agendamentos feitos pela IA ou pela equipe, confirmações e horários bloqueados (folgas, feriados, compromissos). Quando um horário passa, ele aparece em "Para confirmar": o negócio diz se o atendimento aconteceu e foi pago, ainda não pagou (fica em "A receber") ou se o cliente não compareceu, e o Pazo registra a venda com o preço do catálogo e atualiza o funil. O que ninguém confirmar em 14 dias é concluído sem venda, com uma nota.',
  },
  {
    tabs: ['agenda/profissionais'],
    name: 'Profissionais',
    where: 'menu lateral > Agenda > Profissionais',
    purpose:
      'cadastro de quem atende: dias e horários de trabalho, intervalo e quais serviços cada profissional faz. A IA usa esses horários para agendar.',
  },
  {
    tabs: ['followup'],
    name: 'Follow-up',
    where: 'menu lateral > Follow-up',
    purpose:
      'mensagens automáticas para retomar contatos que pararam de responder. Monta-se uma sequência de passos (quanto tempo esperar e o que enviar). No WhatsApp, depois de 24 horas sem resposta só é possível enviar modelos aprovados pela Meta.',
  },
  {
    tabs: ['regras'],
    name: 'Regras',
    where: 'menu lateral > Regras',
    purpose:
      'onde se define como a IA atende. Cada regra tem um objetivo (Agendar serviço, Qualificar e encaminhar, Vender produto ou Prestar suporte geral), os serviços ou produtos que ela oferece, perguntas frequentes, respostas para objeções e o jeito de falar (tom, emojis, preços).',
    tasks:
      'criar ou editar uma regra e testar com "Simular rascunho" antes de usar com clientes de verdade. Em Qualificar e encaminhar, você cadastra as perguntas de qualificação e escolhe o tipo de encaminhamento: enviar ao lead o WhatsApp de quem vai continuar o atendimento (por exemplo, o closer) ou agendar uma reunião no Google Meet ou no Zoom na agenda dos closers escolhidos.',
  },
  {
    tabs: ['ativacao'],
    name: 'Ativação',
    where: 'menu lateral > Ativação',
    purpose:
      'liga ou desliga a IA em cada canal e escolhe qual regra vale para o WhatsApp e qual para o Instagram. Mostra o que ainda falta configurar para a IA poder atender.',
  },
  {
    tabs: ['offers', 'catalogo/produtos', 'catalogo/servicos'],
    name: 'Catálogo',
    where: 'menu lateral > Catálogo (abas Serviços e Produtos)',
    purpose:
      'cadastro do que o negócio oferece. Serviços são o que a IA pode agendar (duração, preço, quem atende, pagamento antecipado). Produtos são o que se vende ou se entrega de graça (por exemplo, um e-book de brinde), por link ou com instruções; o produto gratuito usa um link de entrega no lugar do link de pagamento. As regras só usam itens do catálogo.',
  },
  {
    tabs: ['whatsapp-conexao', 'settings'],
    name: 'WhatsApp (conexão)',
    where: 'menu lateral > WhatsApp',
    purpose:
      'conecta o número de WhatsApp Business à plataforma pelo login da Meta e mostra o status da conexão.',
  },
  {
    tabs: ['instagram-conexao'],
    name: 'Instagram (conexão)',
    where: 'menu lateral > Instagram',
    purpose:
      'conecta a conta profissional do Instagram (ligada a uma Página do Facebook) para a IA responder no Direct.',
  },
  {
    tabs: ['tracking'],
    name: 'Tráfego & Integrações',
    where: 'menu lateral > Tráfego & Integrações',
    purpose:
      'para quem anuncia: identifica quais conversas vieram de anúncios, envia conversões para a Meta pela CAPI (para os anúncios aprenderem quem compra), escolhe quais eventos enviar e manda eventos para outras ferramentas por webhook.',
    tasks:
      'conferir se está funcionando com o botão "Testar envio na Meta" e com o "Histórico de disparos", que mostra cada envio e se deu certo; criar regras de rastreamento por mensagem para identificar a origem de contatos. O evento de lead de anúncio só é enviado para conversas que começaram num anúncio; eventos como agendamento e venda podem ser enviados também para contatos orgânicos.',
  },
  {
    tabs: ['workspace-settings'],
    name: 'Configurações',
    where: 'último item do menu lateral',
    purpose:
      'dados do negócio que a IA usa para responder: nome, como se apresenta, se trabalha sozinho ou com equipe, endereço, horários, atendimento online e informações de saúde quando for o caso. Um alerta aparece no ícone quando falta algo importante.',
  },
  {
    tabs: ['account'],
    name: 'Conta',
    where: 'ícone de pessoa no canto superior direito > Conta',
    purpose: 'dados pessoais, e-mail e senha de acesso.',
  },
  {
    tabs: ['plan'],
    name: 'Plano',
    where: 'ícone de pessoa no canto superior direito > Plano (só para o titular)',
    purpose: 'assinatura, forma de pagamento, faturas e cotas de uso do plano.',
  },
];

export const platformGlossary: [term: string, meaning: string][] = [
  [
    'Negócio (às vezes chamado de workspace)',
    'cada empresa atendida na conta, com canais, conversas e configurações próprias.',
  ],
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
  const clean = tab.replace(/^#/, '');
  return platformScreens.find((screen) => screen.tabs.includes(clean));
}
