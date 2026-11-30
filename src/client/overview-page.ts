import { channelNames, connectionTab } from '../shared/dashboard-navigation';
import type { SupportedChannel } from '../channels/core/channels';
import type { accountOverview } from '../account/overview-repo';
import { html, renderHtml, type TrustedHtml } from './html';

type Overview = Awaited<ReturnType<typeof accountOverview>>;
type Workspace = Overview['workspaces'][number];

const node = <T = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const field = (form: HTMLFormElement, name: string) =>
  form.querySelector(`[name="${name}"]`) as unknown as HTMLInputElement;
const number = new Intl.NumberFormat('pt-BR');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });
const dateTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  dateStyle: 'short',
  timeStyle: 'short',
});
const states = {
  connected: 'Conectado',
  disconnected: 'Desconectado',
  error: 'Falha na conexão',
  unconfigured: 'Nunca configurado',
  unknown: 'Aguardando verificação',
  exhausted: 'Limite atingido',
  warning: 'Acima de 80% do limite',
};

let overview: Overview | null = null;
let overviewRequest: AbortController | null = null;
let quotaWorkspace: Workspace | null = null;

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

function status(id: string, text = '') {
  node(id).textContent = text;
}
function message(error: unknown) {
  return error instanceof Error ? error.message : 'Falha na solicitação.';
}

function workspacePath(slug: string, tab?: string) {
  return (
    '/' +
    encodeURIComponent(window.__PAZO_CONTEXT__?.userSlug ?? '') +
    '/' +
    encodeURIComponent(slug) +
    '#' +
    (tab || 'regras')
  );
}

function quotaMeter(used: number, limit: number | null, state = 'ok'): TrustedHtml {
  const bar =
    limit === null
      ? ''
      : html`<progress
          class="pazo-overview-meter"
          data-state="${state}"
          value="${limit === 0 ? 1 : Math.min(used, limit)}"
          max="${Math.max(limit, 1)}"
          aria-label="Uso de respostas"
        ></progress>`;
  return html`<span>${number.format(used)} / ${limit === null ? 'sem limite' : number.format(limit)}</span>${bar}`;
}

const channels = ['whatsapp', 'instagram'] as const;

function connectionPath(slug: string, channel: SupportedChannel) {
  return workspacePath(slug, connectionTab(channel));
}

function channelHealth(row: Workspace, channel: SupportedChannel): TrustedHtml {
  const state = row[channel] ?? 'unconfigured';
  const updatedAt = channel === 'whatsapp' ? row.health_updated_at : row.instagram_updated_at;
  const failure = state === 'disconnected' || state === 'error';
  return html`<span class="${failure ? 'pazo-overview-critical' : ''}"><span class="pazo-channel-pill" data-channel-theme="${channel}"><i class="fa-brands fa-${channel}" aria-hidden="true"></i>${channelNames[channel]}</span> · ${states[state]}</span>${
    updatedAt
      ? html`<small>${dateTime.format(new Date(updatedAt.replace(' ', 'T') + (updatedAt.includes('T') ? '' : 'Z')))}</small>`
      : ''
  }`;
}

function channelActions(row: Workspace, channel: SupportedChannel): TrustedHtml {
  const state = row[channel] ?? 'unconfigured';
  const label =
    state === 'unconfigured' ? 'Conectar' : state === 'connected' ? 'Ver conexão' : 'Reconectar';
  return html`<a class="pazo-text-button" href="${connectionPath(row.slug, channel)}">${label} ${channelNames[channel]}</a>`;
}

function renderRows() {
  if (!overview) return;
  const search = node<HTMLInputElement>('overviewSearch').value.toLocaleLowerCase('pt-BR').trim();
  const filter = node<HTMLSelectElement>('overviewFilter').value;
  const alerts = new Set(overview.alerts.map((alert) => alert.slug));
  const rows = overview.workspaces.filter(
    (row) =>
      row.name.toLocaleLowerCase('pt-BR').includes(search) &&
      (filter !== 'alerts' || alerts.has(row.slug)) &&
      (filter !== 'connected' || channels.some((channel) => row[channel] === 'connected')) &&
      (filter !== 'paused' || row.ai_paused),
  );
  renderHtml(
    node('overviewRows'),
    html`${rows.map(
      (row) => html`<tr>
        <th scope="row">
          <a class="pazo-text-button" href="${workspacePath(row.slug)}">${row.name}</a>
          ${row.ai_paused ? html`<small>IA pausada</small>` : ''}
        </th>
        <td>${channels.map((channel) => html`<div>${channelHealth(row, channel)}</div>`)}</td>
        <td>
          ${number.format(row.metrics.leads)}<small>${number.format(row.metrics.paid)} via anúncio</small>
        </td>
        <td>
          ${number.format(row.metrics.appointments)}<small>${number.format(row.metrics.confirmed)} confirmados</small>
        </td>
        <td>
          ${money.format(row.metrics.revenue_cents / 100)}<small>${number.format(row.metrics.sales)} vendas</small>
        </td>
        <td>
          ${quotaMeter(row.quota.used, row.quota.limit, row.quota.state)}
          ${row.quota.state !== 'ok' ? html`<small>${states[row.quota.state]}</small>` : ''}
        </td>
        <td>
          <div class="pazo-overview-actions">
            ${channels.map((channel) => channelActions(row, channel))}
            ${row.owns ? html`<button class="pazo-text-button" type="button" data-overview-quota="${row.slug}">Editar limite</button>` : ''}
          </div>
        </td>
      </tr>`,
    )}`,
  );
  status(
    'overviewStatus',
    rows.length
      ? ''
      : overview.workspaces.length
        ? 'Nenhum workspace corresponde aos filtros.'
        : 'Você ainda não gerencia nenhum workspace.',
  );
}

function renderOverview() {
  if (!overview) return;
  const totals = overview.totals;
  const metric = (label: string, value: string) =>
    html`<div><dl><dt>${label}</dt><dd>${value}</dd></dl></div>`;
  renderHtml(
    node('overviewMetrics'),
    html`${metric('Leads recebidos', number.format(totals.leads))}${metric('Leads de anúncios', number.format(totals.paid))}${metric('Orgânicos identificados', number.format(totals.organic))}${metric('Agendamentos criados', number.format(totals.appointments))}${metric('Confirmações', number.format(totals.confirmed))}${metric('Vendas registradas', number.format(totals.sales))}${metric('Receita registrada', money.format(totals.revenue_cents / 100))}`,
  );
  const pool = overview.pool;
  node('overviewPoolPanel').hidden = !pool;
  if (pool) {
    renderHtml(
      node('overviewPool'),
      html`${quotaMeter(pool.used, pool.limit)}<p class="pazo-field-hint">
          ${number.format(pool.allocated)} respostas reservadas em limites individuais${pool.available !== null ? ' · ' + number.format(pool.available) + ' disponíveis' : ''}${pool.reset_at ? ' · Renova em ' + date.format(new Date(pool.reset_at)) : ''}
        </p>`,
    );
  }
  const workspaces = new Map(overview.workspaces.map((row) => [row.slug, row]));
  node('overviewAlertPanel').hidden = !overview.alerts.length;
  renderHtml(
    node('overviewAlerts'),
    html`${overview.alerts.map((alert) => {
      const row = workspaces.get(alert.slug);
      if (!row) return '';
      const connection = alert.kind === 'error' || alert.kind === 'disconnected';
      const channel =
        'channel' in alert && alert.channel === 'instagram' ? 'instagram' : 'whatsapp';
      return html`<li>
        <strong>${row.name}</strong>
        <span class="${connection ? 'pazo-overview-critical' : ''}"
          >${connection ? channelNames[channel] + ' · ' : ''}${states[alert.kind]}</span
        >
        ${
          connection
            ? html`<a class="pazo-text-button" href="${connectionPath(row.slug, channel)}">Reconectar ${channelNames[channel]}</a>`
            : row.owns
              ? html`<button class="pazo-text-button" type="button" data-overview-quota="${row.slug}">Editar limite</button>`
              : ''
        }
      </li>`;
    })}`,
  );
  renderRows();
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
  if (!overview) status('overviewStatus', 'Carregando workspaces…');
  try {
    const period = node<HTMLSelectElement>('overviewPeriod').value;
    const result: Overview = await (
      await request('/api/overview?period=' + encodeURIComponent(period), {
        signal: controller.signal,
      })
    ).json();
    if (controller.signal.aborted) return;
    if (
      JSON.stringify(overview) !== JSON.stringify(result) ||
      node('overviewStatus').dataset.error
    ) {
      overview = result;
      delete node('overviewStatus').dataset.error;
      renderOverview();
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      node('overviewStatus').dataset.error = 'true';
      status('overviewStatus', message(error));
    }
  } finally {
    if (overviewRequest === controller) overviewRequest = null;
  }
}

function editQuota(row: Workspace) {
  quotaWorkspace = row;
  const form = node<HTMLFormElement>('overviewQuotaForm');
  field(form, 'limit').value = row.quota.limit === null ? '' : String(row.quota.limit);
  status('overviewQuotaWorkspace', row.name);
  status('overviewQuotaStatus');
  node<HTMLDialogElement>('overviewQuotaDialog').showModal();
}

function setFormAction(id: string, action: (form: HTMLFormElement) => Promise<void>) {
  const form = node<HTMLFormElement>(id);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]') as unknown as HTMLButtonElement;
    button.disabled = true;
    try {
      await action(form);
    } finally {
      button.disabled = false;
    }
  });
}

if (node('viewOverview')) {
  window.loadOverviewView = loadOverviewView;
  setInterval(() => {
    if (!document.hidden && document.body.dataset.view === 'overview') void loadOverviewView(true);
  }, 10_000);
  const period = node<HTMLSelectElement>('overviewPeriod');
  period.value = '30d';
  period.addEventListener('change', () => {
    void loadOverviewView();
  });
  node('overviewSearch').addEventListener('input', renderRows);
  node('overviewFilter').addEventListener('change', renderRows);
  node('viewOverview').addEventListener('click', (event) => {
    const button = (event.target as Element).closest(
      'button[data-overview-quota]',
    ) as unknown as HTMLButtonElement | null;
    if (!button) return;
    const row = overview?.workspaces.find((item) => item.slug === button.dataset.overviewQuota);
    if (row?.owns) editQuota(row);
  });
  node('overviewQuotaCancel').onclick = () =>
    node<HTMLDialogElement>('overviewQuotaDialog').close();
  setFormAction('overviewQuotaForm', async (form) => {
    if (!quotaWorkspace) return;
    const value = field(form, 'limit').value;
    try {
      await request(
        '/api/overview/workspaces/' + encodeURIComponent(quotaWorkspace.slug) + '/quota',
        json('PATCH', { monthly_responses_limit: value === '' ? null : Number(value) }),
      );
      node<HTMLDialogElement>('overviewQuotaDialog').close();
      await loadOverviewView();
    } catch (error) {
      status('overviewQuotaStatus', message(error));
    }
  });
}
