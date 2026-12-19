import type { PresetId } from './business-presets';
import {
  type NicheAnswers,
  type NichePack,
  type ReadyNicheId,
  visibleNicheQuestions,
} from './niche-pack-contract';

// Os passos de um negócio novo, respondidos no próprio Início. Cada nicho tem os seus; o modelo
// sem nicho pronto usa os passos do jeito de fechar. Módulo puro: roda no Worker e no painel.

export type SetupStepKind =
  | 'channels'
  | 'offers'
  | 'schedule'
  | 'delivery'
  | 'lead_questions'
  | 'questions';

export interface SetupStep {
  id: string;
  kind: SetupStepKind;
  /** Nome curto no bloco do topo. */
  tile: string;
  title: string;
  /** Sem este passo a IA não tem como atender. */
  required?: boolean;
  /** Botão para o que não está nas sugestões (só em `offers`). */
  other?: string;
  /** Perguntas do pacote do nicho respondidas aqui (só em `questions`). */
  questions?: readonly string[];
  /** Duas perguntas de sim ou não feitas como uma escolha só (só em `questions`). */
  either?: {
    text: string;
    first: { id: string; label: string };
    second: { id: string; label: string };
  };
  /** Pergunta também os dias e horários do negócio (só em `questions`). */
  hours?: string;
  /** Pergunta também se pede sinal (só em `questions`). */
  deposit?: boolean;
}

const channels: SetupStep = {
  id: 'channels',
  kind: 'channels',
  tile: 'Canais',
  title: 'Onde seus clientes falam com você?',
  required: true,
};
const offers = (tile: string, title: string, other: string): SetupStep => ({
  id: 'offers',
  kind: 'offers',
  tile,
  title,
  other,
  required: true,
});
const schedule: SetupStep = {
  id: 'schedule',
  kind: 'schedule',
  tile: 'Horários',
  title: 'Quem atende, e quando?',
  required: true,
};
const delivery: SetupStep = {
  id: 'delivery',
  kind: 'delivery',
  tile: 'Entrega e pagamento',
  title: 'Como o pedido chega, e como te pagam?',
  required: true,
};
const leadQuestions: SetupStep = {
  id: 'lead_questions',
  kind: 'lead_questions',
  tile: 'Perguntas da IA',
  title: 'O que a IA deve perguntar antes de passar o contato para você?',
  required: true,
};
const common = (questions: readonly string[]): SetupStep => ({
  id: 'common',
  kind: 'questions',
  tile: 'Dúvidas comuns',
  title: 'O que seus clientes sempre perguntam',
  questions,
});

const NICHE_STEPS: Record<ReadyNicheId, readonly SetupStep[]> = {
  dentist: [
    channels,
    offers('Tratamentos', 'Quais tratamentos você faz?', 'Outro tratamento'),
    schedule,
    common(['insurance', 'insurance_names', 'first_visit', 'urgency']),
  ],
  salon: [
    channels,
    offers('Serviços', 'O que você faz no salão?', 'Outro serviço'),
    schedule,
    common(['walk_in', 'sells_products']),
  ],
  aesthetics: [
    channels,
    offers('Procedimentos', 'Quais procedimentos você faz?', 'Outro procedimento'),
    schedule,
    common(['evaluation_first', 'packages', 'packages_details', 'injectables']),
  ],
  restaurant: [
    channels,
    offers('Cardápio', 'O que tem no seu cardápio?', 'Outro item'),
    delivery,
    {
      id: 'opening',
      kind: 'questions',
      tile: 'Funcionamento',
      title: 'Quando você abre?',
      hours: 'Em que dias e horários?',
      questions: ['custom_preparation'],
    },
  ],
  clothing_store: [
    channels,
    offers('Peças', 'Quais peças você vende?', 'Outra peça'),
    delivery,
    {
      id: 'sizes',
      kind: 'questions',
      tile: 'Prova e troca',
      title: 'E se a roupa não servir?',
      questions: ['fit', 'try_on', 'exchange_policy'],
    },
  ],
  online_sales: [
    channels,
    offers('Produtos', 'O que você vende?', 'Outro produto'),
    {
      id: 'refund',
      kind: 'questions',
      tile: 'Garantia',
      title: 'E se a pessoa se arrepender?',
      questions: ['refund_policy'],
    },
    {
      id: 'support',
      kind: 'questions',
      tile: 'Depois da compra',
      title: 'Quem já comprou pede ajuda onde?',
      questions: ['after_sale_support'],
    },
  ],
  phone_repair: [
    channels,
    offers('Consertos', 'O que você conserta?', 'Outro conserto'),
    {
      id: 'repair',
      kind: 'questions',
      tile: 'Como você trabalha',
      title: 'Como é o seu conserto?',
      questions: ['brands', 'parts', 'warranty'],
    },
    {
      id: 'terms',
      kind: 'questions',
      tile: 'Prazo e sinal',
      title: 'Como você combina com o cliente?',
      questions: ['same_day', 'pickup'],
      deposit: true,
    },
  ],
  real_estate: [
    channels,
    {
      id: 'deals',
      kind: 'questions',
      tile: 'Onde você atua',
      title: 'Com o que você trabalha?',
      questions: ['sells', 'rents', 'regions'],
      either: {
        text: 'Venda ou aluguel?',
        first: { id: 'sells', label: 'Venda' },
        second: { id: 'rents', label: 'Aluguel' },
      },
    },
    leadQuestions,
    common(['financing_help', 'rental_guarantees', 'creci']),
  ],
};

const services = offers('Serviços', 'Quais serviços você faz?', 'Outro serviço');
const products = offers('Produtos', 'O que você vende?', 'Outro produto');
const PRESET_STEPS: Record<PresetId, readonly SetupStep[]> = {
  agenda_services: [channels, services, schedule],
  agenda_services_products: [channels, services, schedule],
  orders_menu: [channels, offers('Cardápio', 'O que tem no seu cardápio?', 'Outro item'), delivery],
  orders_retail: [channels, products, delivery],
  link_sales: [channels, products],
  consultive_leads: [channels, leadQuestions],
  quotes_services: [channels, services],
};

export function setupSteps(presetId: PresetId, nicheTemplate?: string | null) {
  return (
    (nicheTemplate ? NICHE_STEPS[nicheTemplate as ReadyNicheId] : undefined) ??
    PRESET_STEPS[presetId]
  );
}

/** O que a IA pode perguntar antes de passar o contato: o nome curto e a pergunta dela. */
const REAL_ESTATE_LEAD_QUESTIONS = [
  { label: 'Quanto quer gastar', question: 'Até quanto você pretende gastar?' },
  { label: 'Região', question: 'Em qual região você procura?' },
  { label: 'Quartos', question: 'Quantos quartos você precisa?' },
  { label: 'Para quando', question: 'Para quando você precisa do imóvel?' },
  { label: 'Vai financiar', question: 'Você pretende financiar?' },
  {
    label: 'Melhor dia para visitar',
    question: 'Qual o melhor dia e horário para você visitar?',
  },
] as const;
const GENERIC_LEAD_QUESTIONS = [
  { label: 'O que precisa', question: 'O que você precisa?' },
  { label: 'Para quando', question: 'Para quando você precisa?' },
  { label: 'Quanto quer gastar', question: 'Até quanto você pretende gastar?' },
  { label: 'Cidade', question: 'Em qual cidade você está?' },
  { label: 'Melhor horário', question: 'Qual o melhor horário para falar com você?' },
] as const;

export const leadQuestionOptions = (nicheTemplate?: string | null) =>
  nicheTemplate === 'real_estate' ? REAL_ESTATE_LEAD_QUESTIONS : GENERIC_LEAD_QUESTIONS;

/** Dias e um horário só, como o dono responde no primeiro dia. */
export interface SetupHours {
  /** 0 = domingo … 6 = sábado. */
  days: number[];
  /** `HH:MM`. */
  start: string;
  end: string;
}

type Shift = {
  day: number;
  enabled: boolean;
  startHour: string;
  startMinute: string;
  endHour: string;
  endMinute: string;
};

export const setupHoursToSchedule = ({ days, start, end }: SetupHours): Shift[] =>
  [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: days.includes(day),
    startHour: start.slice(0, 2),
    startMinute: start.slice(3),
    endHour: end.slice(0, 2),
    endMinute: end.slice(3),
  }));

export function scheduleToSetupHours(schedule?: readonly Shift[] | null): SetupHours | null {
  const open = schedule?.filter((day) => day.enabled) ?? [];
  const first = open[0];
  if (!first) return null;
  return {
    days: open.map((day) => day.day).sort((a, b) => a - b),
    start: `${first.startHour}:${first.startMinute}`,
    end: `${first.endHour}:${first.endMinute}`,
  };
}

export const sameSetupHours = (a: SetupHours | null, b: SetupHours | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Perguntas do nicho respondidas: as de escolher precisam de resposta; texto pode ficar em branco,
 * desde que alguma coisa tenha sido contada.
 */
export function setupQuestionsAnswered(
  step: SetupStep,
  pack: NichePack,
  answers: NicheAnswers,
): boolean {
  const asked = visibleNicheQuestions(pack, answers).filter((question) =>
    step.questions?.includes(question.id),
  );
  const answered = asked.filter(({ id }) => answers[id] !== undefined && answers[id] !== '');
  return (
    !asked.length ||
    (answered.length > 0 &&
      asked.every((question) => question.kind === 'text' || answered.includes(question)))
  );
}
