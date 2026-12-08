import { dashboardMounts } from '../dashboard/mounts';
import { apiJson } from '../core/fetch';
import type { WorkspaceQuotaResponse } from '../../account/workspace-contract';
import type { Overview } from '../../app/overview-contract';
import { h } from 'preact';
import { mountScreen } from '../components';
import { registerScreen } from '../core/screens';
import {
  initialOverviewState,
  type OverviewActions,
  OverviewScreen,
  type OverviewState,
} from './overview-screen';
import { dashboardContext } from '../core/context';
import { openBusinessCreation, openBusinessRebuild } from '../creation/creation-flow';
import { isTeamPortal } from '../core/router';

// Molde das telas do painel: o estado mora aqui, a tela é desenhada só a partir dele, e o
// núcleo chama o carregamento pela aba registrada.
const state: OverviewState = { ...initialOverviewState };
let overviewRequest: AbortController | null = null;

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Falha na solicitação.';
}

function update(changes: Partial<OverviewState>) {
  Object.assign(state, changes);
  draw();
}

const actions: OverviewActions = {
  onCreate: () => openBusinessCreation(),
  onQuota: (slug) => {
    const row = state.overview?.workspaces.find((item) => item.slug === slug);
    if (!row?.owns) return;
    const limit = row.quota.limit === null ? '' : String(row.quota.limit);
    update({ quota: { slug, name: row.name, limit, saving: false, error: '' } });
  },
  onQuotaInput: (limit) => {
    if (state.quota) update({ quota: { ...state.quota, limit } });
  },
  onQuotaClose: () => update({ quota: null }),
  onQuotaSave: () => void saveQuota(),
  onRebuild: (slug) => openBusinessRebuild(slug),
};

function draw() {
  const root = dashboardMounts.overviewRoot;
  // O slug da conta é lido a cada desenho: ele pode chegar depois, pela lista de negócios.
  const userSlug = dashboardContext.userSlug ?? '';
  const canCreate = !isTeamPortal();
  if (root)
    mountScreen(root, h(OverviewScreen, { state: { ...state, userSlug, canCreate }, actions }));
}

export async function loadOverviewView(background = false) {
  // A atualização automática não atropela um carregamento em curso nem a janela de limite.
  if (background && (overviewRequest || state.quota)) return;
  overviewRequest?.abort();
  const controller = new AbortController();
  overviewRequest = controller;
  if (!state.overview) update({ status: 'Carregando negócios…' });
  try {
    // Os cartões mostram o número do dia de cada negócio.
    const result = await apiJson<Overview>('/api/overview?period=today', {
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    if (JSON.stringify(state.overview) !== JSON.stringify(result) || state.error)
      update({ overview: result, status: '', error: false });
  } catch (error) {
    if (!controller.signal.aborted) update({ status: message(error), error: true });
  } finally {
    if (overviewRequest === controller) overviewRequest = null;
  }
}

async function saveQuota() {
  const quota = state.quota;
  if (!quota) return;
  update({ quota: { ...quota, saving: true, error: '' } });
  try {
    await apiJson<WorkspaceQuotaResponse>(
      '/api/overview/workspaces/' + encodeURIComponent(quota.slug) + '/quota',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          monthly_responses_limit: quota.limit === '' ? null : Number(quota.limit),
        }),
      },
    );
    update({ quota: null });
    await loadOverviewView();
  } catch (error) {
    if (state.quota) update({ quota: { ...state.quota, saving: false, error: message(error) } });
  }
}

if (dashboardMounts.overviewRoot) {
  registerScreen('overview', (options) => loadOverviewView(options === true));
  draw();
  setInterval(() => {
    if (!document.hidden && document.body.dataset.view === 'overview') void loadOverviewView(true);
  }, 10_000);
}
