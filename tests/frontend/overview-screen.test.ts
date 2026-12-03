import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { OverviewScreen, type Overview } from '../../src/client/overview/overview-screen';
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
    },
    {
      slug: 'b',
      name: 'Estúdio B',
      owns: true,
      whatsapp: 'unconfigured',
      metrics,
      quota: { used: 9, limit: 10, state: 'warning' },
    },
  ],
} as unknown as Overview;

test('Visão geral mostra métricas, cota, alertas e as ações de cada workspace', () => {
  const dom = preactDom();
  const quotas: string[] = [];
  (globalThis as any).window.__PAZO_CONTEXT__ = { userSlug: 'u' };
  try {
    render(
      h(OverviewScreen, {
        state: { overview, status: '', error: false },
        actions: { onPeriod: () => {}, onFilter: () => {}, onQuota: (slug) => quotas.push(slug) },
      }),
      dom.container,
    );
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
    assert.equal(rows[1].querySelector('th a')!.getAttribute('href'), '/u/b#regras');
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
    render(
      h(OverviewScreen, {
        state: { overview: null, status: 'Carregando negócios…', error: false },
        actions: { onPeriod: () => {}, onFilter: () => {}, onQuota: () => {} },
      }),
      dom.container,
    );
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
