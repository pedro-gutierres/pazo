import { signal } from '@preact/signals';
import {
  accountOverviewPath,
  businessCreationPath,
  isBusinessCreationPath,
} from '../../shared/dashboard-navigation';
import type { NicheAnswerValue, ReadyNicheId } from '../../shared/niche-packs';
import { dashboardContext } from '../core/context';
import { ApiError, apiJson } from '../core/fetch';
import { currentUser } from '../core/state';
import { reportError } from '../core/report';
import { loadSidebarWorkspaces, navigateToWorkspace, workspaceHomeUrl } from '../core/workspaces';
import {
  canContinue,
  closedCreation,
  creationPayload,
  isLastStep,
  newCreationRequestId,
  nextStep,
  previousStep,
  stepQuestion,
  withAnswer,
  withNiche,
  type CreationState,
} from './creation-steps';

// Criação curta do negócio pelo ramo: ramo -> (fechamento se houver >1) -> nome -> #inicio direto.

export type { CreationState };

const closed = closedCreation();

export const creationState = signal<CreationState>(closed);

function patch(next: Partial<CreationState>) {
  creationState.value = { ...creationState.value, ...next };
}

function creationUserSlug() {
  return dashboardContext?.userSlug || currentUser.value?.slug;
}

/** Quem abriu as perguntas a partir de outra tela: fechar volta para ela pelo histórico. */
let pushedCreationUrl = false;

/** As perguntas têm endereço próprio (`/<conta>/novo-negocio`), que pode ser aberto direto. */
export function openBusinessCreation() {
  if (creationState.value.pending) return;
  creationState.value = { ...closedCreation(), open: true };
  if (typeof location === 'undefined' || isBusinessCreationPath(location.pathname)) return;
  const path = businessCreationPath(creationUserSlug());
  if (path === '/home') return;
  history.pushState(null, '', path);
  pushedCreationUrl = true;
}

function leaveCreationUrl() {
  if (typeof location === 'undefined' || !isBusinessCreationPath(location.pathname)) return;
  if (pushedCreationUrl) {
    pushedCreationUrl = false;
    history.back();
    return;
  }
  history.replaceState(null, '', accountOverviewPath(creationUserSlug()));
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (!isBusinessCreationPath(location.pathname)) pushedCreationUrl = false;
    const state = creationState.value;
    if (state.open && state.mode === 'create' && !isBusinessCreationPath(location.pathname)) {
      creationState.value = closedCreation();
    }
  });
}

/** "Não era bem isso? Conte de novo": só para negócio ainda vazio, do próprio titular. */
export function openBusinessRebuild(slug: string) {
  if (creationState.value.pending || !slug) return;
  creationState.value = { ...closedCreation(), open: true, mode: 'rebuild', slug };
}

export function closeBusinessCreation() {
  if (creationState.value.pending) return;
  const { mode } = creationState.value;
  creationState.value = closedCreation();
  if (mode === 'create') leaveCreationUrl();
}

export function backBusinessCreation() {
  if (creationState.value.pending) return;
  creationState.value = previousStep(creationState.value);
}

/** Retorna ao passo de ramo conservando o nome já digitado. */
export function changeCreationNiche() {
  if (creationState.value.pending) return;
  patch({ step: 0, error: '' });
}

export function togglePreparingForClient() {
  if (creationState.value.pending) return;
  patch({ preparingForClient: !creationState.value.preparingForClient });
}

export function chooseCreationNiche(niche: ReadyNicheId) {
  if (creationState.value.pending) return;
  creationState.value = withNiche(creationState.value, niche);
}

export function answerCreationStep(value: NicheAnswerValue) {
  const state = creationState.value;
  if (state.pending) return;
  const question = stepQuestion(state);
  if (question) creationState.value = withAnswer(state, question.id, value);
}

export function changeCreationText(field: 'name' | 'answer', value: string) {
  const state = creationState.value;
  if (field === 'name') {
    const changed = state.name !== value;
    patch({
      name: value,
      error: '',
      requestId: changed ? newCreationRequestId() : state.requestId,
    });
    return;
  }
  const question = stepQuestion(state);
  if (question) {
    const changed = state.answers[question.id] !== value;
    patch({
      answers: { ...state.answers, [question.id]: value },
      error: '',
      requestId: changed ? newCreationRequestId() : state.requestId,
    });
  }
}

/** Segue para o próximo passo; no último, cria o negócio e vai direto para #inicio. */
export async function continueBusinessCreation() {
  const state = creationState.value;
  if (state.pending || !state.open || !canContinue(state)) return;
  if (!isLastStep(state)) {
    creationState.value = nextStep(state);
    return;
  }
  await finishBusinessCreation();
}

function stepError(error: unknown): string {
  if (error instanceof ApiError && error.status !== 500) return error.message;
  return 'Não consegui continuar agora. Tente de novo em instantes.';
}

interface CreatedBusiness {
  workspace?: { slug?: string; name?: string };
}

async function finishBusinessCreation() {
  const state = creationState.value;
  const rebuild = state.mode === 'rebuild';
  patch({ pending: true, error: '', planUrl: '' });
  try {
    const created = await apiJson<CreatedBusiness>(
      rebuild ? '/api/workspace/rebuild' : '/api/workspaces',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(rebuild ? { 'X-Workspace-Slug': state.slug } : {}),
        },
        body: JSON.stringify(creationPayload(state)),
      },
    );
    const slug = created.workspace?.slug || state.slug;
    if (!rebuild) await loadSidebarWorkspaces();
    creationState.value = closedCreation();
    if (!slug) return;
    const hash = '#inicio';
    if (!rebuild) {
      navigateToWorkspace(slug, hash);
      return;
    }
    location.assign(workspaceHomeUrl(slug, hash));
    location.reload();
  } catch (error) {
    let planUrl = '';
    if (error instanceof ApiError && error.code === 'WORKSPACE_LIMIT_REACHED') {
      await loadSidebarWorkspaces();
      planUrl = accountOverviewPath(creationUserSlug()) + '#plan';
    }
    reportError('[BUSINESS_CREATION_FINISH]', error, 'warn');
    patch({ pending: false, error: stepError(error), planUrl });
  }
}
