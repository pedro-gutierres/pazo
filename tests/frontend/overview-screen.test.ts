import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  initialOverviewState,
  type OverviewActions,
  OverviewScreen,
  type Overview,
  type OverviewState,
} from '../../src/client/overview/overview-screen';
import { preactDom } from '../helpers/preact-dom';

const metrics = {
  leads: 4,
  paid: 2,
  organic: 1,
  appointments: 3,
  confirmed: 2,
  sales: 1,
  revenue_cents: 24000,
};
const overview = {
  totals: metrics,
  pool: { used: 9, limit: 10, allocated: 10, available: 1, reset_at: null },
  alerts: [{ slug: 'b', kind: 'warning' }],
  workspaces: [
    {
      slug: 'a',
      name: 'Estúdio A',
      owns: false,
      whatsapp: 'connected',
      instagram: 'error',
      ai_paused: true,
      metrics,
      quota: { used: 1, limit: null, state: 'ok' },
      setup: { settings: true, catalog: true, rule: true, channel: true, active: true },
    },
    {
      slug: 'b',
      name: 'Estúdio B',
      owns: true,
      whatsapp: 'unconfigured',
      metrics,
      quota: { used: 9, limit: 10, state: 'warning' },
      setup: { settings: true, catalog: true, rule: true, channel: true, active: true },
    },
  ],
} as unknown as Overview;

const noop: OverviewActions = {
  onPeriod: () => {},
  onSearch: () => {},
  onFilter: () => {},
  onQuota: () => {},
  onQuotaInput: () => {},
  onQuotaSave: () => {},
  onQuotaClose: () => {},
};
const screen = (state: Partial<OverviewState>, actions: Partial<OverviewActions> = {}) =>
  h(OverviewScreen, {
    state: { ...initialOverviewState, userSlug: 'u', ...state },
    actions: { ...noop, ...actions },
  });

test('Visão geral mostra métricas, cota, alertas e as ações de cada workspace', () => {
  const dom = preactDom();
  const quotas: string[] = [];
  try {
    render(screen({ overview }, { onQuota: (slug) => quotas.push(slug) }), dom.container);
    const doc = dom.container;
    assert.match(
      doc.querySelector('#overviewMetrics')!.textContent!,
      /Leads recebidos4.*Receita registradaR\$\s240,00/,
    );
    assert.equal(doc.querySelector<HTMLElement>('#overviewPoolPanel')!.hidden, false);
    assert.equal(
      doc.querySelector('#overviewPool [role="progressbar"]')!.getAttribute('aria-valuenow'),
      '9',
    );
    assert.match(
      doc.querySelector('#overviewAlerts')!.textContent!,
      /Estúdio BMais de 80% do limite usadoEditar limite/,
    );
    const rows = doc.querySelectorAll('#overviewRows tr');
    assert.match(rows[0].textContent!, /Estúdio AIA pausada.*Instagram · Falha na conexão/);
    assert.match(rows[0].textContent!, /Ver conexão WhatsApp.*Reconectar Instagram/);
    assert.equal(rows[0].querySelector('[data-overview-quota]'), null);
    assert.match(rows[1].textContent!, /Conectar WhatsApp.*Conectar Instagram/);
    assert.equal(rows[1].querySelector('th a')!.getAttribute('href'), '/u/b#atendimento');
    rows[1].querySelector<HTMLButtonElement>('[data-overview-quota]')!.click();
    assert.deepEqual(quotas, ['b']);
    assert.equal(doc.querySelector<HTMLElement>('#overviewStatus')!.hidden, true);
  } finally {
    dom.cleanup();
  }
});

test('Visão geral sem dados mostra o carregamento e esconde a cota e os alertas', () => {
  const dom = preactDom();
  try {
    render(screen({ overview: null, status: 'Carregando negócios…' }), dom.container);
    assert.equal(
      dom.container.querySelector('#overviewStatus')!.textContent,
      'Carregando negócios…',
    );
    assert.equal(dom.container.querySelector<HTMLElement>('#overviewPoolPanel')!.hidden, true);
    assert.equal(dom.container.querySelector<HTMLElement>('#overviewAlertPanel')!.hidden, true);
    assert.equal(dom.container.querySelector<HTMLSelectElement>('#overviewPeriod')!.value, '30d');
  } finally {
    dom.cleanup();
  }
});

test('Primeiros passos guia o negócio sem IA ligada e esconde os números zerados', () => {
  const dom = preactDom();
  const zero = Object.fromEntries(Object.keys(metrics).map((key) => [key, 0]));
  const starting = {
    totals: zero,
    pool: null,
    alerts: [],
    workspaces: [
      {
        slug: 'lumi',
        name: 'Studio Lumi',
        owns: true,
        whatsapp: 'unconfigured',
        metrics: zero,
        quota: { used: 0, limit: null, state: 'ok' },
        setup: { settings: true, catalog: false, rule: false, channel: false, active: false },
      },
    ],
  } as unknown as Overview;
  try {
    render(screen({ overview: starting }), dom.container);
    const guide = dom.container.querySelector('[data-first-steps="lumi"]')!;
    assert.match(guide.textContent!, /Primeiros passos · Studio Lumi2 de 6/);
    const steps = [...guide.querySelectorAll('[data-step]')];
    assert.deepEqual(
      steps.map((step) => step.getAttribute('data-done')),
      ['true', 'true', 'false', 'false', 'false', 'false'],
    );
    const next = guide.querySelector('[data-step="catalog"] a')!;
    assert.equal(next.textContent, 'Começar');
    assert.equal(next.getAttribute('href'), '/u/lumi#catalogo/servicos');
    assert.equal(guide.querySelector('[data-step="settings"] a'), null);
    assert.equal(dom.container.querySelector<HTMLElement>('#overviewResults')!.hidden, true);
    starting.workspaces[0].vertical = 'store';
    render(screen({ overview: starting }), dom.container);
    const storeGuide = dom.container.querySelector('[data-first-steps="lumi"]')!;
    assert.equal(
      storeGuide.querySelector('[data-step="catalog"] a')?.getAttribute('href'),
      '/u/lumi#catalogo/produtos',
    );
    assert.equal(
      storeGuide.querySelector('[data-step="rule"] a')?.getAttribute('href'),
      '/u/lumi#atendimento',
    );
    assert.match(
      storeGuide.querySelector('[data-step="rule"]')!.textContent!,
      /Escolher o que a IA oferece/,
    );
  } finally {
    dom.cleanup();
  }
});

test('Visão geral filtra os negócios pelo estado e avisa cada troca de filtro', () => {
  const dom = preactDom();
  const calls: string[] = [];
  const actions = {
    onSearch: (value: string) => calls.push('search:' + value),
    onFilter: (value: string) => calls.push('filter:' + value),
    onPeriod: (value: string) => calls.push('period:' + value),
  };
  const names = () =>
    [...dom.container.querySelectorAll('#overviewRows th a')].map((link) => link.textContent);
  try {
    render(screen({ overview, search: ' estúdio b ' }, actions), dom.container);
    assert.deepEqual(names(), ['Estúdio B']);
    render(screen({ overview, filter: 'paused' }, actions), dom.container);
    assert.deepEqual(names(), ['Estúdio A']);
    render(screen({ overview, filter: 'alerts', period: '7d' }, actions), dom.container);
    assert.deepEqual(names(), ['Estúdio B']);
    assert.equal(dom.container.querySelector<HTMLSelectElement>('#overviewPeriod')!.value, '7d');

    const search = dom.container.querySelector<HTMLInputElement>('#overviewSearch')!;
    search.value = 'A';
    search.dispatchEvent(new dom.window.Event('input') as unknown as Event);
    for (const [id, value] of [
      ['overviewFilter', 'connected'],
      ['overviewPeriod', 'today'],
    ]) {
      const select = dom.container.querySelector<HTMLSelectElement>('#' + id)!;
      select.value = value;
      select.dispatchEvent(new dom.window.Event('change') as unknown as Event);
    }
    assert.deepEqual(calls, ['search:A', 'filter:connected', 'period:today']);
  } finally {
    dom.cleanup();
  }
});

test('Janela de limite abre com o negócio, salva, mostra o erro e fecha pelo estado', () => {
  const dom = preactDom();
  const calls: string[] = [];
  const actions = {
    onQuotaInput: (value: string) => calls.push('input:' + value),
    onQuotaSave: () => calls.push('save'),
    onQuotaClose: () => calls.push('close'),
  };
  const quota = { slug: 'b', name: 'Estúdio B', limit: '10', saving: false, error: '' };
  const dialog = () => dom.container.querySelector<HTMLDialogElement>('#overviewQuotaDialog')!;
  try {
    render(screen({ overview }, actions), dom.container);
    assert.equal(dialog().open, false);

    render(screen({ overview, quota }, actions), dom.container);
    assert.equal(dialog().open, true);
    assert.equal(dialog().getAttribute('aria-labelledby'), 'overviewQuotaTitle');
    assert.equal(dom.container.querySelector('#overviewQuotaWorkspace')!.textContent, 'Estúdio B');
    const input = dom.container.querySelector<HTMLInputElement>(
      '#overviewQuotaForm [name="limit"]',
    )!;
    assert.equal(input.value, '10');
    input.value = '25';
    input.dispatchEvent(new dom.window.Event('input') as unknown as Event);
    dom.container
      .querySelector('#overviewQuotaForm')!
      .dispatchEvent(new dom.window.Event('submit', { cancelable: true }) as unknown as Event);
    dom.container.querySelector<HTMLButtonElement>('#overviewQuotaCancel')!.click();
    assert.deepEqual(calls, ['input:25', 'save', 'close']);

    render(
      screen({ overview, quota: { ...quota, saving: true, error: 'Limite inválido.' } }, actions),
      dom.container,
    );
    const submit = dom.container.querySelector<HTMLButtonElement>(
      '#overviewQuotaForm [type="submit"]',
    )!;
    assert.equal(submit.disabled, true);
    assert.equal(
      dom.container.querySelector('#overviewQuotaStatus')!.textContent,
      'Limite inválido.',
    );
    dom.container
      .querySelector('#overviewQuotaForm')!
      .dispatchEvent(new dom.window.Event('submit', { cancelable: true }) as unknown as Event);
    assert.deepEqual(calls, ['input:25', 'save', 'close']);

    render(screen({ overview, quota: null }, actions), dom.container);
    assert.equal(dialog().open, false);
    assert.deepEqual(calls, ['input:25', 'save', 'close']);
  } finally {
    dom.cleanup();
  }
});

test('Visão geral oculta sugestão de Follow-up quando a ferramenta já está ligada', () => {
  const dom = preactDom();
  try {
    const withFollowup: Overview = {
      ...overview,
      workspaces: overview.workspaces.map((ws) => ({
        ...ws,
        addons: ['followup'],
      })),
    };
    render(screen({ overview: withFollowup }), dom.container);
    assert.equal(dom.container.querySelector('#overviewSuggestions'), null);

    const withoutFollowup: Overview = {
      ...overview,
      workspaces: overview.workspaces.map((ws) => ({
        ...ws,
        addons: [],
      })),
    };
    render(screen({ overview: withoutFollowup }), dom.container);
    assert.ok(dom.container.querySelector('#overviewSuggestions'));
  } finally {
    dom.cleanup();
  }
});
