import { dashboardMounts } from '../dashboard/mounts';
import { apiJson } from '../core/fetch';
import type { WorkspaceQuotaResponse } from '../../account/workspace-contract';
import type { Overview } from '../../app/workspace/overview-contract';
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
import { openBusinessCreation } from '../creation/creation-flow';
import { isTeamPortal, selectNavigationTab } from '../core/router';

// Molde das telas do painel: o estado mora aqui, a tela é desenhada só a partir dele, e o
// núcleo chama o carregamento pela aba registrada.
const state: OverviewState = { ...initialOverviewState };
let overviewRequest: AbortController | null = null;
let overviewRevision = 0;
let searchTimer: ReturnType<typeof setTimeout> | null = null;

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Falha na solicitação.';
}

function update(changes: Partial<OverviewState>) {
  Object.assign(state, changes);
  draw();
}

const actions: OverviewActions = {
  onCreate: () => openBusinessCreation(),
  onOpenPlan: () => selectNavigationTab('plan'),
  onSearch: (query) => {
    update({ query, page: 1 });
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadOverviewView(), 180);
  },
  onStatusFilter: (statusFilter) => {
    update({ statusFilter, page: 1 });
    void loadOverviewView();
  },
  onClearSearch: () => {
    if (searchTimer) clearTimeout(searchTimer);
    update({ query: '', statusFilter: 'all', page: 1 });
    void loadOverviewView();
  },
  onPage: (page) => {
    update({ page: Math.max(1, page) });
    void loadOverviewView();
  },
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
};

function draw() {
  const root = dashboardMounts.overviewRoot;
  // O slug da conta é lido a cada desenho: ele pode chegar depois, pela lista de negócios.
  const userSlug = dashboardContext.userSlug ?? '';
  const canCreate = !isTeamPortal();
  if (root)
    mountScreen(root, h(OverviewScreen, { state: { ...state, userSlug, canCreate }, actions }));
}

function overviewUrl() {
  const params = new URLSearchParams({ period: 'today' });
  if (state.query.trim()) params.set('q', state.query.trim());
  if (state.statusFilter !== 'all') params.set('status', state.statusFilter);
  if (state.page > 1) params.set('page', String(state.page));
  return '/api/overview?' + params.toString();
}

export async function loadOverviewView(background = false) {
  // A atualização automática não atropela um carregamento em curso nem a janela de limite.
  if (background && (overviewRequest || state.quota)) return;
  overviewRequest?.abort();
  const controller = new AbortController();
  const requestRevision = ++overviewRevision;
  overviewRequest = controller;
  if (!state.overview) update({ status: 'Carregando negócios…' });
  try {
    // Os cartões mostram o número do dia de cada negócio.
    const result = await apiJson<Overview>(overviewUrl(), {
      signal: controller.signal,
    });
    if (controller.signal.aborted || requestRevision !== overviewRevision) return;
    if (JSON.stringify(state.overview) !== JSON.stringify(result) || state.error)
      update({ overview: result, status: '', error: false });
  } catch (error) {
    if (!controller.signal.aborted && requestRevision === overviewRevision)
      update({ status: message(error), error: true });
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
