import { signal } from '@preact/signals';
import type { ScheduleDay } from '../../account/business-profile-contract';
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
  currentStep,
  isLastStep,
  nextStep,
  previousStep,
  stepQuestion,
  withAnswer,
  withNiche,
  type CreationState,
} from './creation-steps';

// Criação do negócio pelo ramo: uma pergunta por tela, montadas pelo pacote do ramo. O painel
// guarda as respostas e só fala com o servidor no fim, para criar (ou montar de novo um negócio
// que ainda está vazio).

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

export function chooseCreationNiche(niche: ReadyNicheId) {
  if (creationState.value.pending) return;
  creationState.value = withNiche(creationState.value, niche);
}

/** Resposta de um toque: sim/não, opção do ramo ou sozinho/equipe. */
export function answerCreationStep(value: NicheAnswerValue) {
  const state = creationState.value;
  if (state.pending) return;
  if (currentStep(state) === 'team') {
    if (value === 'solo' || value === 'team')
      creationState.value = nextStep({ ...state, team: value });
    return;
  }
  const question = stepQuestion(state);
  if (question) creationState.value = withAnswer(state, question.id, value);
}

export function changeCreationText(field: 'name' | 'address' | 'answer', value: string) {
  const state = creationState.value;
  if (field !== 'answer') {
    patch({ [field]: value, error: '' });
    return;
  }
  const question = stepQuestion(state);
  if (question) patch({ answers: { ...state.answers, [question.id]: value }, error: '' });
}

export function changeCreationSchedule(schedule: ScheduleDay[]) {
  patch({ schedule, error: '' });
}

/** Segue para o próximo passo; no último, cria o negócio. */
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
    patch({
      pending: false,
      done: { name: created.workspace?.name ?? '', slug: created.workspace?.slug ?? '' },
    });
    if (!rebuild) await loadSidebarWorkspaces();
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

/** Depois de pronto: entra no Início do negócio, que mostra o caminho até a IA atender. */
export function enterCreatedBusiness() {
  const done = creationState.value.done;
  if (!done?.slug) return;
  const hash = '#inicio';
  const rebuilt = creationState.value.mode === 'rebuild';
  creationState.value = closedCreation();
  if (!rebuilt) {
    navigateToWorkspace(done.slug, hash);
    return;
  }
  // O negócio foi remontado no lugar: a página recarrega para montar o menu do jeito novo.
  location.assign(workspaceHomeUrl(done.slug, hash));
  location.reload();
}
