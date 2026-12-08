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

const metrics = { leads: 4, appointments: 3, orders: 1, sales: 1 };
const ready = { settings: true, catalog: true, rule: true, channel: true, active: true };
const overview = {
  pool: { used: 9, limit: 10, allocated: 10, available: 1, reset_at: null },
  workspaces: [
    {
      slug: 'a',
      name: 'Barbearia Navalha',
      preset_id: 'agenda_services',
      owns: false,
      whatsapp: 'connected',
      instagram: 'error',
      ai_paused: false,
      can_rebuild: false,
      metrics,
      quota: { used: 1, limit: null, state: 'ok' },
      setup: ready,
    },
    {
      slug: 'b',
      name: 'Pizzaria Bella',
      preset_id: 'orders_menu',
      owns: true,
      whatsapp: 'unconfigured',
      instagram: 'unconfigured',
      ai_paused: true,
      can_rebuild: false,
      metrics: { ...metrics, orders: 1 },
      quota: { used: 9, limit: 10, state: 'warning' },
      setup: ready,
    },
    {
      slug: 'c',
      name: 'Doces da Ana',
      preset_id: 'orders_menu',
      owns: true,
      whatsapp: 'unconfigured',
      instagram: 'unconfigured',
      ai_paused: true,
      can_rebuild: true,
      metrics,
      quota: { used: 0, limit: null, state: 'ok' },
      setup: { settings: true, catalog: false, rule: false, channel: false, active: false },
    },
  ],
} as unknown as Overview;

const noop: OverviewActions = {
  onCreate: () => {},
  onQuota: () => {},
  onQuotaInput: () => {},
  onQuotaSave: () => {},
  onQuotaClose: () => {},
  onRebuild: () => {},
};
const screen = (state: Partial<OverviewState>, actions: Partial<OverviewActions> = {}) =>
  h(OverviewScreen, {
    state: { ...initialOverviewState, userSlug: 'u', canCreate: true, ...state },
    actions: { ...noop, ...actions },
  });

const card = (root: Element, slug: string) =>
  root.querySelector<HTMLElement>(`[data-business-card="${slug}"]`)!;

test('Meus negócios mostra cada negócio em cartão: IA, canais, número do dia e cota', () => {
  const dom = preactDom();
  const events: string[][] = [];
  try {
    render(
      screen(
        { overview },
        {
          onCreate: () => events.push(['create']),
          onQuota: (slug) => events.push(['quota', slug]),
          onRebuild: (slug) => events.push(['rebuild', slug]),
        },
      ),
      dom.container,
    );
    const root = dom.container;
    assert.equal(root.querySelector('#businessesHeading')!.textContent, 'Meus negócios');

    const barber = card(root, 'a');
    assert.equal(barber.querySelector('a')!.getAttribute('href'), '/u/a');
    assert.equal(
      barber.querySelector('[data-business-status]')!.getAttribute('data-business-status'),
      'live',
    );
    assert.match(
      barber.querySelector('[data-business-day]')!.textContent!,
      /3\s*horários marcados hoje/,
    );
    // Canal com falha pede reconexão; canal nunca conectado não aparece.
    const instagram = barber.querySelector('[data-business-channel="instagram"]')!;
    assert.equal(instagram.querySelector('a')!.getAttribute('href'), '/u/a#conexoes/instagram');
    assert.equal(barber.querySelector('[data-overview-quota]'), null, 'sem cota para convidado');

    const pizza = card(root, 'b');
    assert.match(pizza.textContent!, /IA pausada/);
    assert.match(pizza.querySelector('[data-business-day]')!.textContent!, /1\s*pedido hoje/);
    assert.equal(pizza.querySelector('[data-business-channel]'), null);
    assert.match(pizza.textContent!, /Mais de 80% do limite usado/);
    pizza.querySelector<HTMLButtonElement>('[data-overview-quota]')!.click();

    // Negócio ainda montando: leva ao próximo passo e pode ser contado de novo.
    const sweets = card(root, 'c');
    assert.match(sweets.textContent!, /Falta pouco para a IA atender/);
    assert.equal(sweets.querySelector('[data-business-day]'), null);
    assert.equal(
      sweets.querySelector('[data-business-next]')!.getAttribute('href'),
      '/u/c#catalogo/produtos',
    );
    sweets.querySelector<HTMLButtonElement>('[data-rebuild-business]')!.click();

    assert.equal(
      root.querySelector('#overviewPool [role="progressbar"]')!.getAttribute('aria-valuenow'),
      '9',
    );
    root.querySelector<HTMLButtonElement>('#btnNewBusiness')!.click();
    assert.deepEqual(events, [['quota', 'b'], ['rebuild', 'c'], ['create']]);
    assert.doesNotMatch(root.textContent!, /Visão geral|workspace|vertical|módulo/i);
  } finally {
    dom.cleanup();
  }
});

test('Sem negócios, um cartão só pergunta com o que o dono trabalha', () => {
  const dom = preactDom();
  const events: string[] = [];
  try {
    render(
      screen(
        { overview: { pool: null, workspaces: [] } },
        { onCreate: () => events.push('create') },
      ),
      dom.container,
    );
    const root = dom.container;
    assert.equal(
      root.querySelector('#overviewEmptyTitle')!.textContent,
      'Com o que você trabalha?',
    );
    assert.equal(root.querySelector('#btnNewBusiness'), null);
    assert.equal(root.querySelector('#overviewPoolPanel'), null);
    root.querySelector<HTMLButtonElement>('#btnCreateFirstWorkspace')!.click();
    assert.deepEqual(events, ['create']);

    // No portal de uma equipe, quem gerencia não cria negócios.
    render(screen({ overview: { pool: null, workspaces: [] }, canCreate: false }), dom.container);
    assert.equal(root.querySelector('#btnCreateFirstWorkspace'), null);
    assert.match(root.querySelector('#overviewEmptyState')!.textContent!, /liberar um negócio/);
  } finally {
    dom.cleanup();
  }
});

test('Meus negócios mostra o carregamento antes dos dados e o erro sem os cartões', () => {
  const dom = preactDom();
  try {
    render(screen({ status: 'Carregando negócios…' }), dom.container);
    const status = dom.container.querySelector<HTMLElement>('#overviewStatus')!;
    assert.equal(status.textContent, 'Carregando negócios…');
    assert.equal(dom.container.querySelector('#overviewEmptyState'), null);
    assert.equal(dom.container.querySelector('#businessCards'), null);

    render(screen({ status: 'Falha na solicitação.', error: true }), dom.container);
    assert.match(status.className, /text-pz-danger/);
  } finally {
    dom.cleanup();
  }
});
