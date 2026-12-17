import type { CreationBody } from '../../app/workspace/business-creation-contract';
import type { ReadyNicheId } from '../../shared/niche-packs';

// Criação curta do negócio pelo nicho: nicho -> nome.
// Não pergunta equipe, endereço, sinal nem horários; o resto vive nas telas próprias.

export type CreationStepId = 'niche' | 'name';
export type CreationMode = 'create' | 'rebuild';

export interface CreationState {
  open: boolean;
  mode: CreationMode;
  /** Negócio que será montado de novo (só no modo `rebuild`). */
  slug: string;
  niche: ReadyNicheId | null;
  name: string;
  /** UUID de idempotência da submissão atual; preservado em nova tentativa de rede. */
  requestId: string;
  /** 0 escolhe o nicho; 1 pergunta o nome. */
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
    name: '',
    requestId: newCreationRequestId(),
    step: 0,
    pending: false,
    error: '',
    planUrl: '',
  };
}

export function currentStep(state: CreationState): CreationStepId {
  return state.niche && state.step > 0 ? 'name' : 'niche';
}

export function nextStep(state: CreationState): CreationState {
  return { ...state, step: state.step + 1, error: '' };
}

export function previousStep(state: CreationState): CreationState {
  return { ...state, step: Math.max(0, state.step - 1), error: '' };
}

/** Escolhe nicho: conserva o nome já digitado e gera novo requestId se mudou. */
export function withNiche(state: CreationState, niche: ReadyNicheId): CreationState {
  const changed = state.niche !== niche;
  return {
    ...state,
    niche,
    requestId: changed ? newCreationRequestId() : state.requestId,
    step: 1,
    error: '',
  };
}

export function canContinue(state: CreationState): boolean {
  if (currentStep(state) === 'niche') return state.niche !== null;
  return state.name.trim().length >= 2;
}

export function creationPayload(state: CreationState): CreationBody {
  if (!state.niche) throw new Error('Criação incompleta.');
  return { niche: state.niche, name: state.name.trim(), requestId: state.requestId };
}
