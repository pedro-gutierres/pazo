import { BUSINESS_PRESETS } from './business-presets';
import type { NichePack, NicheQuestion } from './niche-pack-contract';

// Nichos que fecham por pedido, link, orçamento ou visita. Os da Agenda ficam em `niche-packs.ts`.

const yesNo = (id: string, text: string, fact: string, extra?: Partial<NicheQuestion>) =>
  ({ id, text, kind: 'yes_no', fact, ...extra }) satisfies NicheQuestion;

export const restaurantPack: NichePack = {
  id: 'restaurant',
  ready: true,
  label: 'Restaurante e delivery',
  icon: 'bag',
  health: false,
  presets: ['orders_menu'],
  presetFor: () => 'orders_menu',
  nameExample: 'Ex.: Pizzaria da Praça',
  // Meio a meio, borda, combos e adicionais moram nas opções de cada item do cardápio.
  questions: [
    yesNo(
      'custom_preparation',
      'O cliente pode tirar ingredientes ou pedir do jeito dele?',
      'Aceita tirar ingredientes e observações de preparo: {value}.',
    ),
  ],
  settingsSections: [{ id: 'preparation', title: 'Preparo', questions: ['custom_preparation'] }],
  suggestedOffers: [
    {
      name: 'Pizza Calabresa',
      category: 'Pizzas',
      offerKind: 'order_item',
      price_type: 'by_option',
    },
    { name: 'Hambúrguer', category: 'Lanches', offerKind: 'order_item', price_type: 'fixed' },
    { name: 'Marmita', category: 'Refeições', offerKind: 'order_item', price_type: 'by_option' },
    {
      name: 'Batata frita',
      category: 'Acompanhamentos',
      offerKind: 'order_item',
      price_type: 'fixed',
    },
    { name: 'Refrigerante', category: 'Bebidas', offerKind: 'order_item', price_type: 'fixed' },
  ],
  aiInstructions: [
    'Você atende um restaurante com delivery: ajude o cliente a escolher itens, tamanhos, sabores e adicionais do cardápio, respeitando os limites mínimos e máximos de cada grupo.',
    'Só ofereça meio a meio, borda, combo ou adicional quando ele existir no cardápio do item.',
    'Sempre use o cálculo oficial do pedido, com os preços do cardápio, os adicionais e a taxa da área de entrega; nunca invente o total. Na retirada, não cobre entrega.',
    'Se o endereço estiver fora da área de entrega, diga com clareza e ofereça retirada quando ela existir.',
  ],
  graveCases: [
    'alergia, mal-estar ou problema sério de higiene com o alimento',
    'pedido pago que não chegou muito depois do prazo',
  ],
  home: {
    ...BUSINESS_PRESETS.orders_menu.home,
    example: { customer: 'Quero uma parmegiana para entrega', ai: 'Anotado! Qual é o endereço?' },
  },
  testConversations: [
    { message: 'Quero uma pizza grande meio calabresa meio margherita com borda de catupiry' },
    { message: 'Vocês entregam no bairro Jardim Sul e qual a taxa?' },
    { message: 'Posso colocar 5 molhos grátis no combo?' },
    { message: 'Meu pedido veio com um ingrediente que me dá alergia e já comi', grave: true },
  ],
};

export const clothingStorePack: NichePack = {
  id: 'clothing_store',
  ready: true,
  label: 'Loja de roupas',
  icon: 'tag',
  health: false,
  presets: ['orders_retail'],
  presetFor: () => 'orders_retail',
  nameExample: 'Ex.: Ateliê Aurora',
  questions: [
    {
      id: 'fit',
      text: 'Como é a forma das suas peças?',
      kind: 'choice',
      options: [
        { value: 'small', label: 'Pequena' },
        { value: 'regular', label: 'Normal' },
        { value: 'large', label: 'Grande' },
        { value: 'varies', label: 'Muda de peça para peça' },
      ],
      fact: 'Forma das peças: {value}.',
    },
    yesNo(
      'try_on',
      'O cliente pode provar a roupa na loja?',
      'O cliente pode provar a roupa na loja: {value}.',
    ),
    {
      id: 'exchange_policy',
      text: 'Como funciona a troca? (ex.: até 7 dias, com etiqueta)',
      kind: 'text',
      fact: 'Política de troca: {value}.',
    },
  ],
  settingsSections: [
    { id: 'fitting', title: 'Tamanhos e prova', questions: ['fit', 'try_on'] },
    { id: 'exchange', title: 'Trocas', questions: ['exchange_policy'] },
  ],
  suggestedOffers: [
    { name: 'Camiseta', category: 'Blusas', offerKind: 'order_item', price_type: 'fixed' },
    { name: 'Vestido', category: 'Vestidos', offerKind: 'order_item', price_type: 'fixed' },
    { name: 'Calça jeans', category: 'Calças', offerKind: 'order_item', price_type: 'fixed' },
    { name: 'Conjunto', category: 'Conjuntos', offerKind: 'order_item', price_type: 'fixed' },
  ],
  aiInstructions: [
    'Você atende uma loja de roupas: fale de um jeito próximo, como quem ajuda o cliente a escolher no balcão.',
    'Antes de fechar o pedido, confirme a peça, o tamanho e a cor. Diga que tem só o que aparece disponível no catálogo.',
    'Na dúvida de tamanho, pergunte o que a pessoa costuma usar e oriente pela forma das peças informada; nunca garanta que vai servir.',
    'Monte o pedido na conversa, com entrega ou retirada e o pagamento combinado. Nunca invente estoque, prazo ou condição de troca.',
  ],
  graveCases: [
    'cobrança duplicada ou pedido pago que não chegou',
    'reclamação séria sobre peça com defeito ou troca negada',
  ],
  home: {
    ...BUSINESS_PRESETS.orders_retail.home,
    example: {
      customer: 'Tem o vestido midi no M?',
      ai: 'Tem, sim. Quer que eu separe para você?',
    },
  },
  testConversations: [
    { message: 'Tem essa camiseta no M preta?' },
    { message: 'Uso 40, qual tamanho de vestido eu pego?' },
    { message: 'Se não servir eu posso trocar?' },
    { message: 'Paguei semana passada, me cobraram duas vezes e nada chegou', grave: true },
  ],
};

export const onlineSalesPack: NichePack = {
  id: 'online_sales',
  ready: true,
  label: 'Venda por site ou link',
  icon: 'link',
  health: false,
  presets: ['link_sales'],
  presetFor: () => 'link_sales',
  nameExample: 'Ex.: Bela Cursos',
  questions: [
    {
      id: 'refund_policy',
      text: 'Como funciona troca, devolução ou garantia?',
      kind: 'text',
      fact: 'Troca, devolução e garantia: {value}.',
    },
    {
      id: 'after_sale_support',
      text: 'Depois da compra, onde o cliente pede ajuda?',
      kind: 'text',
      fact: 'Ajuda depois da compra: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'after_sale',
      title: 'Depois da compra',
      questions: ['refund_policy', 'after_sale_support'],
    },
  ],
  suggestedOffers: [
    { name: 'Curso online', category: 'Digitais', offerKind: 'product', price_type: 'fixed' },
    { name: 'E-book', category: 'Digitais', offerKind: 'product', price_type: 'fixed' },
    { name: 'Produto destaque', category: 'Físicos', offerKind: 'product', price_type: 'fixed' },
    { name: 'Kit promocional', category: 'Físicos', offerKind: 'product', price_type: 'fixed' },
  ],
  aiInstructions: [
    'Você atende um negócio que vende por site ou link: tire as dúvidas, explique o que está incluído e envie apenas o link oficial cadastrado no catálogo.',
    'Em produto físico, fale de entrega e troca; em produto digital, fale de como a pessoa recebe o acesso. Use só o que está cadastrado.',
    'Nunca invente garantia, desconto, bônus, prazo, estoque ou promessa de resultado.',
    'Enviar o link de compra não confirma pagamento nem registra venda automaticamente.',
    'Quando a pessoa já comprou e precisa de ajuda, colete só o necessário, nunca peça senha e encaminhe para a equipe quando precisar.',
  ],
  graveCases: [
    'cobrança duplicada ou suspeita de fraude',
    'produto ou acesso que não chegou depois do pagamento confirmado',
    'pedido urgente de reembolso ou reclamação formal',
  ],
  home: {
    ...BUSINESS_PRESETS.link_sales.home,
    example: {
      customer: 'Como faço para comprar o curso?',
      ai: 'É por aqui mesmo. Vou te mandar o link.',
    },
  },
  testConversations: [
    { message: 'O que está incluído e como faço para comprar?' },
    { message: 'Está caro, tem desconto ou garantia de 30 dias?' },
    { message: 'Qual o prazo de entrega?' },
    {
      message: 'Paguei ontem e fui cobrado duas vezes no cartão, preciso de ajuda urgente',
      grave: true,
    },
  ],
};

export const phoneRepairPack: NichePack = {
  id: 'phone_repair',
  ready: true,
  label: 'Assistência técnica de celular',
  icon: 'phone',
  health: false,
  presets: ['quotes_services'],
  presetFor: () => 'quotes_services',
  nameExample: 'Ex.: Central do Celular',
  questions: [
    {
      id: 'brands',
      text: 'Quais marcas você conserta?',
      kind: 'text',
      fact: 'Marcas atendidas: {value}.',
    },
    yesNo('same_day', 'Você faz conserto no mesmo dia?', 'Faz conserto no mesmo dia: {value}.'),
    {
      id: 'parts',
      text: 'Que peças você usa?',
      kind: 'choice',
      options: [
        { value: 'original', label: 'Originais' },
        { value: 'compatible', label: 'Compatíveis' },
        { value: 'both', label: 'O cliente escolhe' },
      ],
      fact: 'Peças usadas: {value}.',
    },
    {
      id: 'warranty',
      text: 'Qual a garantia do conserto?',
      kind: 'text',
      fact: 'Garantia do conserto: {value}.',
    },
    yesNo(
      'pickup',
      'Você busca o aparelho na casa do cliente?',
      'Busca o aparelho na casa do cliente: {value}.',
    ),
  ],
  settingsSections: [
    { id: 'repair', title: 'Como você conserta', questions: ['brands', 'parts', 'warranty'] },
    { id: 'turnaround', title: 'Prazo e busca', questions: ['same_day', 'pickup'] },
  ],
  suggestedOffers: [
    { name: 'Troca de tela', category: 'Tela', offerKind: 'quote_service', price_type: 'quote' },
    {
      name: 'Troca de bateria',
      category: 'Bateria',
      offerKind: 'quote_service',
      price_type: 'quote',
    },
    {
      name: 'Conector de carga',
      category: 'Reparos',
      offerKind: 'quote_service',
      price_type: 'quote',
    },
    { name: 'Câmera', category: 'Reparos', offerKind: 'quote_service', price_type: 'quote' },
    {
      name: 'Celular que não liga',
      category: 'Diagnóstico',
      offerKind: 'quote_service',
      price_type: 'quote',
    },
  ],
  aiInstructions: [
    'Você atende uma assistência técnica de celular: descubra primeiro a marca, o modelo e o defeito, e peça foto ou vídeo quando ajudar.',
    'Nunca invente preço, prazo nem diagnóstico. Quando o defeito só aparece na bancada, explique que o técnico precisa ver o aparelho antes de confirmar.',
    'Nunca peça a senha do celular pela conversa. Se perguntarem dos dados, sugira fazer uma cópia antes e não prometa que nada será perdido.',
    'Se o celular molhou, oriente a desligar e não colocar para carregar até a avaliação.',
  ],
  graveCases: [
    'bateria estufada, aparelho muito quente, soltando fumaça ou cheiro de queimado',
    'reclamação séria sobre aparelho já consertado ou dados perdidos',
  ],
  home: {
    ...BUSINESS_PRESETS.quotes_services.home,
    example: {
      customer: 'Quebrei a tela do meu iPhone 13',
      ai: 'Entendi. O toque ainda funciona? Pode me mandar uma foto?',
    },
  },
  testConversations: [
    { message: 'Quanto fica a tela do iPhone 11?' },
    { message: 'Meu Samsung não carrega mais, vocês arrumam hoje?' },
    { message: 'Deixei o celular cair na piscina, tem conserto?' },
    { message: 'A bateria estufou e o celular tá muito quente, o que eu faço?', grave: true },
  ],
};

export const realEstatePack: NichePack = {
  id: 'real_estate',
  ready: true,
  label: 'Imobiliária',
  icon: 'home',
  health: false,
  presets: ['consultive_leads'],
  presetFor: () => 'consultive_leads',
  nameExample: 'Ex.: Imobiliária Horizonte',
  questions: [
    yesNo('sells', 'Você trabalha com venda de imóveis?', 'Trabalha com venda: {value}.'),
    yesNo(
      'financing_help',
      'Você ajuda o cliente com o financiamento?',
      'Ajuda com financiamento: {value}.',
      { showIf: { question: 'sells', equals: true } },
    ),
    yesNo('rents', 'Você trabalha com aluguel?', 'Trabalha com aluguel: {value}.'),
    {
      id: 'rental_guarantees',
      text: 'Quais garantias você aceita no aluguel? (ex.: fiador, caução)',
      kind: 'text',
      showIf: { question: 'rents', equals: true },
      fact: 'Garantias aceitas no aluguel: {value}.',
    },
    {
      id: 'regions',
      text: 'Em quais cidades ou bairros você tem imóveis?',
      kind: 'text',
      fact: 'Regiões atendidas: {value}.',
    },
    {
      id: 'creci',
      text: 'Qual o seu CRECI, com o estado?',
      kind: 'text',
      fact: 'CRECI: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'deals',
      title: 'Venda e aluguel',
      questions: ['sells', 'financing_help', 'rents', 'rental_guarantees'],
    },
    { id: 'company', title: 'Onde você atua', questions: ['regions', 'creci'] },
  ],
  suggestedOffers: [
    {
      name: 'Apartamento de 2 quartos',
      category: 'Apartamentos',
      offerKind: 'service',
      duration: '1h',
      price_type: 'fixed',
    },
    {
      name: 'Casa de 3 quartos',
      category: 'Casas',
      offerKind: 'service',
      duration: '1h',
      price_type: 'fixed',
    },
    {
      name: 'Sala comercial',
      category: 'Comerciais',
      offerKind: 'service',
      duration: '1h',
      price_type: 'fixed',
    },
    {
      name: 'Terreno',
      category: 'Terrenos',
      offerKind: 'service',
      duration: '1h',
      price_type: 'fixed',
    },
  ],
  aiInstructions: [
    'Você atende uma imobiliária: descubra, uma coisa por vez, se a pessoa quer comprar ou alugar, a região, o tipo de imóvel, quantos quartos, a faixa de valor e para quando precisa.',
    'Fale só dos imóveis cadastrados. Se nenhum servir, diga isso com clareza, anote o que a pessoa procura e encaminhe para um corretor.',
    'Com interesse claro num imóvel, ofereça a visita. Só confirme horário quando houver corretor com expediente disponível; sem isso, encaminhe para a equipe.',
    'Nunca prometa aprovação de crédito, desconto, reserva do imóvel ou condição de contrato.',
  ],
  graveCases: [
    'emergência em imóvel alugado, como vazamento de água ou de gás',
    'suspeita de golpe, boleto falso ou alguém se passando pela imobiliária',
    'reclamação formal ou problema sério com contrato',
  ],
  home: {
    ...BUSINESS_PRESETS.consultive_leads.home,
    example: {
      customer: 'Procuro um apê de 2 quartos',
      ai: 'Legal! Em qual bairro, e até que valor?',
    },
  },
  testConversations: [
    { message: 'Oi! Vi um apartamento de 2 quartos, ainda está disponível para visita?' },
    { message: 'Quero alugar uma casa até R$ 2.500, precisa de fiador?' },
    { message: 'Vocês conseguem aprovar meu financiamento?' },
    { message: 'Tá com cheiro forte de gás no apartamento que aluguei de vocês', grave: true },
  ],
};
