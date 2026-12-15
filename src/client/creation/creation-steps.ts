import type { CreationBody } from '../../app/workspace/business-creation-contract';
import {
  creationNicheQuestions,
  getReadyNichePack,
  type NicheAnswerValue,
  type NicheAnswers,
  type NicheQuestion,
  type ReadyNicheId,
} from '../../shared/niche-packs';

// Criação curta do negócio pelo ramo: ramo -> (escolha de fechamento só quando houver >1) -> nome.
// Não pergunta equipe, endereço, sinal nem horários; o resto vive nas telas próprias.

export type CreationStepId = 'niche' | `q:${string}` | 'name';
export type CreationMode = 'create' | 'rebuild';

export interface CreationState {
  open: boolean;
  mode: CreationMode;
  /** Negócio que será montado de novo (só no modo `rebuild`). */
  slug: string;
  niche: ReadyNicheId | null;
  answers: NicheAnswers;
  name: string;
  /** Preferência local: abre a nota discreta de titularidade e cobrança para agências. */
  preparingForClient: boolean;
  /** UUID de idempotência da submissão atual; preservado em nova tentativa de rede. */
  requestId: string;
  /** Posição em `creationSteps`. */
  step: number;
  pending: boolean;
  error: string;
  planUrl: string;
}

export function newCreationRequestId(): string {
  return crypto.randomUUID();
}

export function closedCreation(): CreationState {
  return {
    open: false,
    mode: 'create',
    slug: '',
    niche: null,
    answers: {},
    name: '',
    preparingForClient: false,
    requestId: newCreationRequestId(),
    step: 0,
    pending: false,
    error: '',
    planUrl: '',
  };
}

export function creationSteps(niche: ReadyNicheId | null, answers: NicheAnswers): CreationStepId[] {
  if (!niche) return ['niche'];
  const questions = creationNicheQuestions(getReadyNichePack(niche), answers);
  return ['niche', ...questions.map((q) => `q:${q.id}` as const), 'name'];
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

/** Escolhe ramo: conserva o nome já digitado, descarta respostas incompatíveis e gera novo requestId se mudou. */
export function withNiche(state: CreationState, niche: ReadyNicheId): CreationState {
  const changed = state.niche !== niche;
  const answers = changed ? {} : state.answers;
  return {
    ...state,
    niche,
    answers,
    requestId: changed ? newCreationRequestId() : state.requestId,
    step: 1,
    error: '',
  };
}

/** Grava a resposta da pergunta atual de criação e segue para a próxima. */
export function withAnswer(
  state: CreationState,
  id: string,
  value: NicheAnswerValue,
): CreationState {
  const changed = state.answers[id] !== value;
  const nextAnswers = { ...state.answers, [id]: value };
  const visible = state.niche
    ? new Set(creationNicheQuestions(getReadyNichePack(state.niche), nextAnswers).map((q) => q.id))
    : new Set<string>();
  const cleanAnswers = Object.fromEntries(
    Object.entries(nextAnswers).filter(([key]) => visible.has(key)),
  );
  return nextStep({
    ...state,
    answers: cleanAnswers,
    requestId: changed ? newCreationRequestId() : state.requestId,
  });
}

export function canContinue(state: CreationState): boolean {
  const step = currentStep(state);
  if (step === 'niche') return state.niche !== null;
  if (step === 'name') return state.name.trim().length >= 2;
  const question = stepQuestion(state);
  if (question?.required) return state.answers[question.id] !== undefined;
  return true;
}

export function creationPayload(state: CreationState): CreationBody {
  if (!state.niche) throw new Error('Criação incompleta.');
  const visible = new Set(
    creationNicheQuestions(getReadyNichePack(state.niche), state.answers).map((q) => q.id),
  );
  const answers = Object.fromEntries(
    Object.entries(state.answers).filter(([id]) => visible.has(id)),
  );
  return {
    niche: state.niche,
    name: state.name.trim(),
    answers,
    requestId: state.requestId,
  };
}
