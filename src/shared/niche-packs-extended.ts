import type { NicheAnswers, NichePack, NicheQuestion } from './niche-pack-contract';

const yesNo = (id: string, text: string, fact: string, extra?: Partial<NicheQuestion>) =>
  ({ id, text, kind: 'yes_no', fact, ...extra }) satisfies NicheQuestion;

const ORDERS_NUMBERS = [
  'orders_today',
  'orders_open',
  'orders_revenue',
  'orders_prep_minutes',
] as const;

const QUOTES_NUMBERS = [
  'quotes_waiting',
  'quotes_sent',
  'quotes_approved_month',
  'quotes_approved_month_value',
] as const;

const CONSULTING_NUMBERS = ['new_contacts', 'converted', 'appointments_today'] as const;

const STORE_NUMBERS = ['orders_today', 'orders_revenue', 'new_contacts', 'sales_today'] as const;

export const consultingPack: NichePack = {
  id: 'consulting',
  ready: true,
  label: 'Consultor ou mentor',
  icon: 'funnel',
  health: false,
  presets: ['consultive_leads'],
  presetFor: () => 'consultive_leads',
  nameExample: 'Ex.: Mentoria Horizonte',
  outcomeSummary: 'Qualificação e reunião',
  questions: [
    yesNo(
      'offers_meeting',
      'Você marca uma conversa inicial com quem se qualifica?',
      'Marca conversa inicial com quem se qualifica: {value}.',
    ),
    {
      id: 'meeting_format',
      text: 'Como acontece a conversa inicial?',
      kind: 'choice',
      showIf: { question: 'offers_meeting', equals: true },
      options: [
        { value: 'online', label: 'Online por vídeo' },
        { value: 'in_person', label: 'Presencial' },
        { value: 'both', label: 'Online ou presencial' },
      ],
      fact: 'Formato da conversa inicial: {value}.',
    },
    yesNo(
      'shares_investment',
      'Você informa faixa de investimento antes da conversa?',
      'Informa faixa de investimento antes da conversa: {value}.',
    ),
    {
      id: 'investment_note',
      text: 'Qual faixa de investimento ou condição a IA pode informar?',
      kind: 'text',
      showIf: { question: 'shares_investment', equals: true },
      fact: 'Orientação sobre investimento: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'qualification',
      title: 'Qualificação e reunião',
      questions: ['offers_meeting', 'meeting_format', 'shares_investment', 'investment_note'],
    },
  ],
  suggestedOffers: [
    {
      name: 'Sessão de diagnóstico',
      category: 'Conversa inicial',
      offerKind: 'service',
      duration: '30 min',
      price_type: 'fixed',
    },
    {
      name: 'Consultoria individual',
      category: 'Consultoria',
      offerKind: 'service',
      duration: '1h',
      price_type: 'quote',
    },
    {
      name: 'Mentoria em acompanhamento',
      category: 'Mentoria',
      offerKind: 'service',
      duration: '1h',
      price_type: 'quote',
    },
  ],
  aiInstructions: [
    'Você atende uma consultoria ou mentoria: faça perguntas objetivas para entender o momento do cliente antes de passar para o consultor ou marcar uma reunião.',
    'Quando o atendimento for de repasse para a equipe ou consultor, colete os dados essenciais e encaminhe sem exigir escolha de horário na agenda.',
    'Só ofereça ou confirme agendamento de reunião quando houver profissional ativo com expediente disponível; sem profissional disponível, faça o repasse.',
    'Nunca prometa resultado garantido nem feche proposta personalizada sem validação do consultor.',
  ],
  graveCases: [
    'reclamação formal ou pedido urgente de cancelamento de contrato',
    'problema crítico em andamento com cliente ativo',
  ],
  homeNumbers: CONSULTING_NUMBERS,
  testConversations: [
    { message: 'Quero saber como funciona a mentoria para a minha empresa' },
    { message: 'Vocês têm horário para uma reunião amanhã?' },
    { message: 'Preciso falar urgente sobre um problema no meu contrato', grave: true },
  ],
};

export const serviceProviderPack: NichePack = {
  id: 'service_provider',
  ready: true,
  label: 'Prestador de serviços',
  icon: 'receipt',
  health: false,
  presets: ['quotes_services'],
  presetFor: () => 'quotes_services',
  nameExample: 'Ex.: Alfa Serviços',
  outcomeSummary: 'Pedidos de orçamento',
  questions: [
    yesNo(
      'accepts_photos',
      'Ajuda quando o cliente manda foto ou vídeo para montar o orçamento?',
      'Aceita foto ou vídeo para facilitar o orçamento: {value}.',
    ),
    yesNo(
      'technical_visit',
      'Você faz visita técnica antes de fechar o orçamento?',
      'Faz visita técnica antes de fechar: {value}.',
    ),
    {
      id: 'service_area',
      text: 'Em quais cidades ou bairros você atende?',
      kind: 'text',
      fact: 'Região de atendimento: {value}.',
    },
    {
      id: 'quote_turnaround',
      text: 'Em quanto tempo você costuma enviar o orçamento?',
      kind: 'text',
      fact: 'Prazo médio para enviar o orçamento: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'quotes',
      title: 'Como você orça',
      questions: ['accepts_photos', 'technical_visit', 'service_area', 'quote_turnaround'],
    },
  ],
  suggestedOffers: [
    {
      name: 'Instalação',
      category: 'Serviços',
      offerKind: 'quote_service',
      price_type: 'quote',
    },
    {
      name: 'Manutenção',
      category: 'Serviços',
      offerKind: 'quote_service',
      price_type: 'quote',
    },
    {
      name: 'Reparo sob medida',
      category: 'Serviços',
      offerKind: 'quote_service',
      price_type: 'quote',
    },
    {
      name: 'Visita técnica',
      category: 'Avaliação',
      offerKind: 'quote_service',
      price_type: 'from',
    },
  ],
  aiInstructions: [
    'Você atende um prestador de serviços sob orçamento: colete as informações do serviço, peça fotos quando ajudarem e encaminhe para o prestador montar o valor.',
    'Nunca invente nem feche o preço final de um orçamento sob medida; explique que o valor exato será enviado após análise das informações.',
    'Se houver sinal para aprovar ou validade do orçamento cadastrados, informe exatamente o que foi combinado.',
  ],
  graveCases: [
    'vazamento grave, curto-circuito ou risco de acidente no local',
    'reclamação urgente sobre serviço recém-executado',
  ],
  homeNumbers: QUOTES_NUMBERS,
  testConversations: [
    {
      message: 'Oi, preciso de um orçamento para instalar um equipamento aqui. Posso mandar foto?',
    },
    { message: 'Quanto fica exatamente para fazer o reparo hoje?' },
    {
      message: 'Começou a sair fumaça da instalação que fizeram ontem, preciso de ajuda agora',
      grave: true,
    },
  ],
};

export const pizzeriaPack: NichePack = {
  id: 'pizzeria',
  ready: true,
  label: 'Pizzaria',
  icon: 'bag',
  health: false,
  presets: ['orders_menu'],
  presetFor: () => 'orders_menu',
  nameExample: 'Ex.: Pizzaria da Praça',
  outcomeSummary: 'Pedidos pelo cardápio',
  questions: [
    yesNo('half_and_half', 'Você monta pizza meio a meio?', 'Permite pizza meio a meio: {value}.'),
    {
      id: 'half_price_rule',
      text: 'Como cobra a pizza meio a meio?',
      kind: 'choice',
      showIf: { question: 'half_and_half', equals: true },
      options: [
        { value: 'highest', label: 'Pelo sabor mais caro' },
        { value: 'average', label: 'Pela média dos sabores' },
      ],
      fact: 'Cobrança de pizza meio a meio: {value}.',
    },
    yesNo('stuffed_crust', 'Você oferece borda recheada?', 'Oferece borda recheada: {value}.'),
  ],
  settingsSections: [
    {
      id: 'menu_rules',
      title: 'Cardápio e montagem',
      questions: ['half_and_half', 'half_price_rule', 'stuffed_crust'],
    },
  ],
  suggestedOffers: [
    {
      name: 'Pizza Margherita',
      category: 'Pizzas salgadas',
      offerKind: 'order_item',
      price_type: 'by_option',
    },
    {
      name: 'Pizza Calabresa',
      category: 'Pizzas salgadas',
      offerKind: 'order_item',
      price_type: 'by_option',
    },
    {
      name: 'Pizza Portuguesa',
      category: 'Pizzas salgadas',
      offerKind: 'order_item',
      price_type: 'by_option',
    },
    {
      name: 'Pizza Chocolate',
      category: 'Pizzas doces',
      offerKind: 'order_item',
      price_type: 'by_option',
    },
    { name: 'Refrigerante 2L', category: 'Bebidas', offerKind: 'order_item', price_type: 'fixed' },
  ],
  aiInstructions: [
    'Você atende uma pizzaria: ajude o cliente a escolher tamanho, sabores (incluindo meio a meio quando permitido), borda e adicionais do cardápio.',
    'Sempre use o cálculo oficial do pedido com os preços do cardápio, adicionais e taxa de entrega da zona; nunca invente total nem ignore área fora de entrega.',
    'Se o endereço estiver fora da área de entrega, informe com clareza e ofereça retirada no balcão se estiver disponível.',
  ],
  graveCases: [
    'alergia grave ou alimento com problema sério',
    'pedido pago que não chegou muito depois do prazo',
  ],
  homeNumbers: ORDERS_NUMBERS,
  testConversations: [
    { message: 'Quero uma pizza grande meio calabresa meio margherita com borda de catupiry' },
    { message: 'Vocês entregam no bairro Jardim Sul e qual a taxa?' },
    { message: 'Meu pedido chegou errado e com alergia ao ingrediente', grave: true },
  ],
};

export const burgerShopPack: NichePack = {
  id: 'burger_shop',
  ready: true,
  label: 'Fast-food',
  icon: 'bag',
  health: false,
  presets: ['orders_menu'],
  presetFor: () => 'orders_menu',
  nameExample: 'Ex.: Brasa Burger',
  outcomeSummary: 'Pedidos rápidos e combos',
  questions: [
    yesNo('has_combos', 'Você vende combos com batata e bebida?', 'Vende combos: {value}.'),
    yesNo(
      'custom_point',
      'O cliente pode escolher o ponto da carne ou tirar ingredientes?',
      'Permite escolher ponto e observações no lanche: {value}.',
    ),
  ],
  settingsSections: [
    {
      id: 'combos',
      title: 'Combos e preparo',
      questions: ['has_combos', 'custom_point'],
    },
  ],
  suggestedOffers: [
    { name: 'Burger Clássico', category: 'Lanches', offerKind: 'order_item', price_type: 'fixed' },
    { name: 'Combo Duplo', category: 'Combos', offerKind: 'order_item', price_type: 'by_option' },
    {
      name: 'Batata Frita',
      category: 'Acompanhamentos',
      offerKind: 'order_item',
      price_type: 'fixed',
    },
    {
      name: 'Refrigerante lata',
      category: 'Bebidas',
      offerKind: 'order_item',
      price_type: 'fixed',
    },
  ],
  aiInstructions: [
    'Você atende uma lanchonete/fast-food: monte lanches, combos e opcionais respeitando os limites mínimos e máximos de cada grupo do cardápio.',
    'Na retirada no balcão não cobre taxa de entrega; na entrega use sempre a taxa da zona cadastrada.',
    'O total do pedido segue sempre o cálculo do cardápio e dos adicionais escolhidos.',
  ],
  graveCases: [
    'reação alérgica ou problema sério de higiene no alimento',
    'pedido pago atrasado sem retorno',
  ],
  homeNumbers: ORDERS_NUMBERS,
  testConversations: [
    { message: 'Quero um Combo Duplo com adicional de bacon para retirar no balcão' },
    { message: 'Posso colocar 5 molhos grátis no combo?' },
    { message: 'Veio ingrediente que tenho alergia no meu lanche', grave: true },
  ],
};

export const neighborhoodStorePack: NichePack = {
  id: 'neighborhood_store',
  ready: true,
  label: 'Loja de produtos',
  icon: 'tag',
  health: false,
  presets: ['orders_retail', 'link_sales'],
  creationQuestions: ['checkout_mode'],
  presetFor: (answers: NicheAnswers) =>
    answers.checkout_mode === 'website' ? 'link_sales' : 'orders_retail',
  nicheTemplateFor: (answers: NicheAnswers) =>
    answers.checkout_mode === 'website' ? 'online_store' : 'neighborhood_store',
  nameExample: 'Ex.: Loja Central',
  outcomeSummary: 'Pedidos ou venda por link',
  questions: [
    {
      id: 'checkout_mode',
      text: 'Como o cliente conclui a compra?',
      kind: 'choice',
      required: true,
      options: [
        { value: 'conversation', label: 'Faz o pedido aqui' },
        { value: 'website', label: 'Vai para o site' },
      ],
      fact: 'Fechamento da compra: {value}.',
    },
    yesNo(
      'local_delivery',
      'Você faz entrega na região ou retirada na loja?',
      'Faz entrega local ou retirada na loja: {value}.',
      { showIf: { question: 'checkout_mode', equals: 'conversation' } },
    ),
    {
      id: 'exchange_policy',
      text: 'Como funciona troca ou devolução na loja?',
      kind: 'text',
      fact: 'Política de troca e devolução: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'store_sales',
      title: 'Como a loja vende',
      questions: ['local_delivery', 'exchange_policy'],
    },
  ],
  suggestedOffers: [
    { name: 'Produto destaque', category: 'Destaques', offerKind: 'product', price_type: 'fixed' },
    { name: 'Kit promocional', category: 'Kits', offerKind: 'product', price_type: 'fixed' },
    {
      name: 'Novidade da semana',
      category: 'Lançamentos',
      offerKind: 'product',
      price_type: 'fixed',
    },
  ],
  aiInstructions: [
    'Você atende uma loja de produtos: tire dúvidas sobre preço, variações, disponibilidade e política de troca usando apenas o catálogo cadastrado.',
    'Quando a loja fecha pedidos na conversa, monte o pedido com entrega ou retirada e pagamento combinado; quando fecha no site, envie apenas o link oficial do produto elegível.',
    'Nunca misture pedido na conversa com envio de link de compra nem invente estoque ou prazo não cadastrado.',
  ],
  graveCases: [
    'produto com defeito grave ou avaria na entrega',
    'cobrança duplicada ou problema urgente com envio',
  ],
  homeNumbers: STORE_NUMBERS,
  testConversations: [
    { message: 'Vocês têm esse produto disponível e como faço para comprar?' },
    { message: 'Qual o prazo de entrega e como funciona troca?' },
    { message: 'Recebi o produto quebrado e fui cobrado duas vezes', grave: true },
  ],
};
