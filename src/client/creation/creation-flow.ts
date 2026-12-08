import { signal } from '@preact/signals';
import {
  CREATION_FIRST_QUESTION,
  type CreationOutReason,
  type CreationQuestion,
  type CreationStepResult,
  type CreationTurn,
} from '../../app/business-creation-contract';
import {
  accountOverviewPath,
  businessCreationPath,
  isBusinessCreationPath,
} from '../../shared/dashboard-navigation';
import { dashboardContext } from '../core/context';
import { ApiError, apiJson } from '../core/fetch';
import { currentUser } from '../core/state';
import { reportError } from '../core/report';
import { loadSidebarWorkspaces, navigateToWorkspace, workspaceHomeUrl } from '../core/workspaces';

// Perguntas de criação do negócio: uma por tela, conduzidas pelo servidor. O painel guarda a
// conversa e a reenvia inteira a cada passo; quem decide o que perguntar e o que montar é o
// servidor. "Montar de novo" usa a mesma conversa num negócio que ainda está vazio.

export type CreationMode = 'create' | 'rebuild';

export interface CreationState {
  open: boolean;
  mode: CreationMode;
  /** Negócio que será montado de novo (só no modo `rebuild`). */
  slug: string;
  /** Perguntas já respondidas, na ordem. */
  turns: CreationTurn[];
  question: Pick<CreationQuestion, 'text' | 'options'>;
  draft: string;
  asked: number;
  max: number;
  pending: boolean;
  error: string;
  planUrl: string;
  out: CreationOutReason | null;
  done: { name: string; slug: string; team: boolean } | null;
}

const FIRST: CreationState['question'] = {
  text: CREATION_FIRST_QUESTION,
  options: [],
};

const closed: CreationState = {
  open: false,
  mode: 'create',
  slug: '',
  turns: [],
  question: FIRST,
  draft: '',
  asked: 0,
  max: 0,
  pending: false,
  error: '',
  planUrl: '',
  out: null,
  done: null,
};

export const creationState = signal<CreationState>(closed);

function patch(next: Partial<CreationState>) {
  creationState.value = { ...creationState.value, ...next };
}

/** Quem abriu as perguntas a partir de outra tela: fechar volta para ela pelo histórico. */
let pushedCreationUrl = false;

function creationUserSlug() {
  return dashboardContext?.userSlug || currentUser.value?.slug;
}

/** As perguntas têm endereço próprio (`/<conta>/novo-negocio`), que pode ser aberto direto. */
export function openBusinessCreation() {
  if (creationState.value.pending) return;
  creationState.value = { ...closed, open: true };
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
      creationState.value = closed;
    }
  });
}

/** "Não era bem isso? Conte de novo": só para negócio ainda vazio, do próprio titular. */
export function openBusinessRebuild(slug: string) {
  if (creationState.value.pending || !slug) return;
  creationState.value = { ...closed, open: true, mode: 'rebuild', slug };
}

export function closeBusinessCreation() {
  if (creationState.value.pending) return;
  const { mode } = creationState.value;
  creationState.value = closed;
  if (mode === 'create') leaveCreationUrl();
}

export function restartBusinessCreation() {
  const { mode, slug } = creationState.value;
  creationState.value = { ...closed, open: true, mode, slug };
}

export function changeCreationDraft(draft: string) {
  patch({ draft, error: '' });
}

/** Volta uma pergunta, com a resposta anterior no campo para corrigir. */
export function backBusinessCreation() {
  const state = creationState.value;
  const last = state.turns.at(-1);
  if (state.pending || !last) return;
  const turns = state.turns.slice(0, -1);
  patch({
    turns,
    question: turns.length ? { text: last.question, options: [] } : FIRST,
    draft: last.answer,
    asked: Math.max(0, state.asked - 1),
    error: '',
    out: null,
  });
}

function stepError(error: unknown): string {
  if (error instanceof ApiError && error.status !== 500) return error.message;
  return 'Não consegui continuar agora. Tente de novo em instantes.';
}

export async function answerBusinessCreation(answer: string) {
  const state = creationState.value;
  const text = answer.trim();
  if (state.pending || !state.open) return;
  if (!text) {
    patch({ error: 'Escreva uma resposta para continuar.' });
    return;
  }
  const turns = [...state.turns, { question: state.question.text, answer: text.slice(0, 600) }];
  patch({ pending: true, error: '', planUrl: '' });
  let result: CreationStepResult;
  try {
    result = await apiJson<CreationStepResult>('/api/business-creation/step', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ turns }),
    });
  } catch (error) {
    reportError('[BUSINESS_CREATION_STEP]', error, 'warn');
    patch({ pending: false, error: stepError(error), draft: text });
    return;
  }
  if (result.kind === 'ask') {
    patch({
      pending: false,
      turns,
      question: {
        text: result.question.text,
        options: result.question.options,
      },
      draft: '',
      asked: result.asked,
      max: result.max,
    });
    return;
  }
  if (result.kind === 'out') {
    patch({ pending: false, turns, out: result.reason, draft: '' });
    return;
  }
  await finishBusinessCreation(turns, result.decision);
}

interface CreatedBusiness {
  workspace?: { slug?: string; name?: string };
  team_structure?: 'solo' | 'team' | null;
}

async function finishBusinessCreation(turns: CreationTurn[], decision: string) {
  const { mode, slug: rebuildSlug } = creationState.value;
  const rebuild = mode === 'rebuild';
  try {
    const created = await apiJson<CreatedBusiness>(
      rebuild ? '/api/workspace/rebuild' : '/api/workspaces',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(rebuild ? { 'X-Workspace-Slug': rebuildSlug } : {}),
        },
        body: JSON.stringify({ decision }),
      },
    );
    const slug = created.workspace?.slug ?? '';
    patch({
      pending: false,
      turns,
      draft: '',
      done: {
        name: created.workspace?.name ?? '',
        slug,
        team: created.team_structure === 'team',
      },
    });
    if (!rebuild) await loadSidebarWorkspaces();
  } catch (error) {
    let planUrl = '';
    if (error instanceof ApiError && error.code === 'WORKSPACE_LIMIT_REACHED') {
      await loadSidebarWorkspaces();
      planUrl = accountOverviewPath(creationUserSlug()) + '#plan';
    }
    reportError('[BUSINESS_CREATION_FINISH]', error, 'warn');
    // A última resposta volta ao campo para tentar de novo.
    patch({
      pending: false,
      error: stepError(error),
      planUrl,
      draft: turns.at(-1)?.answer ?? '',
    });
  }
}

/** Depois de pronto: entra no negócio, pela Equipe quando o dono disse que tem equipe. */
export function enterCreatedBusiness() {
  const done = creationState.value.done;
  if (!done?.slug) return;
  const hash = done.team ? '#pessoas' : '#atendimento';
  const rebuilt = creationState.value.mode === 'rebuild';
  creationState.value = closed;
  if (!rebuilt) {
    navigateToWorkspace(done.slug, hash);
    return;
  }
  // O negócio foi remontado no lugar: a página recarrega para montar o menu do jeito novo.
  location.assign(workspaceHomeUrl(done.slug, hash));
  location.reload();
}
