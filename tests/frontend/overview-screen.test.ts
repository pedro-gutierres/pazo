import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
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

test('A linha do negócio mostra só nome e estado, e o menu é de quem é dono', () => {
  const dom = preactDom();
  const events: string[][] = [];
  try {
    render(
      screen(
        { overview },
        {
          onCreate: () => events.push(['create']),
          onQuota: (slug) => events.push(['quota', slug]),
          onArchive: (slug) => events.push(['archive', slug]),
        },
      ),
      dom.container,
    );
    const root = dom.container;
    assert.equal(root.querySelector('#overviewSearch'), null, 'poucos negócios dispensam busca');
    assert.equal(
      root.querySelector('#businessCards')!.lastElementChild!.textContent,
      'Novo negócio',
    );

    // Canal com falha: o cartão leva direto para reconectar.
    const salon = card(root, 'a');
    assert.equal(
      salon.querySelector('h2 a')!.getAttribute('href'),
      '/u/a/conexoes?canal=instagram',
    );
    assert.match(salon.textContent!, /Precisa de atenção/);
    assert.equal(salon.querySelector('[data-business-menu-trigger]'), null, 'convidado sem menu');

    const pizza = card(root, 'b');
    assert.equal(pizza.querySelector('h2 a')!.getAttribute('href'), '/u/b');
    assert.equal(pizza.querySelector('h2')!.textContent, 'Pizzaria Bella');
    assert.match(pizza.textContent!, /Atendendo/);
    assert.doesNotMatch(pizza.textContent!, /pedido hoje|WhatsApp|Instagram|80%/);
    const press = (selector: string) =>
      act(() => pizza.querySelector<HTMLButtonElement>(selector)!.click());
    press('[data-business-menu-trigger]');
    press('[data-overview-quota]');
    const menu = () => pizza.querySelector('[data-business-menu-trigger]')!.nextElementSibling!;
    assert.equal(menu().getAttribute('data-open'), 'false', 'o menu fecha');
    assert.equal(menu().hasAttribute('inert'), true);
    press('[data-business-menu-trigger]');
    press('[data-archive-business]');

    // Negócio ainda montando: leva ao Início dele, que mostra o caminho.
    const sweets = card(root, 'c');
    assert.match(sweets.textContent!, /Em preparação/);
    assert.equal(sweets.querySelector('h2 a')!.getAttribute('href'), '/u/c/inicio');

    assert.equal(root.querySelector('#overviewPoolPanel'), null, 'sem faixa de respostas');
    root.querySelector<HTMLButtonElement>('#btnNewBusiness')!.click();
    assert.deepEqual(events, [['quota', 'b'], ['archive', 'b'], ['create']]);
    assert.doesNotMatch(root.textContent!, /Visão geral|workspace|vertical|módulo/i);
  } finally {
    dom.cleanup();
  }
});

test('A linha leva para onde o negócio precisa: preparar, ligar a IA, reconectar ou abrir', () => {
  const dom = preactDom();
  const base = overview.workspaces[2]!;
  const target = (changes: object) => {
    render(
      screen({
        overview: { pool: null, workspaces: [{ ...base, ...changes }] } as unknown as Overview,
      }),
      dom.container,
    );
    const item = card(dom.container, 'c');
    return `${item.querySelector('[data-business-status]')!.textContent} ${item
      .querySelector('h2 a')!
      .getAttribute('href')}`;
  };
  try {
    assert.equal(target({}), 'Em preparação /u/c/inicio');
    assert.equal(target({ whatsapp: 'connected' }), 'Pausado /u/c/atendimento');
    assert.equal(target({ whatsapp: 'error' }), 'Precisa de atenção /u/c/conexoes?canal=whatsapp');
    assert.equal(target({ whatsapp: 'connected', ai_active: true }), 'Atendendo /u/c');
    assert.equal(
      target({ whatsapp: 'connected', ai_active: true, urgent_count: 1 }),
      'Precisa de atenção /u/c/conversas',
    );
    assert.equal(
      target({ ai_active: true, quota: { used: 10, limit: 10, state: 'exhausted' } }),
      'Precisa de atenção /u/c',
    );
  } finally {
    dom.cleanup();
  }
});

test('Limite de respostas só aparece no menu com mais de um negócio ou quando já foi definido', () => {
  const dom = preactDom();
  const only = overview.workspaces[2]!;
  const option = (changes: object) => {
    render(null, dom.container);
    render(
      screen({
        overview: { pool: null, workspaces: [{ ...only, ...changes }] } as unknown as Overview,
      }),
      dom.container,
    );
    act(() =>
      dom.container.querySelector<HTMLButtonElement>('[data-business-menu-trigger]')!.click(),
    );
    return dom.container.querySelector('[data-overview-quota]');
  };
  try {
    assert.equal(option({}), null);
    assert.ok(option({ quota: { used: 0, limit: 50, state: 'ok' } }));
  } finally {
    dom.cleanup();
  }
});

test('No limite do plano, o botão de criar continua na tela, sem aviso fixo', () => {
  const dom = preactDom();
  const events: string[] = [];
  try {
    render(
      screen(
        {
          overview: {
            ...overview,
            workspace_limit: 1,
            can_create_workspace: false,
            can_manage_billing: true,
          } as Overview,
        },
        { onCreate: () => events.push('create') },
      ),
      dom.container,
    );
    assert.doesNotMatch(dom.container.textContent!, /Seu plano/);
    dom.container.querySelector<HTMLButtonElement>('#btnNewBusiness')!.click();
    assert.deepEqual(events, ['create']);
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

test('Carteira com 10 negócios ganha busca, sobe Novo negócio e diferencia homônimos', () => {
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
    assert.equal(list.firstElementChild!.textContent, 'Novo negócio');
    assert.equal(list.children.length, 11);
    assert.ok(dom.container.querySelector('#overviewSearch'));
    // Homônimos exibem um identificador curto estável sem depender de hover
    assert.match(card(dom.container, 'ws_cli_01').textContent!, /#cli01/);
    assert.match(card(dom.container, 'ws_cli_02').textContent!, /#cli02/);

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
    const shelf = dom.document.getElementById(
      'archivedBusinesses',
    ) as unknown as HTMLDetailsElement;
    assert.equal(shelf.open, true, 'sem negócio ativo, já aparece aberta');
    assert.match(shelf.textContent!, /Arquivados \(1\)/);
    const others = dom.document.getElementById('otherAccounts')!;
    assert.match(others.textContent!, /Salão, Spa/);
    assert.equal(others.querySelector('a')!.getAttribute('href'), 'https://studio-bela.pazo.dev');

    render(screen({ overview: shelves, restoring: 'old' }, actions), dom.container);
    assert.equal(button.disabled, true);
  } finally {
    dom.cleanup();
  }
});

test('Excluir um arquivado pede o nome digitado e avisa que tudo será apagado', () => {
  const dom = preactDom();
  const events: string[][] = [];
  try {
    const shelves = {
      ...overview,
      archived: [{ slug: 'old', name: 'Loja Antiga' }],
    } as unknown as Overview;
    const actions = {
      onDelete: (slug: string) => void events.push(['delete', slug]),
      onDeleteConfirm: () => void events.push(['confirm']),
    };
    const deleting = (typed: string) => ({
      slug: 'old',
      name: 'Loja Antiga',
      typed,
      saving: false,
      error: '',
    });
    render(screen({ overview: shelves }, actions), dom.container);
    assert.equal(
      dom.container.querySelector<HTMLDetailsElement>('#archivedBusinesses')!.open,
      false,
      'com negócio ativo, fica recolhida',
    );
    dom.container.querySelector<HTMLButtonElement>('[data-delete-business="old"]')!.click();
    assert.deepEqual(events, [['delete', 'old']]);

    render(screen({ overview: shelves, deleting: deleting('Loja') }, actions), dom.container);
    const dialog = dom.container.querySelector('#overviewDeleteDialog')!;
    assert.match(dialog.textContent!, /Excluir Loja Antiga de vez\?/);
    assert.match(
      dialog.querySelector('#overviewDeleteWarning')!.textContent!,
      /não tem volta.*apagados para sempre: conversas, contatos, agenda/s,
    );
    const confirm = dialog.querySelector<HTMLButtonElement>('[data-confirm-delete]')!;
    assert.equal(confirm.disabled, true);

    render(
      screen({ overview: shelves, deleting: deleting(' loja antiga ') }, actions),
      dom.container,
    );
    assert.equal(confirm.disabled, false);
    confirm.click();
    assert.deepEqual(events.at(-1), ['confirm']);
  } finally {
    dom.cleanup();
  }
});
