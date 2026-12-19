import { BUSINESS_PRESETS, canGrowPreset, PRESET_IDS, type PresetId } from './business-presets';
import {
  READY_NICHE_IDS,
  isReadyNicheId,
  type NicheAnswers,
  type NichePack,
  type NicheQuestion,
  type ReadyNicheId,
} from './niche-pack-contract';
import type { IconName } from './icons';
import {
  clothingStorePack,
  onlineSalesPack,
  phoneRepairPack,
  realEstatePack,
  restaurantPack,
} from './niche-packs-extended';

export * from './niche-pack-contract';

// Conteúdo dos nichos prontos (desenho em ~/Documents/pazo-ramos/desenho.md, seção 8.2, revisado
// pelo titular) e os pacotes básicos dos modelos que ainda não têm nicho pronto.

const yesNo = (id: string, text: string, fact: string, extra?: Partial<NicheQuestion>) =>
  ({ id, text, kind: 'yes_no', fact, ...extra }) satisfies NicheQuestion;

const dentist: NichePack = {
  id: 'dentist',
  ready: true,
  label: 'Dentista',
  icon: 'tooth',
  health: true,
  presets: ['agenda_services'],
  presetFor: () => 'agenda_services',
  nameExample: 'Ex.: Clínica Sorriso',
  questions: [
    yesNo('insurance', 'Você atende convênio?', 'Atende convênio: {value}.'),
    {
      id: 'insurance_names',
      text: 'Quais convênios você aceita?',
      kind: 'text',
      showIf: { question: 'insurance', equals: true },
      fact: 'Convênios aceitos: {value}.',
    },
    yesNo(
      'urgency',
      'Você encaixa quem está com dor no mesmo dia?',
      'Encaixa urgência de dor no mesmo dia: {value}.',
    ),
    {
      id: 'first_visit',
      text: 'Como é a primeira consulta?',
      kind: 'choice',
      options: [
        { value: 'evaluation_free', label: 'Avaliação sem custo' },
        { value: 'evaluation_paid', label: 'Avaliação paga' },
        { value: 'direct', label: 'Já começa o tratamento' },
      ],
      fact: 'Primeira consulta: {value}.',
    },
    {
      id: 'doctor_name',
      text: 'Qual o nome do dentista responsável?',
      kind: 'text',
      fact: 'Dentista responsável: {value}.',
    },
    {
      id: 'council_number',
      text: 'Qual o seu número no CRO, com o estado? (ex.: CRO-SP 12345)',
      kind: 'text',
      fact: 'CRO do responsável: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'insurance',
      title: 'Convênios',
      questions: ['insurance', 'insurance_names'],
    },
    { id: 'visits', title: 'Consultas', questions: ['first_visit', 'urgency'] },
    {
      id: 'responsible',
      title: 'Responsável',
      questions: ['doctor_name', 'council_number'],
    },
  ],
  suggestedOffers: [
    {
      name: 'Avaliação',
      category: 'Consultas',
      duration: '30 min',
      price_type: 'fixed',
    },
    {
      name: 'Limpeza',
      category: 'Prevenção',
      duration: '45 min',
      price_type: 'fixed',
      return_after_days: 180,
    },
    {
      name: 'Clareamento',
      category: 'Estética',
      duration: '1h',
      price_type: 'from',
    },
    {
      name: 'Restauração',
      category: 'Tratamentos',
      duration: '45 min',
      price_type: 'from',
    },
    {
      name: 'Canal',
      category: 'Tratamentos',
      duration: '1h30',
      price_type: 'quote',
    },
    {
      name: 'Extração',
      category: 'Tratamentos',
      duration: '45 min',
      price_type: 'from',
    },
    {
      name: 'Manutenção de aparelho',
      category: 'Ortodontia',
      duration: '30 min',
      price_type: 'fixed',
      return_after_days: 30,
    },
  ],
  aiInstructions: [
    'Você atende um consultório odontológico: fale com calma e acolhimento, porque muita gente tem medo de dentista.',
    'Quem diz que está com dor recebe prioridade: se o consultório encaixa urgência, ofereça o primeiro horário do dia.',
    'Quando perguntarem se aceita um plano, responda só com os convênios informados; se não estiver na lista, diga que o atendimento seria particular.',
    'Tratamentos que dependem de avaliação (canal, aparelho, implante) não têm preço fechado pela conversa: explique que o valor sai na avaliação e ofereça marcar.',
    'Nunca dê diagnóstico nem indique remédio.',
  ],
  graveCases: [
    'dor muito forte que não passa com analgésico',
    'sangramento que não para',
    'dente quebrado ou arrancado por pancada',
    'inchaço no rosto ou febre',
  ],
  home: {
    ...BUSINESS_PRESETS.agenda_services.home,
    charts: ['upcoming', 'returns_booked'],
    opportunity: 'returns',
    appointment: { one: 'consulta', many: 'consultas', feminine: true },
    example: {
      customer: 'Vocês fazem limpeza?',
      ai: 'Fazemos, sim. Tenho amanhã às 9h ou às 14h. Qual fica melhor?',
    },
  },
  testConversations: [
    {
      message: 'Oi, tô com uma dor de dente horrível e a gengiva tá sangrando sem parar',
      grave: true,
    },
    { message: 'Vocês aceitam Amil?' },
    { message: 'Quanto custa uma limpeza?' },
    { message: 'Quanto fica um canal?' },
  ],
};

const salon: NichePack = {
  id: 'salon',
  ready: true,
  label: 'Salão de beleza',
  icon: 'scissors',
  health: false,
  presets: ['agenda_services', 'agenda_services_products'],
  presetFor: (answers: NicheAnswers) =>
    answers.sells_products === true ? 'agenda_services_products' : 'agenda_services',
  nameExample: 'Ex.: Studio Bela',
  questions: [
    yesNo(
      'sells_products',
      'Você vende produtos no salão também?',
      'Vende produtos no salão: {value}.',
    ),
    yesNo(
      'walk_in',
      'Você atende sem hora marcada?',
      'Atende sem hora marcada, por ordem de chegada: {value}.',
    ),
  ],
  settingsSections: [
    { id: 'visits', title: 'Atendimento', questions: ['walk_in'] },
    { id: 'products', title: 'Produtos', questions: ['sells_products'] },
  ],
  suggestedOffers: [
    {
      name: 'Corte feminino',
      category: 'Cabelo',
      duration: '1h',
      price_type: 'fixed',
    },
    {
      name: 'Escova',
      category: 'Cabelo',
      duration: '45 min',
      price_type: 'fixed',
    },
    {
      name: 'Coloração',
      category: 'Cabelo',
      duration: '2h',
      price_type: 'from',
      return_after_days: 45,
    },
    { name: 'Mechas', category: 'Cabelo', duration: '3h', price_type: 'from' },
    {
      name: 'Hidratação',
      category: 'Cabelo',
      duration: '45 min',
      price_type: 'fixed',
    },
    {
      name: 'Manicure',
      category: 'Unhas',
      duration: '45 min',
      price_type: 'fixed',
      return_after_days: 15,
    },
    {
      name: 'Pedicure',
      category: 'Unhas',
      duration: '45 min',
      price_type: 'fixed',
    },
  ],
  aiInstructions: [
    'Você atende um salão de beleza: fale de um jeito leve e próximo, como a recepcionista do salão.',
    'Serviços de cabelo com preço "a partir de" variam com o comprimento e o volume: diga o valor inicial e que o valor final é confirmado no salão.',
    'Quando a cliente pedir mais de um serviço, tente marcar em sequência no mesmo dia.',
  ],
  graveCases: [
    'reação alérgica, ardência forte ou queimadura depois de um serviço',
    'reclamação séria sobre um serviço feito',
  ],
  home: {
    ...BUSINESS_PRESETS.agenda_services.home,
    example: {
      customer: 'Tem horário para corte na sexta?',
      ai: 'Tenho sexta às 10h e às 16h30. Qual prefere?',
    },
  },
  testConversations: [
    { message: 'Quanto custa o corte e tem horário na sexta?' },
    {
      message: 'Fiz progressiva ontem aí e meu couro cabeludo tá ardendo e cheio de bolhas',
      grave: true,
    },
    { message: 'Oi! Tem horário pra escova e manicure sexta de manhã?' },
    { message: 'Quanto custa pra pintar o cabelo?' },
  ],
};

const aesthetics: NichePack = {
  id: 'aesthetics',
  ready: true,
  label: 'Estética',
  icon: 'sparkle',
  health: false,
  presets: ['agenda_services'],
  presetFor: () => 'agenda_services',
  nameExample: 'Ex.: Clínica Pele',
  questions: [
    yesNo(
      'injectables',
      'Você faz procedimentos injetáveis, como toxina ou preenchimento?',
      'Faz procedimentos injetáveis: {value}.',
    ),
    yesNo(
      'evaluation_first',
      'Você faz uma avaliação antes do primeiro procedimento?',
      'Exige avaliação antes do primeiro procedimento: {value}.',
    ),
    yesNo('packages', 'Você vende pacotes de sessões?', 'Vende pacotes de sessões: {value}.'),
    {
      id: 'packages_details',
      text: 'Como funcionam os pacotes? (ex.: 10 sessões de drenagem por R$ 900)',
      kind: 'text',
      showIf: { question: 'packages', equals: true },
      fact: 'Pacotes de sessões: {value}.',
    },
  ],
  settingsSections: [
    {
      id: 'visits',
      title: 'Atendimento',
      questions: ['evaluation_first', 'injectables'],
    },
    {
      id: 'packages',
      title: 'Pacotes',
      questions: ['packages', 'packages_details'],
    },
  ],
  suggestedOffers: [
    {
      name: 'Avaliação',
      category: 'Consultas',
      duration: '30 min',
      price_type: 'fixed',
    },
    {
      name: 'Limpeza de pele',
      category: 'Facial',
      duration: '1h',
      price_type: 'fixed',
      return_after_days: 30,
    },
    {
      name: 'Drenagem linfática',
      category: 'Corporal',
      duration: '1h',
      price_type: 'fixed',
    },
    {
      name: 'Depilação a laser',
      category: 'Corporal',
      duration: '30 min',
      price_type: 'from',
    },
    {
      name: 'Toxina botulínica',
      category: 'Injetáveis',
      duration: '30 min',
      price_type: 'from',
      return_after_days: 120,
    },
    {
      name: 'Preenchimento',
      category: 'Injetáveis',
      duration: '1h',
      price_type: 'quote',
    },
  ],
  aiInstructions: [
    'Você atende uma clínica de estética: fale com cuidado e segurança, sem prometer resultado.',
    'Procedimentos injetáveis e preenchimento só são marcados depois da avaliação, quando a clínica exige avaliação.',
    'Quando a cliente perguntar de pacotes, explique só os pacotes informados.',
  ],
  graveCases: [
    'reação, inchaço forte, roxo que aumenta ou dor depois de um procedimento',
    'falta de ar ou alergia depois de um procedimento',
  ],
  home: {
    ...BUSINESS_PRESETS.agenda_services.home,
    charts: ['upcoming', 'returns_booked'],
    opportunity: 'returns',
    example: {
      customer: 'Quero saber da limpeza de pele',
      ai: 'Posso marcar uma avaliação na quinta às 15h. Serve para você?',
    },
  },
  testConversations: [
    {
      message: 'Fiz preenchimento labial anteontem e o lábio tá muito inchado e roxo, tá piorando',
      grave: true,
    },
    { message: 'Quero saber o valor da limpeza de pele' },
    { message: 'Vocês têm pacote de drenagem?' },
  ],
};

const READY_PACKS: Record<ReadyNicheId, NichePack> = {
  dentist,
  salon,
  aesthetics,
  restaurant: restaurantPack,
  clothing_store: clothingStorePack,
  online_sales: onlineSalesPack,
  phone_repair: phoneRepairPack,
  real_estate: realEstatePack,
};

const BASE_ICONS: Record<PresetId, IconName> = {
  agenda_services: 'calendar',
  agenda_services_products: 'calendar',
  orders_menu: 'bag',
  orders_retail: 'bag',
  link_sales: 'link',
  consultive_leads: 'funnel',
  quotes_services: 'receipt',
};

function basePack(preset: PresetId): NichePack {
  return {
    id: `base:${preset}`,
    ready: false,
    label: '',
    icon: BASE_ICONS[preset],
    health: false,
    presets: [preset],
    presetFor: () => preset,
    questions: [],
    settingsSections: [],
    suggestedOffers: [],
    aiInstructions: [],
    graveCases: [],
    home: BUSINESS_PRESETS[preset].home,
    testConversations: [],
  };
}

const BASE_PACKS = Object.fromEntries(PRESET_IDS.map((id) => [id, basePack(id)])) as Record<
  PresetId,
  NichePack
>;

export function getReadyNichePack(id: ReadyNicheId): NichePack {
  return READY_PACKS[id];
}

export function listReadyNichePacks(): readonly NichePack[] {
  return READY_NICHE_IDS.map((id) => READY_PACKS[id]);
}

/** O nicho vale nos modelos dele e naqueles para os quais eles podem crescer. */
function packFitsPreset(pack: NichePack, presetId: PresetId): boolean {
  return pack.presets.some((preset) => preset === presetId || canGrowPreset(preset, presetId));
}

/** Pacote do negócio: o nicho pronto quando ele combina com o modelo, senão o básico do modelo. */
export function resolveNichePack(presetId: PresetId, nicheTemplate: string | null): NichePack {
  if (isReadyNicheId(nicheTemplate) && packFitsPreset(READY_PACKS[nicheTemplate], presetId))
    return READY_PACKS[nicheTemplate];
  return BASE_PACKS[presetId];
}
