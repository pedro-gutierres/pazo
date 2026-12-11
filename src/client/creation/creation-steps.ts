import type { ScheduleDay } from '../../account/business-profile-contract';
import type { CreationBody } from '../../app/business-creation-contract';
import {
  getReadyNichePack,
  visibleNicheQuestions,
  type NicheAnswerValue,
  type NicheAnswers,
  type NicheQuestion,
  type ReadyNicheId,
} from '../../shared/niche-packs';
import { defaultSchedule } from '../business/business-draft';

// Passos da criação do negócio, sem DOM: o ramo, as perguntas do ramo (respeitando o que já foi
// respondido) e o que todo negócio precisa (nome, equipe, endereço e horários).

export type CreationStepId = 'niche' | `q:${string}` | 'name' | 'team' | 'address' | 'hours';
export type CreationMode = 'create' | 'rebuild';

export interface CreationState {
  open: boolean;
  mode: CreationMode;
  /** Negócio que será montado de novo (só no modo `rebuild`). */
  slug: string;
  niche: ReadyNicheId | null;
  answers: NicheAnswers;
  name: string;
  team: '' | 'solo' | 'team';
  address: string;
  schedule: ScheduleDay[];
  /** Posição em `creationSteps`. */
  step: number;
  pending: boolean;
  error: string;
  planUrl: string;
  done: { name: string; slug: string } | null;
}

export function closedCreation(): CreationState {
  return {
    open: false,
    mode: 'create',
    slug: '',
    niche: null,
    answers: {},
    name: '',
    team: '',
    address: '',
    schedule: defaultSchedule(),
    step: 0,
    pending: false,
    error: '',
    planUrl: '',
    done: null,
  };
}

const COMMON_STEPS: CreationStepId[] = ['name', 'team', 'address', 'hours'];

export function creationSteps(niche: ReadyNicheId | null, answers: NicheAnswers): CreationStepId[] {
  if (!niche) return ['niche'];
  const questions = visibleNicheQuestions(getReadyNichePack(niche), answers);
  return ['niche', ...questions.map((q) => `q:${q.id}` as const), ...COMMON_STEPS];
}

export function currentStep(state: CreationState): CreationStepId {
  const steps = creationSteps(state.niche, state.answers);
  return steps[Math.min(state.step, steps.length - 1)]!;
}

export function stepQuestion(state: CreationState): NicheQuestion | null {
  const step = currentStep(state);
  if (!state.niche || !step.startsWith('q:')) return null;
  const id = step.slice(2);
  return getReadyNichePack(state.niche).questions.find((q) => q.id === id) ?? null;
}

export function isLastStep(state: CreationState): boolean {
  return state.step >= creationSteps(state.niche, state.answers).length - 1;
}

export function nextStep(state: CreationState): CreationState {
  return { ...state, step: state.step + 1, error: '' };
}

export function previousStep(state: CreationState): CreationState {
  return { ...state, step: Math.max(0, state.step - 1), error: '' };
}

export function withNiche(state: CreationState, niche: ReadyNicheId): CreationState {
  const answers = state.niche === niche ? state.answers : {};
  return { ...state, niche, answers, step: 1, error: '' };
}

/** Grava a resposta da pergunta atual e segue para a próxima. */
export function withAnswer(
  state: CreationState,
  id: string,
  value: NicheAnswerValue,
): CreationState {
  return nextStep({ ...state, answers: { ...state.answers, [id]: value } });
}

/** O passo atual já pode seguir? Texto do ramo e endereço são opcionais. */
export function canContinue(state: CreationState): boolean {
  const step = currentStep(state);
  if (step === 'niche') return state.niche !== null;
  if (step === 'name') return state.name.trim().length >= 2;
  if (step === 'team') return state.team !== '';
  if (step === 'hours') return state.schedule.some((day) => day.enabled);
  const question = stepQuestion(state);
  if (question?.required) return state.answers[question.id] !== undefined;
  return true;
}

export function creationPayload(state: CreationState): CreationBody & {
  schedule_days: ScheduleDay[];
} {
  if (!state.niche || !state.team) throw new Error('Criação incompleta.');
  const visible = new Set(
    visibleNicheQuestions(getReadyNichePack(state.niche), state.answers).map((q) => q.id),
  );
  const answers = Object.fromEntries(
    Object.entries(state.answers).filter(([id]) => visible.has(id)),
  );
  return {
    niche: state.niche,
    name: state.name.trim(),
    answers,
    ...(state.address.trim() ? { address: state.address.trim() } : {}),
    schedule_days: state.schedule,
    team_structure: state.team,
  };
}
