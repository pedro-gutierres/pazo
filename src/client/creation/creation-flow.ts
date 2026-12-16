import { signal } from '@preact/signals';
import {
  accountPath,
  businessCreationPath,
  isBusinessCreationPath,
} from '../../shared/dashboard-navigation';
import type { NicheAnswerValue, ReadyNicheId } from '../../shared/niche-packs';
import { dashboardContext } from '../core/context';
import { shownAddress } from '../core/dashboard-location';
import { businessCreationRoutes } from '../../app/workspace/business-creation-contract';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { currentUser } from '../core/state';
import { reportError } from '../core/report';
import { loadSidebarWorkspaces, navigateToWorkspace, workspaceHref } from '../core/workspaces';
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

// Criação curta do negócio pelo ramo: ramo -> (fechamento se houver >1) -> nome -> Início direto.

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
  history.replaceState(null, '', shownAddress() || accountPath(creationUserSlug()));
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    const state = creationState.value;
    if (isBusinessCreationPath(location.pathname)) {
      if (!state.open) creationState.value = { ...closedCreation(), open: true };
      return;
    }
    pushedCreationUrl = false;
    if (state.open && state.mode === 'create') creationState.value = closedCreation();
  });
}

/** "Ver meu plano": sai das perguntas e deixa o link abrir o Plano. */
export function leaveCreationForPlan() {
  pushedCreationUrl = false;
  creationState.value = closedCreation();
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

/** Segue para o próximo passo; no último, cria o negócio e vai direto para o Início. */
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

async function finishBusinessCreation() {
  const state = creationState.value;
  const rebuild = state.mode === 'rebuild';
  patch({ pending: true, error: '', planUrl: '' });
  try {
    const body = creationPayload(state);
    const created = rebuild
      ? await callApi(businessCreationRoutes.rebuild, { body, workspaceSlug: state.slug })
      : await callApi(businessCreationRoutes.create, { body });
    const slug = created.workspace.slug || state.slug;
    if (!rebuild) await loadSidebarWorkspaces();
    creationState.value = closedCreation();
    if (!slug) return;
    if (rebuild) location.assign(workspaceHref(slug, 'inicio'));
    else navigateToWorkspace(slug, 'inicio');
  } catch (error) {
    let planUrl = '';
    if (error instanceof ApiError && error.code === 'WORKSPACE_LIMIT_REACHED') {
      await loadSidebarWorkspaces();
      planUrl = accountPath(creationUserSlug(), 'plan');
    }
    reportError('[BUSINESS_CREATION_FINISH]', error, 'warn');
    patch({ pending: false, error: stepError(error), planUrl });
  }
}
