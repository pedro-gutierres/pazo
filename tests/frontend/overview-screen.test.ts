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
      ai_active: true,
      metrics,
      quota: { used: 1, limit: null, state: 'ok' },
    },
    {
      slug: 'b',
      name: 'Pizzaria Bella',
      preset_id: 'orders_menu',
      owns: true,
      whatsapp: 'unconfigured',
      instagram: 'unconfigured',
      ai_active: true,
      metrics: { ...metrics, orders: 1 },
      quota: { used: 9, limit: 10, state: 'warning' },
    },
    {
      slug: 'c',
      name: 'Doces da Ana',
      preset_id: 'orders_menu',
      owns: true,
      whatsapp: 'unconfigured',
      instagram: 'unconfigured',
      ai_active: false,
      metrics,
      quota: { used: 0, limit: null, state: 'ok' },
    },
  ],
} as unknown as Overview;

const noop: OverviewActions = {
  onCreate: () => {},
  onQuota: () => {},
  onQuotaInput: () => {},
  onQuotaSave: () => {},
  onQuotaClose: () => {},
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
    assert.equal(
      instagram.querySelector('a')!.getAttribute('href'),
      '/u/a/conexoes?canal=instagram',
    );
    assert.equal(barber.querySelector('[data-overview-quota]'), null, 'sem cota para convidado');

    const pizza = card(root, 'b');
    assert.match(pizza.textContent!, /IA atendendo/);
    assert.match(pizza.querySelector('[data-business-day]')!.textContent!, /1\s*pedido hoje/);
    assert.equal(pizza.querySelector('[data-business-channel]'), null);
    assert.match(pizza.textContent!, /Mais de 80% do limite usado/);
    pizza.querySelector<HTMLButtonElement>('[data-overview-quota]')!.click();

    // Negócio ainda montando: leva ao Início dele, que mostra o caminho (e o "Conte de novo").
    const sweets = card(root, 'c');
    assert.match(sweets.textContent!, /Em preparação/);
    assert.equal(sweets.querySelector('[data-business-day]'), null);
    assert.equal(sweets.querySelector('[data-business-next]')!.getAttribute('href'), '/u/c/inicio');
    assert.equal(sweets.querySelector('[data-rebuild-business]'), null);

    assert.equal(
      root.querySelector('#overviewPool [role="progressbar"]')!.getAttribute('aria-valuenow'),
      '9',
    );
    root.querySelector<HTMLButtonElement>('#btnNewBusiness')!.click();
    assert.deepEqual(events, [['quota', 'b'], ['create']]);
    assert.doesNotMatch(root.textContent!, /Visão geral|workspace|vertical|módulo/i);
  } finally {
    dom.cleanup();
  }
});

test('A ação do cartão combina com o estado: preparar, ligar a IA, reconectar ou nada', () => {
  const dom = preactDom();
  const base = overview.workspaces[2]!;
  const action = (changes: object) => {
    render(
      screen({
        overview: { pool: null, workspaces: [{ ...base, ...changes }] } as unknown as Overview,
      }),
      dom.container,
    );
    const link = card(dom.container, 'c').querySelector('[data-business-next]');
    return link ? `${link.textContent} ${link.getAttribute('href')}` : null;
  };
  try {
    assert.equal(action({}), 'Continuar de onde parei /u/c/inicio');
    assert.equal(action({ whatsapp: 'connected' }), 'Ligar a IA /u/c/atendimento');
    assert.match(dom.container.textContent!, /IA pausada/);
    assert.equal(action({ whatsapp: 'error' }), null, 'o canal já traz o Reconectar');
    assert.ok(card(dom.container, 'c').querySelector('[data-business-channel] a'));
    assert.equal(action({ whatsapp: 'connected', ai_active: true }), null);
    assert.equal(
      action({ whatsapp: 'connected', ai_active: true, urgent_count: 1 }),
      'Ver caso urgente /u/c/conversas',
    );
  } finally {
    dom.cleanup();
  }
});

test('Limite por mês só aparece com mais de um negócio ou quando já foi definido', () => {
  const dom = preactDom();
  const only = overview.workspaces[2]!;
  const button = (changes: object) => {
    render(
      screen({
        overview: { pool: null, workspaces: [{ ...only, ...changes }] } as unknown as Overview,
      }),
      dom.container,
    );
    return dom.container.querySelector('[data-overview-quota]');
  };
  try {
    assert.equal(button({}), null);
    assert.ok(button({ quota: { used: 0, limit: 50, state: 'ok' } }));
  } finally {
    dom.cleanup();
  }
});

test('No limite do plano, a tela diz quantos negócios ele inclui', () => {
  const dom = preactDom();
  try {
    render(
      screen({
        overview: {
          ...overview,
          workspace_limit: 1,
          can_create_workspace: false,
          can_manage_billing: true,
        } as Overview,
      }),
      dom.container,
    );
    assert.match(
      dom.container.querySelector('#overviewLimitNotice')!.textContent!,
      /Seu plano inclui 1 negócio\. Para criar outro, mude de plano\./,
    );
  } finally {
    dom.cleanup();
  }
});

test('Sem negócios, um cartão convida a criar o primeiro', () => {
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
      'Crie seu primeiro negócio',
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
    assert.equal(status.textContent, 'Falha na solicitação.');
  } finally {
    dom.cleanup();
  }
});

test('Carteira com 10 negócios usa lista compacta, busca sem acento, filtra estado e diferencia homônimos', () => {
  const dom = preactDom();
  try {
    const ten = Array.from({ length: 10 }, (_, idx) => ({
      slug: `ws_cli_${String(idx + 1).padStart(2, '0')}`,
      name:
        idx < 2
          ? 'Studio Beleza Premium Unidade'
          : idx === 2
            ? 'Açaí do Bairro'
            : `Negócio ${idx + 1}`,
      public_name: idx === 0 ? 'Unidade Centro' : idx === 1 ? 'Unidade Sul' : null,
      preset_id: 'agenda_services',
      owns: true,
      whatsapp: idx === 3 ? 'error' : idx < 6 ? 'connected' : 'unconfigured',
      instagram: 'unconfigured',
      ai_active: idx === 0 || idx === 4,
      metrics,
      quota: { used: 1, limit: 100, state: 'ok' },
    }));
    const largeOverview = {
      pool: { used: 10, limit: 1000, allocated: 1000, available: 990, reset_at: null },
      workspaces: ten,
      total: 10,
      filtered_total: 10,
      page: 1,
      page_size: 20,
    } as unknown as Overview;

    render(screen({ overview: largeOverview }), dom.container);
    const list = dom.container.querySelector('#businessCards')!;
    assert.equal(list.getAttribute('data-overview-layout'), 'compact');
    assert.ok(dom.container.querySelector('#overviewSearch'));
    // Homônimos exibem nome público e identificador curto estável sem depender de hover
    const first = card(dom.container, 'ws_cli_01');
    const second = card(dom.container, 'ws_cli_02');
    assert.match(first.textContent!, /Unidade Centro/);
    assert.match(first.textContent!, /#cli01/);
    assert.match(second.textContent!, /Unidade Sul/);
    assert.match(second.textContent!, /#cli02/);

    // Sem resultado exibe ação Limpar busca
    let cleared = false;
    render(
      screen(
        {
          overview: { ...largeOverview, workspaces: [], filtered_total: 0 },
          query: 'inexistente',
        },
        { onClearSearch: () => (cleared = true) },
      ),
      dom.container,
    );
    dom.container.querySelector<HTMLButtonElement>('#btnClearOverviewSearch')!.click();
    assert.equal(cleared, true);
  } finally {
    dom.cleanup();
  }
});

test('Arquivados voltam por um botão, e outras contas abrem no endereço delas', () => {
  const dom = preactDom();
  const restored: string[] = [];
  try {
    const shelves = {
      ...overview,
      workspaces: [],
      archived: [{ slug: 'old', name: 'Loja antiga' }],
      other_accounts: [
        { name: 'Studio Bela', url: 'https://studio-bela.pazo.dev', workspaces: ['Salão', 'Spa'] },
      ],
    } as unknown as Overview;
    const actions = { onRestore: (slug: string) => void restored.push(slug) };
    render(screen({ overview: shelves }, actions), dom.container);
    assert.equal(
      dom.document.getElementById('overviewEmptyTitle')!.textContent,
      'Nenhum negócio ativo agora',
    );
    const button = dom.document.querySelector<HTMLButtonElement>('[data-restore-business="old"]')!;
    button.click();
    assert.deepEqual(restored, ['old']);
    const others = dom.document.getElementById('otherAccounts')!;
    assert.match(others.textContent!, /Salão, Spa/);
    assert.equal(others.querySelector('a')!.getAttribute('href'), 'https://studio-bela.pazo.dev');

    render(screen({ overview: shelves, restoring: 'old' }, actions), dom.container);
    assert.equal(button.disabled, true);
  } finally {
    dom.cleanup();
  }
});
