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
};
