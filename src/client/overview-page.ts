import { h } from 'preact';
import { mountScreen } from './components';
import {
  type Overview,
  OverviewScreen,
  type OverviewState,
  type OverviewWorkspace,
} from './overview/overview-screen';

const node = <T = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const field = (form: HTMLFormElement, name: string) =>
  form.querySelector(`[name="${name}"]`) as unknown as HTMLInputElement;

const view: OverviewState = { overview: null, status: '', error: false };
let overviewRequest: AbortController | null = null;
let quotaWorkspace: OverviewWorkspace | null = null;

async function request(path: string, options?: RequestInit) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || 'Não foi possível completar a solicitação.');
  }
  return response;
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function message(error: unknown) {
  return error instanceof Error ? error.message : 'Falha na solicitação.';
}

function draw() {
  const root = node('overviewRoot');
  if (!root) return;
  mountScreen(
    root,
    h(OverviewScreen, {
      state: { ...view },
      actions: {
        onPeriod: () => void loadOverviewView(),
        onFilter: draw,
        onQuota: (slug) => {
          const row = view.overview?.workspaces.find((item) => item.slug === slug);
          if (row?.owns) editQuota(row);
        },
      },
    }),
  );
}

async function loadOverviewView(background = false) {
  if (
    background &&
    (overviewRequest ||
      node<HTMLDialogElement>('overviewQuotaDialog').open ||
      document.querySelector('#overviewRows button:disabled'))
  )
    return;
  overviewRequest?.abort();
  const controller = new AbortController();
  overviewRequest = controller;
  if (!view.overview) {
    view.status = 'Carregando workspaces…';
    draw();
  }
  try {
    const period = node<HTMLSelectElement>('overviewPeriod').value;
    const result: Overview = await (
      await request('/api/overview?period=' + encodeURIComponent(period), {
        signal: controller.signal,
      })
    ).json();
    if (controller.signal.aborted) return;
    if (JSON.stringify(view.overview) !== JSON.stringify(result) || view.error) {
      Object.assign(view, { overview: result, status: '', error: false });
      draw();
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      Object.assign(view, { status: message(error), error: true });
      draw();
    }
  } finally {
    if (overviewRequest === controller) overviewRequest = null;
  }
}

function editQuota(row: OverviewWorkspace) {
  quotaWorkspace = row;
  const form = node<HTMLFormElement>('overviewQuotaForm');
  field(form, 'limit').value = row.quota.limit === null ? '' : String(row.quota.limit);
  node('overviewQuotaWorkspace').textContent = row.name;
  node('overviewQuotaStatus').textContent = '';
  node<HTMLDialogElement>('overviewQuotaDialog').showModal();
}

if (node('viewOverview')) {
  window.loadOverviewView = loadOverviewView;
  draw();
  setInterval(() => {
    if (!document.hidden && document.body.dataset.view === 'overview') void loadOverviewView(true);
  }, 10_000);
  node('overviewQuotaCancel').onclick = () =>
    node<HTMLDialogElement>('overviewQuotaDialog').close();
  const form = node<HTMLFormElement>('overviewQuotaForm');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!quotaWorkspace) return;
    const button = form.querySelector('button[type=submit]') as unknown as HTMLButtonElement;
    button.disabled = true;
    const value = field(form, 'limit').value;
    try {
      await request(
        '/api/overview/workspaces/' + encodeURIComponent(quotaWorkspace.slug) + '/quota',
        json('PATCH', { monthly_responses_limit: value === '' ? null : Number(value) }),
      );
      node<HTMLDialogElement>('overviewQuotaDialog').close();
      await loadOverviewView();
    } catch (error) {
      node('overviewQuotaStatus').textContent = message(error);
    } finally {
      button.disabled = false;
    }
  });
}
