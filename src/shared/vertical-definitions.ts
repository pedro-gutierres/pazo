import type {
  GrowthAddonDefinition,
  GrowthAddonId,
  VerticalClientDefinition,
  VerticalId,
} from './vertical-contract';

export const GROWTH_ADDONS: Record<GrowthAddonId, GrowthAddonDefinition> = {
  crm: { id: 'crm', name: 'Funil', tab: 'crm', icon: 'kanban' },
  followup: { id: 'followup', name: 'Follow-up', tab: 'followup', icon: 'repeat' },
  tracking: { id: 'tracking', name: 'Tráfego', tab: 'tracking', icon: 'radar' },
};

export const VERTICAL_CLIENT_REGISTRY: Record<VerticalId, VerticalClientDefinition> = {
  agenda: {
    id: 'agenda',
    name: 'Agenda',
    vocabulary: {
      catalogLabel: 'Serviços',
      catalogItemSingular: 'serviço',
      catalogItemPlural: 'serviços',
      operationLabel: 'Agenda',
      customerSingular: 'cliente',
      customerPlural: 'clientes',
    },
    catalogItemTypes: ['service'],
    menu: [
      { id: 'agenda', tab: 'agenda', label: 'Agenda', zone: 'operation', icon: 'calendar' },
      {
        id: 'conversas',
        tab: 'conversas',
        label: 'Conversas',
        zone: 'operation',
        icon: 'message',
      },
      {
        id: 'catalogo',
        tab: 'catalogo/servicos',
        label: 'Serviços',
        zone: 'business',
        icon: 'briefcase',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'today_appointments', label: 'Horários de hoje', metric: 'appointments_today' },
      { id: 'pending_confirmations', label: 'Confirmações pendentes', metric: 'confirmations_due' },
      { id: 'no_shows', label: 'Faltas', metric: 'appointments_no_show' },
    ],
    suggestedIntegrations: [
      { id: 'google_calendar', label: 'Google Agenda', available: false },
      { id: 'mercado_pago', label: 'Mercado Pago', available: false },
    ],
    asksSoloOrTeam: true,
    defaultAddons: [],
    simulationExample: {
      personaLabel: 'Cliente buscando horário',
      message: 'Oi! Quais horários vocês têm disponíveis essa semana?',
    },
    nicheTemplates: [
      {
        id: 'salon',
        label: 'Salão de beleza',
        vertical: 'agenda',
        sampleCatalog: [
          { name: 'Corte feminino', category: 'Cabelo', price_cents: 8000 },
          { name: 'Escova', category: 'Cabelo', price_cents: 6000 },
        ],
        simulationExample: {
          personaLabel: 'Cliente do salão',
          message: 'Oi, queria marcar escova e manicure pra sexta de manhã, quanto fica?',
        },
      },
      {
        id: 'barbershop',
        label: 'Barbearia',
        vertical: 'agenda',
        sampleCatalog: [
          { name: 'Corte masculino', category: 'Cabelo', price_cents: 4500 },
          { name: 'Barba', category: 'Barba', price_cents: 3500 },
        ],
        simulationExample: {
          personaLabel: 'Cliente da barbearia',
          message: 'Oi! Tem horário pra cortar cabelo e fazer a barba amanhã à tarde?',
        },
      },
      {
        id: 'health_clinic',
        label: 'Consultório e saúde',
        vertical: 'agenda',
        vocabularyOverride: {
          catalogLabel: 'Consultas e procedimentos',
          catalogItemSingular: 'consulta',
          catalogItemPlural: 'consultas',
          customerSingular: 'paciente',
          customerPlural: 'pacientes',
        },
        professionalRegistryLabel: 'Registro profissional (CRM, CRO, CRP, CREFITO)',
        sampleCatalog: [{ name: 'Consulta inicial', category: 'Consultas', price_cents: 20000 }],
        simulationExample: {
          personaLabel: 'Agendamento de consulta',
          message: 'Olá, gostaria de agendar uma consulta. Quais horários vocês têm essa semana?',
        },
      },
      {
        id: 'aesthetics',
        label: 'Estética',
        vertical: 'agenda',
        sampleCatalog: [{ name: 'Limpeza de pele', category: 'Facial', price_cents: 15000 }],
        simulationExample: {
          personaLabel: 'Cliente de estética',
          message: 'Oi! Quero saber os horários e valores de limpeza de pele.',
        },
      },
      {
        id: 'personal_trainer',
        label: 'Personal trainer',
        vertical: 'agenda',
        vocabularyOverride: { customerSingular: 'aluno', customerPlural: 'alunos' },
        sampleCatalog: [{ name: 'Avaliação física', category: 'Treinos', price_cents: 12000 }],
        simulationExample: {
          personaLabel: 'Aluno interessado',
          message: 'Oi, quero começar a treinar essa semana. Quais horários você tem disponíveis?',
        },
      },
    ],
  },
  consultive: {
    id: 'consultive',
    name: 'Consultivo',
    usesChannelRules: true,
    vocabulary: {
      catalogLabel: 'Catálogo',
      catalogItemSingular: 'oferta',
      catalogItemPlural: 'ofertas',
      operationLabel: 'Funil',
      customerSingular: 'lead',
      customerPlural: 'leads',
    },
    catalogItemTypes: ['service', 'product'],
    menu: [
      { id: 'crm', tab: 'crm', label: 'Funil', zone: 'operation', icon: 'kanban' },
      { id: 'conversas', tab: 'conversas', label: 'Conversas', zone: 'operation', icon: 'message' },
      {
        id: 'catalogo',
        tab: 'catalogo/servicos',
        label: 'Catálogo',
        zone: 'business',
        icon: 'briefcase',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'new_leads', label: 'Leads novos', metric: 'leads_new' },
      { id: 'by_stage', label: 'Por etapa do funil', metric: 'leads_by_stage' },
      { id: 'unanswered', label: 'Sem resposta', metric: 'leads_unanswered' },
    ],
    suggestedIntegrations: [],
    asksSoloOrTeam: true,
    defaultAddons: ['crm', 'followup'],
    simulationExample: {
      personaLabel: 'Cliente interessado',
      message: 'Olá! Quero saber mais sobre o trabalho de vocês e pedir uma proposta.',
    },
    nicheTemplates: [
      {
        id: 'real_estate',
        label: 'Imobiliária',
        vertical: 'consultive',
        vocabularyOverride: {
          catalogLabel: 'Imóveis',
          catalogItemSingular: 'imóvel',
          catalogItemPlural: 'imóveis',
        },
        simulationExample: {
          personaLabel: 'Interessado em imóvel',
          message: 'Olá! Vi um apartamento de 2 quartos, ainda está disponível para visita?',
        },
      },
      {
        id: 'law_firm',
        label: 'Escritório de advocacia',
        vertical: 'consultive',
        vocabularyOverride: {
          catalogLabel: 'Serviços',
          catalogItemSingular: 'serviço',
          catalogItemPlural: 'serviços',
        },
        simulationExample: {
          personaLabel: 'Cliente jurídico',
          message:
            'Boa tarde, preciso de orientação sobre um caso e quero saber como agendar uma conversa.',
        },
      },
      {
        id: 'accounting',
        label: 'Contabilidade',
        vertical: 'consultive',
        vocabularyOverride: {
          catalogLabel: 'Planos e serviços',
          catalogItemSingular: 'plano',
          catalogItemPlural: 'planos',
        },
        simulationExample: {
          personaLabel: 'Empresário interessado',
          message: 'Oi, quero abrir um CNPJ e saber quanto fica a mensalidade da contabilidade.',
        },
      },
      {
        id: 'consulting',
        label: 'Consultoria ou agência',
        vertical: 'consultive',
        vocabularyOverride: {
          catalogLabel: 'Serviços',
          catalogItemSingular: 'serviço',
          catalogItemPlural: 'serviços',
        },
        simulationExample: {
          personaLabel: 'Empresa interessada',
          message:
            'Olá, quero entender como vocês trabalham e pedir uma proposta para nossa equipe.',
        },
      },
    ],
  },
  store: {
    id: 'store',
    name: 'Loja',
    vocabulary: {
      catalogLabel: 'Produtos',
      catalogItemSingular: 'produto',
      catalogItemPlural: 'produtos',
      operationLabel: 'Vendas',
      customerSingular: 'cliente',
      customerPlural: 'clientes',
    },
    catalogItemTypes: ['physical', 'digital'],
    menu: [
      { id: 'conversas', tab: 'conversas', label: 'Conversas', zone: 'operation', icon: 'message' },
      {
        id: 'catalogo',
        tab: 'catalogo/produtos',
        label: 'Produtos',
        zone: 'business',
        icon: 'package',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'sales_today', label: 'Vendas de hoje', metric: 'sales_today' },
      { id: 'pending_payments', label: 'Pagamentos a conferir', metric: 'charges_informed' },
    ],
    suggestedIntegrations: [
      { id: 'shopify', label: 'Shopify', available: false },
      { id: 'mercado_pago', label: 'Mercado Pago', available: false },
    ],
    asksSoloOrTeam: true,
    defaultAddons: ['crm', 'followup'],
    simulationExample: {
      personaLabel: 'Cliente da loja',
      message: 'Oi! Quais produtos vocês têm disponíveis hoje? Como faço para comprar?',
    },
    nicheTemplates: [
      {
        id: 'infoproduct',
        label: 'Curso ou infoproduto',
        vertical: 'store',
        sampleCatalog: [{ name: 'Curso completo', category: 'Cursos', price_cents: 29700 }],
        simulationExample: {
          personaLabel: 'Aluno interessado',
          message:
            'Oi! Quero saber o que vem no curso completo e como faço para garantir minha vaga.',
        },
      },
      {
        id: 'online_store',
        label: 'Loja online',
        vertical: 'store',
        sampleCatalog: [{ name: 'Produto destaque', category: 'Destaques', price_cents: 9900 }],
      },
      {
        id: 'clothing_store',
        label: 'Loja de roupas',
        vertical: 'store',
        sampleCatalog: [{ name: 'Camiseta básica', category: 'Roupas', price_cents: 7900 }],
        simulationExample: {
          personaLabel: 'Cliente da loja',
          message: 'Oi! Vocês têm camiseta básica tamanho M disponível? Fazem entrega?',
        },
      },
      {
        id: 'cosmetics_store',
        label: 'Loja de cosméticos',
        vertical: 'store',
        sampleCatalog: [{ name: 'Hidratante facial', category: 'Skincare', price_cents: 8900 }],
        simulationExample: {
          personaLabel: 'Cliente de cosméticos',
          message: 'Oi, procuro um hidratante facial para pele oleosa. Qual vocês indicam?',
        },
      },
      {
        id: 'electronics_store',
        label: 'Loja de eletrônicos',
        vertical: 'store',
        sampleCatalog: [{ name: 'Fone Bluetooth', category: 'Áudio', price_cents: 14900 }],
        simulationExample: {
          personaLabel: 'Cliente de eletrônicos',
          message: 'Olá, vocês têm fone Bluetooth à pronta entrega? Qual o valor no Pix?',
        },
      },
    ],
  },
  orders: {
    id: 'orders',
    name: 'Pedidos',
    vocabulary: {
      catalogLabel: 'Cardápio',
      catalogItemSingular: 'item',
      catalogItemPlural: 'itens',
      operationLabel: 'Pedidos',
      customerSingular: 'cliente',
      customerPlural: 'clientes',
    },
    catalogItemTypes: ['product'],
    menu: [
      { id: 'pedidos', tab: 'pedidos', label: 'Pedidos', zone: 'operation', icon: 'bag' },
      { id: 'conversas', tab: 'conversas', label: 'Conversas', zone: 'operation', icon: 'message' },
      {
        id: 'catalogo',
        tab: 'catalogo/produtos',
        label: 'Cardápio',
        zone: 'business',
        icon: 'package',
      },
      {
        id: 'equipe',
        tab: 'equipe',
        label: 'Equipe',
        zone: 'business',
        icon: 'users',
        requiresTeam: true,
      },
      {
        id: 'atendimento',
        tab: 'atendimento',
        label: 'Atendimento',
        zone: 'business',
        icon: 'sparkles',
      },
    ],
    overviewCards: [
      { id: 'orders_today', label: 'Pedidos de hoje', metric: 'orders_today' },
      { id: 'orders_preparing', label: 'Em preparo', metric: 'orders_preparing' },
      { id: 'orders_revenue', label: 'Faturamento do dia', metric: 'orders_revenue_cents' },
      { id: 'orders_avg_time', label: 'Tempo médio', metric: 'orders_avg_prep_minutes' },
    ],
    suggestedIntegrations: [
      { id: 'ifood', label: 'iFood', available: false },
      { id: 'mercado_pago', label: 'Mercado Pago', available: false },
    ],
    asksSoloOrTeam: false,
    defaultAddons: [],
    simulationExample: {
      personaLabel: 'Cliente fazendo pedido',
      message: 'Oi! Quero fazer um pedido para entrega. O que vocês têm disponível hoje?',
    },
    nicheTemplates: [
      {
        id: 'pizzeria',
        label: 'Pizzaria',
        vertical: 'orders',
        sampleCatalog: [
          { name: 'Pizza Grande', category: 'Pizzas', price_cents: 5990 },
          { name: 'Refrigerante 2L', category: 'Bebidas', price_cents: 1400 },
        ],
        simulationExample: {
          personaLabel: 'Cliente da pizzaria',
          message:
            'Oi! Quero uma pizza grande meia calabresa meia frango com catupiry e uma Coca 2L pra entrega.',
        },
      },
      {
        id: 'burger_shop',
        label: 'Hamburgueria',
        vertical: 'orders',
        sampleCatalog: [
          { name: 'X-Bacon Artesanal', category: 'Hambúrgueres', price_cents: 3490 },
          { name: 'Batata Frita Grande', category: 'Acompanhamentos', price_cents: 1800 },
        ],
        simulationExample: {
          personaLabel: 'Cliente da hamburgueria',
          message:
            'Oi! Quero dois X-Bacon com adicional de cheddar e uma batata grande pra entrega.',
        },
      },
      {
        id: 'lunchbox',
        label: 'Marmitaria',
        vertical: 'orders',
        sampleCatalog: [
          { name: 'Marmita M', category: 'Marmitas', price_cents: 2200 },
          { name: 'Marmita G', category: 'Marmitas', price_cents: 2600 },
        ],
        simulationExample: {
          personaLabel: 'Cliente de marmita',
          message:
            'Boa tarde! Quais opções de marmita têm hoje? Quero uma G sem feijão pra entrega.',
        },
      },
      {
        id: 'acai_shop',
        label: 'Açaiteria',
        vertical: 'orders',
        sampleCatalog: [
          { name: 'Açaí 500ml', category: 'Açaí', price_cents: 2200 },
          { name: 'Açaí 700ml', category: 'Açaí', price_cents: 2800 },
        ],
        simulationExample: {
          personaLabel: 'Cliente da açaiteria',
          message: 'Oi! Quero um açaí de 500ml com leite em pó, morango e leite condensado.',
        },
      },
      {
        id: 'japanese_food',
        label: 'Comida japonesa',
        vertical: 'orders',
        sampleCatalog: [
          { name: 'Combo 24 peças', category: 'Combos', price_cents: 6990 },
          { name: 'Temaki Salmão', category: 'Temakis', price_cents: 3200 },
        ],
        simulationExample: {
          personaLabel: 'Cliente de japonês',
          message: 'Olá! Quero um combo de 24 peças e um temaki de salmão completo pra retirada.',
        },
      },
      {
        id: 'bakery_confections',
        label: 'Confeitaria e encomendas',
        vertical: 'orders',
        vocabularyOverride: {
          operationLabel: 'Encomendas',
          catalogLabel: 'Cardápio',
        },
        sampleCatalog: [
          { name: 'Bolo confeitado 2kg', category: 'Bolos', price_cents: 16000 },
          { name: 'Cento de salgados', category: 'Salgados', price_cents: 8500 },
        ],
        simulationExample: {
          personaLabel: 'Cliente de encomenda',
          message:
            'Oi! Quero encomendar um bolo de chocolate de 2kg para sábado às 15h. Como funciona o sinal?',
        },
      },
      {
        id: 'neighborhood_store',
        label: 'Loja de bairro',
        vertical: 'orders',
        vocabularyOverride: {
          catalogLabel: 'Produtos',
          catalogItemSingular: 'produto',
          catalogItemPlural: 'produtos',
        },
        sampleCatalog: [
          { name: 'Kit churrasco', category: 'Destaques', price_cents: 12000 },
          { name: 'Produto da casa', category: 'Produtos', price_cents: 4500 },
        ],
        simulationExample: {
          personaLabel: 'Cliente do bairro',
          message: 'Oi! Vocês entregam no meu bairro? Quero fazer um pedido pra pagar na entrega.',
        },
      },
    ],
  },
};
