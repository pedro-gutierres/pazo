import type { CreationBody } from '../../app/workspace/business-creation-contract';
import type { ReadyNicheId } from '../../shared/niche-packs';

// Criação curta do negócio: nicho e nome, numa tela só.
// Não pergunta equipe, endereço, sinal nem horários; o resto vive nas telas próprias.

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
  pending: boolean;
  error: string;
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
    pending: false,
    error: '',
  };
}

/** Escolhe nicho: conserva o nome já digitado e gera novo requestId se mudou. */
export function withNiche(state: CreationState, niche: ReadyNicheId): CreationState {
  return {
    ...state,
    niche,
    requestId: state.niche === niche ? state.requestId : newCreationRequestId(),
    error: '',
  };
}

export function canCreate(state: CreationState): boolean {
  return state.niche !== null && state.name.trim().length >= 2;
}

export function creationPayload(state: CreationState): CreationBody {
  if (!state.niche) throw new Error('Criação incompleta.');
  return { niche: state.niche, name: state.name.trim(), requestId: state.requestId };
}
