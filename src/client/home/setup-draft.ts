import type { WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import type {
  SetupDelivery,
  SetupOffer,
  SetupStepInput,
  WorkspaceSetup,
} from '../../app/workspace/workspace-setup-contract';
import { BUSINESS_PRESETS, offerPageForm } from '../../shared/business-presets';
import {
  type NicheAnswers,
  type NicheQuestion,
  resolveNichePack,
  visibleNicheQuestions,
} from '../../shared/niche-packs';
import {
  leadQuestionOptions,
  type SetupHours,
  type SetupStep,
  setupQuestionsAnswered,
  setupSteps,
} from '../../shared/setup-steps';

// O que o dono está respondendo nos primeiros passos: rascunho, o que falta e o resumo de cada um.

export interface SetupDraft {
  offers: SetupOffer[];
  fulfillment: string;
  team: 'solo' | 'more' | null;
  others: string;
  hours: SetupHours;
  mode: SetupDelivery['mode'] | null;
  zones: SetupDelivery['zones'];
  minutes: number;
  pix: boolean;
  pix_key: string;
  on_delivery: boolean;
  answers: NicheAnswers;
  deposit: boolean | null;
  percent: number;
  questions: string[];
}

export interface SetupContext {
  home: WorkspaceHome;
  setup: WorkspaceSetup;
  steps: readonly SetupStep[];
}

/** Passo aberto, ou o fim, quando só falta ligar a IA. */
export type SetupPlace = string | 'end';

const DEFAULT_HOURS: SetupHours = { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };

export const setupContext = (home: WorkspaceHome): SetupContext => ({
  home,
  setup: home.setup!,
  steps: setupSteps(home.preset_id, home.niche_template),
});

export const offerForm = (home: WorkspaceHome) =>
  offerPageForm(BUSINESS_PRESETS[home.preset_id].offerPages[0]!);

const nichePack = (home: WorkspaceHome) => resolveNichePack(home.preset_id, home.niche_template);

/** O rascunho de um passo a partir do que já está gravado. */
export function savedDraft(kind: SetupStep['kind'], { setup }: SetupContext): Partial<SetupDraft> {
  switch (kind) {
    case 'channels':
      return {};
    case 'offers':
      return {
        offers: setup.offers.map((offer) => ({ ...offer })),
        fulfillment: setup.fulfillment,
      };
    case 'schedule':
      return {
        team: setup.people ? (setup.people.others.length ? 'more' : 'solo') : null,
        others: setup.people?.others.join(', ') ?? '',
        hours: setup.hours ?? DEFAULT_HOURS,
      };
    case 'delivery':
      return {
        mode: setup.delivery?.mode ?? null,
        zones: setup.delivery?.zones.length ? setup.delivery.zones : [{ name: '', fee: '' }],
        minutes: setup.delivery?.minutes ?? 0,
        pix: setup.delivery?.pix ?? false,
        pix_key: setup.delivery?.pix_key ?? '',
        on_delivery: setup.delivery?.on_delivery ?? false,
      };
    case 'lead_questions':
      return { questions: setup.lead_questions };
    case 'questions':
      return {
        answers: setup.answers,
        hours: setup.hours ?? DEFAULT_HOURS,
        deposit: setup.deposit ? setup.deposit.percent > 0 : null,
        percent: setup.deposit?.percent || 30,
        pix_key: setup.deposit?.pix_key ?? '',
      };
  }
}

export function newDraft(context: SetupContext): SetupDraft {
  return Object.assign(
    {
      offers: [],
      fulfillment: '',
      team: null,
      others: '',
      hours: DEFAULT_HOURS,
      mode: null,
      zones: [{ name: '', fee: '' }],
      minutes: 0,
      pix: false,
      pix_key: '',
      on_delivery: false,
      answers: {},
      deposit: null,
      percent: 30,
      questions: [],
    } satisfies SetupDraft,
    ...context.steps.map((step) => savedDraft(step.kind, context)),
  );
}

/** "R$ 1.200,50" vira "1200,50", do jeito que o preço é gravado. */
export function typedPrice(value: string): string {
  const plain = value.replace(/[R$\s]/gi, '');
  return plain.includes(',') || /^\d{1,3}(?:\.\d{3})+$/.test(plain)
    ? plain.replace(/\./g, '')
    : plain;
}
const isPrice = (value: string) => /^\d+(?:[.,]\d{1,2})?$/.test(typedPrice(value));
const isPaid = (value: string) => isPrice(value) && Number(typedPrice(value).replace(',', '.')) > 0;

export const typedNames = (value: string) =>
  value
    .split(/,|\s+e\s+/)
    .map((name) => name.trim())
    .filter(Boolean);

const same = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');

/** A oferta do rascunho que veio desta sugestão. */
export const adoptedOffer = (draft: SetupDraft, suggestion: SetupOffer) =>
  draft.offers.find((offer) =>
    offer.key ? offer.key === suggestion.key : same(offer.name, suggestion.name),
  );

function offerReady(offer: SetupOffer, form: ReturnType<typeof offerForm>): boolean {
  if (!offer.name.trim()) return false;
  if (form === 'service' || form === 'quote_service') return !offer.price || isPrice(offer.price);
  if (!offer.unpriced && !isPaid(offer.price)) return false;
  return (
    form !== 'product' ||
    (Boolean(offer.note?.trim()) && /^https?:\/\/\S+\.\S+$/.test(offer.link?.trim() ?? ''))
  );
}

const namedZones = (draft: SetupDraft) => draft.zones.filter((zone) => zone.name.trim());
const hoursReady = ({ hours }: SetupDraft) => hours.days.length > 0 && hours.start < hours.end;

/** As perguntas do nicho que aparecem neste passo; as escondidas vêm com `visible` falso. */
export function stepQuestions(
  step: SetupStep,
  home: WorkspaceHome,
  answers: NicheAnswers,
): { question: NicheQuestion; visible: boolean }[] {
  const pack = nichePack(home);
  const visible = visibleNicheQuestions(pack, answers);
  return (step.questions ?? []).flatMap((id) => {
    if (step.either && (id === step.either.first.id || id === step.either.second.id)) return [];
    const question = pack.questions.find((entry) => entry.id === id);
    return question ? [{ question, visible: visible.includes(question) }] : [];
  });
}

/** Já dá para continuar? */
export function stepReady(step: SetupStep, draft: SetupDraft, context: SetupContext): boolean {
  const { home, setup } = context;
  switch (step.kind) {
    case 'channels':
      return Boolean(setup.steps.find((entry) => entry.id === step.id)?.done);
    case 'offers': {
      const form = offerForm(home);
      return (
        draft.offers.length > 0 &&
        draft.offers.every((offer) => offerReady(offer, form)) &&
        (!draft.offers.some((offer) => offer.digital) || Boolean(draft.fulfillment.trim()))
      );
    }
    case 'schedule':
      return (
        draft.team !== null &&
        (draft.team === 'solo' || typedNames(draft.others).length > 0) &&
        hoursReady(draft)
      );
    case 'delivery':
      return (
        draft.mode !== null &&
        (draft.mode === 'pickup' ||
          (namedZones(draft).length > 0 &&
            namedZones(draft).every((zone) => !zone.fee || isPrice(zone.fee)) &&
            draft.minutes > 0)) &&
        (draft.pix || draft.on_delivery) &&
        (!draft.pix || Boolean(draft.pix_key.trim()))
      );
    case 'lead_questions':
      return draft.questions.some((question) => question.trim());
    case 'questions': {
      const { either } = step;
      return (
        setupQuestionsAnswered(step, nichePack(home), draft.answers) &&
        (!either ||
          draft.answers[either.first.id] === true ||
          draft.answers[either.second.id] === true) &&
        (!step.hours || hoursReady(draft)) &&
        (!step.deposit ||
          draft.deposit === false ||
          (draft.deposit === true && Boolean(draft.pix_key.trim())))
      );
    }
  }
}

/** O que vai para o servidor; `null` quando o passo não grava nada (a conexão já está feita). */
export function stepInput(
  step: SetupStep,
  draft: SetupDraft,
  { home }: SetupContext,
): SetupStepInput | null {
  switch (step.kind) {
    case 'channels':
      return null;
    case 'offers':
      return {
        kind: 'offers',
        offers: draft.offers.map((offer) => ({
          ...offer,
          name: offer.name.trim(),
          price: typedPrice(offer.price),
        })),
        ...(offerForm(home) === 'product' ? { fulfillment: draft.fulfillment } : {}),
      };
    case 'schedule':
      return {
        kind: 'schedule',
        others: draft.team === 'more' ? typedNames(draft.others) : [],
        hours: draft.hours,
      };
    case 'delivery':
      return {
        kind: 'delivery',
        mode: draft.mode!,
        zones:
          draft.mode === 'pickup'
            ? []
            : namedZones(draft).map((zone) => ({ ...zone, fee: typedPrice(zone.fee) })),
        minutes: draft.minutes || 45,
        pix: draft.pix,
        pix_key: draft.pix_key,
        on_delivery: draft.on_delivery,
      };
    case 'lead_questions':
      return {
        kind: 'lead_questions',
        questions: draft.questions.map((question) => question.trim()).filter(Boolean),
      };
    case 'questions': {
      const asked = new Set(step.questions);
      return {
        kind: 'questions',
        answers: Object.fromEntries(Object.entries(draft.answers).filter(([id]) => asked.has(id))),
        ...(step.hours ? { hours: draft.hours } : {}),
        ...(step.deposit
          ? { deposit: { percent: draft.deposit ? draft.percent : 0, pix_key: draft.pix_key } }
          : {}),
      };
    }
  }
}

const isDone = ({ setup }: SetupContext, id: string) =>
  Boolean(setup.steps.find((step) => step.id === id)?.done);

/**
 * Para onde ir depois de `from`: o próximo passo sem resposta que o dono não deixou para depois;
 * sem nenhum, o primeiro sem o qual a IA não atende; sem nenhum, o fim.
 */
export function nextPlace(
  context: SetupContext,
  skipped: readonly string[],
  from?: string,
): SetupPlace {
  const { steps } = context;
  const start = steps.findIndex((step) => step.id === from) + 1;
  const pending = [...steps.slice(start), ...steps.slice(0, start)].filter(
    (step) => !isDone(context, step.id),
  );
  const next =
    pending.find((step) => !skipped.includes(step.id)) ?? pending.find((step) => step.required);
  return next?.id ?? 'end';
}

const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const WEEK = [1, 2, 3, 4, 5, 6, 0].map((day) => ({ day, label: DAY_NAMES[day]! }));

export function hourLabel(time: string): string {
  if (time === '23:59') return 'meia-noite';
  const [hour, minute] = time.split(':');
  return `${Number(hour)}h${minute === '00' ? '' : minute}`;
}

/** "Limpeza, Canal e mais 3". */
export function shortList(names: string[]): string {
  if (names.length < 3) return names.join(' e ');
  return `${names[0]}, ${names[1]} e mais ${names.length - 2}`;
}

function hoursSummary({ days, start, end }: SetupHours): string {
  const order = WEEK.filter(({ day }) => days.includes(day));
  const which =
    order.length === 7
      ? 'Todo dia'
      : order.map(({ day }) => day).join() === '1,2,3,4,5'
        ? 'Seg a sex'
        : order.length > 2 &&
            order.every(
              ({ day }, i) =>
                !i ||
                WEEK.findIndex((d) => d.day === day) ===
                  WEEK.findIndex((d) => d.day === order[i - 1]!.day) + 1,
            )
          ? `${order[0]!.label} a ${order[order.length - 1]!.label.toLowerCase()}`
          : shortList(order.map(({ label }) => label));
  return `${which}, ${hourLabel(start)} às ${hourLabel(end)}`;
}

const MODES = { delivery: 'Entrega', pickup: 'Retirada', both: 'Entrega e retirada' } as const;

const clean = (text: string) => text.replace(/[.\s]+$/, '');

/** O que foi respondido, em poucas palavras, no bloco do topo. */
export function stepSummary(step: SetupStep, { home, setup }: SetupContext): string {
  switch (step.kind) {
    case 'channels':
      return [setup.channels.whatsapp && 'WhatsApp', setup.channels.instagram && 'Instagram']
        .filter(Boolean)
        .join(' e ');
    case 'offers':
      return shortList(setup.offers.map((offer) => offer.name));
    case 'schedule':
      return setup.hours ? hoursSummary(setup.hours) : '';
    case 'delivery':
      return setup.delivery ? MODES[setup.delivery.mode] : '';
    case 'lead_questions':
      return shortList(
        setup.lead_questions.map(
          (question) =>
            leadQuestionOptions(home.niche_template).find((option) => option.question === question)
              ?.label ?? question,
        ),
      );
    case 'questions': {
      if (step.hours && setup.hours) return hoursSummary(setup.hours);
      const { either } = step;
      if (either)
        return shortList(
          [either.first, either.second]
            .filter(({ id }) => setup.answers[id] === true)
            .map(({ label }) => label),
        );
      // O texto e a escolha dizem mais do que "sim" ou "não".
      for (const { question, visible } of stepQuestions(step, home, setup.answers)) {
        const answer = setup.answers[question.id];
        if (!visible || typeof answer !== 'string') continue;
        return clean(question.options?.find((option) => option.value === answer)?.label ?? answer);
      }
      return 'Respondido';
    }
  }
}
