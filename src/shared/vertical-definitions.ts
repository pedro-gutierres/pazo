import type {
  GrowthAddonDefinition,
  GrowthAddonId,
  VerticalClientDefinition,
  VerticalId,
} from './vertical-contract';

export const GROWTH_ADDONS: Record<GrowthAddonId, GrowthAddonDefinition> = {
  crm: { id: 'crm', name: 'Funil', tab: 'crm', icon: 'kanban' },
  followup: {
    id: 'followup',
    name: 'Follow-up',
    tab: 'followup',
    icon: 'repeat',
  },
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
    overviewCards: [
      {
        id: 'today_appointments',
        label: 'Horários de hoje',
        metric: 'appointments_today',
      },
      {
        id: 'pending_confirmations',
        label: 'Confirmações pendentes',
        metric: 'confirmations_due',
      },
      { id: 'no_shows', label: 'Faltas', metric: 'appointments_no_show' },
    ],
    suggestedIntegrations: ['google_calendar', 'mercadopago'],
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
        simulationExample: {
          personaLabel: 'Cliente do salão',
          message: 'Oi, queria marcar escova e manicure pra sexta de manhã, quanto fica?',
        },
      },
      {
        id: 'dentist',
        label: 'Dentista',
        vertical: 'agenda',
        vocabularyOverride: {
          catalogLabel: 'Consultas',
          catalogItemSingular: 'consulta',
          catalogItemPlural: 'consultas',
          customerSingular: 'paciente',
          customerPlural: 'pacientes',
        },
        simulationExample: {
          personaLabel: 'Paciente com dúvida',
          message: 'Oi, vocês aceitam convênio? Queria marcar uma limpeza.',
        },
      },
      {
        id: 'aesthetics',
        label: 'Estética',
        vertical: 'agenda',
        simulationExample: {
          personaLabel: 'Cliente de estética',
          message: 'Oi! Quero saber os horários e valores de limpeza de pele.',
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
    overviewCards: [
      { id: 'sales_today', label: 'Vendas de hoje', metric: 'sales_today' },
      {
        id: 'pending_payments',
        label: 'Pagamentos a conferir',
        metric: 'charges_informed',
      },
    ],
    suggestedIntegrations: ['shopify', 'mercadopago'],
    asksSoloOrTeam: true,
    defaultAddons: ['crm', 'followup'],
    simulationExample: {
      personaLabel: 'Cliente da loja',
      message: 'Oi! Quais produtos vocês têm disponíveis hoje? Como faço para comprar?',
    },
    nicheTemplates: [
      {
        id: 'online_sales',
        label: 'Venda por site ou link',
        vertical: 'store',
        simulationExample: {
          personaLabel: 'Cliente interessado',
          message: 'Oi! Quero saber o que está incluído e como faço para comprar.',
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
    overviewCards: [
      { id: 'orders_today', label: 'Pedidos de hoje', metric: 'orders_today' },
      {
        id: 'orders_preparing',
        label: 'Em preparo',
        metric: 'orders_preparing',
      },
      {
        id: 'orders_revenue',
        label: 'Faturamento do dia',
        metric: 'orders_revenue_cents',
      },
      {
        id: 'orders_avg_time',
        label: 'Tempo médio',
        metric: 'orders_avg_prep_minutes',
      },
    ],
    suggestedIntegrations: ['mercadopago'],
    asksSoloOrTeam: false,
    defaultAddons: [],
    simulationExample: {
      personaLabel: 'Cliente fazendo pedido',
      message: 'Oi! Quero fazer um pedido para entrega. O que vocês têm disponível hoje?',
    },
    nicheTemplates: [
      {
        id: 'restaurant',
        label: 'Restaurante e delivery',
        vertical: 'orders',
        simulationExample: {
          personaLabel: 'Cliente com fome',
          message:
            'Oi! Quero uma pizza grande meia calabresa meia frango com catupiry e uma Coca 2L pra entrega.',
        },
      },
      {
        id: 'clothing_store',
        label: 'Loja de roupas',
        vertical: 'orders',
        vocabularyOverride: {
          catalogLabel: 'Produtos',
          catalogItemSingular: 'produto',
          catalogItemPlural: 'produtos',
        },
        simulationExample: {
          personaLabel: 'Cliente da loja',
          message: 'Oi! Vocês têm camiseta básica tamanho M disponível? Fazem entrega?',
        },
      },
    ],
  },
  quotes: {
    id: 'quotes',
    name: 'Orçamentos',
    vocabulary: {
      catalogLabel: 'Serviços',
      catalogItemSingular: 'serviço',
      catalogItemPlural: 'serviços',
      operationLabel: 'Orçamentos',
      customerSingular: 'cliente',
      customerPlural: 'clientes',
    },
    catalogItemTypes: ['service'],
    overviewCards: [
      {
        id: 'quotes_waiting',
        label: 'Esperando preço',
        metric: 'quotes_waiting',
      },
      {
        id: 'quotes_sent',
        label: 'Enviados sem resposta',
        metric: 'quotes_sent',
      },
      {
        id: 'quotes_approved',
        label: 'Aprovados no mês',
        metric: 'quotes_approved_month',
      },
    ],
    suggestedIntegrations: ['mercadopago'],
    asksSoloOrTeam: true,
    defaultAddons: [],
    simulationExample: {
      personaLabel: 'Cliente pedindo orçamento',
      message: 'Oi! Queria um orçamento. Como funciona?',
    },
    nicheTemplates: [
      {
        id: 'phone_repair',
        label: 'Assistência técnica de celular',
        vertical: 'quotes',
        vocabularyOverride: {
          catalogLabel: 'Consertos',
          catalogItemSingular: 'conserto',
          catalogItemPlural: 'consertos',
        },
        simulationExample: {
          personaLabel: 'Cliente com celular quebrado',
          message: 'Oi, a tela do meu iPhone 11 quebrou. Vocês trocam? Quanto fica?',
        },
      },
    ],
  },
};
