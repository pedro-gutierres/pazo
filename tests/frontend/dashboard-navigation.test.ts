import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, workspaceAccess } from '../helpers/panel-dom';
import { assetPath } from '../../src/views/assets';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { loadScripts, panelModule } from '../helpers/panel-scripts';
import { fakeSystemAppearance } from '../helpers/system-appearance';
import { isVisible } from '../helpers/visibility';

test('Client sidebar separates operation and account controls without an administrative entry', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), ['inbox/core', 'inbox/support']);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = workspaceAccess({ vertical: 'agenda' });
    assert.equal(window.document.getElementById('superAdminNavBtn'), null);
    assert.equal(window.document.querySelector('.pz-topbar'), null);
    const footer = window.document.querySelector('.pz-sidebar-footer')!;
    assert.deepEqual(
      [...footer.querySelectorAll('button')].map((button) => button.id),
      ['sidebarCollapseTrigger'],
    );
    const support = window.document.getElementById('supportOpenButton')!;
    assert.equal(support.textContent.trim(), '');
    assert.equal(support.getAttribute('aria-label'), 'Abrir suporte');
    assert.ok(support.querySelector('.pz-support-mark[aria-hidden="true"]'));
    assert.equal(support.closest('#verticalMenuContainer'), null);
    assert.equal(window.document.querySelector('[data-nav-tab="support"], #viewSupport'), null);
    const header = window.document.querySelector('.pz-dashboard-page-header')!;
    for (const id of ['accountMenuTrigger', 'headerAccountName'])
      assert.ok(header.querySelector('#' + id), id);
    const sidebar = window.document.getElementById('verticalMenuContainer')!;
    assert.equal(sidebar.querySelector('.pz-nav-submenu'), null);
    assert.ok(sidebar.querySelector('#verticalMenuDropdown [data-nav-tab="conexoes"]'));
    assert.equal(sidebar.querySelector('[data-nav-tab="whatsapp-conexao"]'), null);
    assert.equal(sidebar.querySelector('[data-nav-tab="instagram-conexao"]'), null);
    const toggle = footer.querySelector('button')!;
    panelModule(window, 'core/navigation').toggleSidebarCollapse();
    sidebar
      .querySelector('[data-nav-tab="conversas"]')!
      .dispatchEvent(
        new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
      );
    assert.ok(sidebar.classList.contains('pz-sidebar-peek'));
    toggle.firstElementChild!.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.ok(!sidebar.classList.contains('pz-sidebar-peek'));
    assert.ok(window.document.body.classList.contains('pz-sidebar-collapsed'));
    panelModule(window, 'core/navigation').toggleSidebarCollapse();
    assert.ok(!window.document.body.classList.contains('pz-sidebar-collapsed'));
    assert.ok(sidebar.querySelectorAll('#verticalMenuDropdown [data-nav-tab]').length <= 8);
  } finally {
    await window.happyDOM.close();
  }
});

test('Seletor de negócios fecha quando o mouse sai do painel dinâmico', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'ws_a'), ['public/js/inbox/core.js']);
  try {
    panelModule(window, 'core/workspaces').availableWorkspaces.value = [
      { id: 'a', slug: 'ws_a', name: 'Barbearia' },
      { id: 'b', slug: 'ws_b', name: 'Pizzaria' },
    ];
    const doc = window.document;
    const sidebar = doc.getElementById('verticalMenuContainer')!;
    const selector = doc.getElementById('sidebarWorkspaceBtn')!;
    const dropdown = doc.getElementById('sidebarWorkspaceDropdown')!;
    const collapse = doc.getElementById('sidebarCollapseTrigger')!;
    const enter = (target: HTMLElement) =>
      target.dispatchEvent(
        new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
      );
    const leave = (pointerType: string) =>
      sidebar.dispatchEvent(new window.PointerEvent('pointerleave', { pointerType }));
    const assertOpen = (open: boolean) => {
      assert.equal(isVisible(dropdown), open);
      assert.equal(selector.getAttribute('aria-expanded'), String(open));
      assert.equal(
        doc.getElementById('sidebarWsChevron')!.style.transform,
        open ? 'rotate(180deg)' : 'rotate(0deg)',
      );
    };

    selector.click();
    leave('mouse');
    assertOpen(true);

    collapse.click();
    enter(selector);
    selector.click();
    assertOpen(true);
    leave('touch');
    assertOpen(true);
    leave('mouse');
    assertOpen(false);
    assert.ok(!sidebar.classList.contains('pz-sidebar-peek'));

    enter(selector);
    assertOpen(false);
    selector.click();
    assertOpen(true);
    enter(collapse);
    assertOpen(false);
    assert.ok(!sidebar.classList.contains('pz-sidebar-peek'));

    await window.happyDOM.setViewport({ width: 390, height: 760 });
    selector.click();
    leave('mouse');
    assertOpen(true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Modo do painel lateral é restaurado ao trocar de negócio e voltar ao anterior', async () => {
  const sidebarModeStorageKey = 'pazo_sidebar_mode';
  const modeButton = (window: Window) => window.document.getElementById('sidebarCollapseTrigger')!;
  const overview = await dom(inboxHtml(undefined, 'u_test', 'barbearia'), [
    'public/js/inbox/core.js',
  ]);
  try {
    assert.equal(modeButton(overview).getAttribute('aria-expanded'), 'true');
    modeButton(overview).click();
    const savedMode = overview.localStorage.getItem(sidebarModeStorageKey);
    assert.equal(savedMode, 'dynamic');

    const html = inboxHtml(undefined, 'u_test', 'loja');
    assert.ok(html.includes(assetPath('js/inbox/dashboard.js')));
    const workspace = await dom(html, []);
    try {
      workspace.localStorage.setItem(sidebarModeStorageKey, savedMode);
      loadScripts(workspace, ['inbox/boot-body']);
      assert.ok(workspace.document.body.classList.contains('pz-sidebar-collapsed'));
      loadScripts(workspace, ['inbox/core']);
      assert.equal(modeButton(workspace).getAttribute('aria-expanded'), 'false');
      assert.equal(modeButton(workspace).getAttribute('aria-label'), 'Expandir menu');

      modeButton(workspace).click();
      const fixedMode = workspace.localStorage.getItem(sidebarModeStorageKey);
      assert.equal(fixedMode, 'fixed');
      overview.localStorage.setItem(sidebarModeStorageKey, fixedMode);
      const restored = Object.assign(new overview.Event('pageshow'), { persisted: true });
      overview.dispatchEvent(restored);
      assert.ok(!overview.document.body.classList.contains('pz-sidebar-collapsed'));
      assert.equal(modeButton(overview).getAttribute('aria-expanded'), 'true');
      assert.equal(modeButton(overview).getAttribute('aria-label'), 'Recolher menu');
    } finally {
      await workspace.happyDOM.close();
    }
  } finally {
    await overview.happyDOM.close();
  }
});

test('Menu lateral segue as 4 zonas a partir do modelo do negócio até o botão de recolher', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), ['inbox/core']);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      ...workspaceAccess({
        vertical: 'agenda',
        niche_template: 'salon',
        team_structure: 'team',
        addons: ['crm', 'followup'],
        modules: { agenda: true, crm: true, followup: true, tracking: false },
      }),
    };
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    const sidebar = window.document.getElementById('verticalMenuContainer')!;
    const entries = [
      ...sidebar.querySelectorAll(
        '.pz-brand, .pz-nav-divider, .pz-nav-group-divider, #sidebarWorkspaceBtn, [data-nav-channel], #sidebarCollapseTrigger, [data-nav-tab]:not(.pz-nav-subitem)',
      ),
    ];
    assert.deepEqual(
      entries.map(
        (item) =>
          item.getAttribute('data-nav-tab') ||
          item.getAttribute('data-nav-channel') ||
          (item.matches('hr') ? 'separator' : item.getAttribute('role')) ||
          item.id ||
          item.className,
      ),
      [
        'pz-brand',
        'sidebarWorkspaceBtn',
        'inicio',
        'conversas',
        'agenda',
        'separator',
        'servicos',
        'pessoas',
        'atendimento',
        'separator',
        'crm',
        'followup',
        'separator',
        'conexoes',
        'workspace-settings',
        'sidebarCollapseTrigger',
      ],
    );
    assert.equal(entries[0].getAttribute('href'), '/u_test/negocios');
    // Mesmo com um negócio só, o nome dele abre a volta a Meus negócios.
    assert.equal(entries[1].tagName, 'BUTTON');
    const all = window.document.getElementById('sidebarAllBusinesses')!;
    assert.equal(all.getAttribute('href'), '/u_test/negocios');
    assert.equal(all.textContent, 'Ver todos os negócios');
    assert.ok(sidebar.querySelector('[data-nav-tab="atendimento"] svg[data-icon="power"]'));
    assert.ok(sidebar.querySelector('[data-nav-tab="conexoes"] svg[data-icon="link"]'));
    const settings = sidebar.querySelector('[data-nav-tab="workspace-settings"]')!;
    const menuItems = [...window.document.querySelectorAll('#verticalMenuDropdown [data-nav-tab]')];
    assert.equal(menuItems[menuItems.length - 1], settings);
    assert.ok(
      sidebar.querySelectorAll(
        ':is([data-nav-zone="operation"],[data-nav-zone="business"]) [data-nav-tab]',
      ).length <= 8,
    );
    assert.equal(settings.textContent, 'Configurações');
    assert.ok(settings.querySelector('svg[data-icon="settings"]'));
  } finally {
    await window.happyDOM.close();
  }
});

test('A Conta não tem menu lateral: o botão Conta leva às telas dela', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    const doc = window.document;
    const requests: string[] = [];
    assert.equal(doc.getElementById('verticalMenuContainer'), null);
    assert.ok(doc.body.classList.contains('pz-account-level'));
    assert.equal(doc.getElementById('viewWorkspaceRequired'), null);
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.fetch = (async (url: string) => {
      requests.push(url);
      if (url === '/api/auth/me') {
        return window.Response.json({
          user: { slug: 'u_test', tenantId: 'outro-negocio' },
          access: null,
        });
      }
      if (url === '/api/time') return window.Response.json({});
      // Meus negócios é baixada ao abrir a aba e busca os próprios números.
      if (url.startsWith('/api/overview')) return new window.Response('{}', { status: 503 });
      assert.equal(url, '/api/workspaces');
      return window.Response.json({
        workspaces: [
          { id: 'a', slug: 'consultorio', name: 'Consultório', role: 'owner', is_owner: true },
          { id: 'b', slug: 'estudio', name: 'Estúdio Sul', role: 'viewer', is_owner: false },
        ],
      });
    }) as any;

    window.history.replaceState(null, '', '/u_test/dashboard?origem=atalho#conversas');
    await panelModule(window, 'core/session').init();
    assert.equal(
      window.location.pathname + window.location.search + window.location.hash,
      '/u_test/negocios?origem=atalho',
    );
    assert.equal(doc.body.dataset.view, 'overview');
    assert.equal(doc.getElementById('verticalMenuContainer'), null);
    const labels = (id: string) =>
      [...doc.querySelectorAll(`#${id} [data-nav-tab]`)].map((item) => item.textContent);
    const items = ['Meus negócios', 'Meus dados', 'Pessoas e acessos', 'Plano e cobrança'];
    const current = () =>
      doc.querySelector('#accountQuickMenu [aria-current="page"]')?.getAttribute('data-nav-tab');
    assert.deepEqual(labels('accountQuickMenu'), items);
    assert.equal(current(), 'overview');
    assert.equal(doc.getElementById('connectionStatusTrigger')!.hidden, true);

    for (const tab of [
      'agenda',
      'conversas/instagram',
      'instagram-conexao',
      'regras',
      'followup',
      'reports',
      'config',
      'unknown',
    ]) {
      window.history.replaceState(null, '', '#' + tab);
      window.dispatchEvent(new window.PopStateEvent('popstate'));
      assert.equal(window.location.pathname + window.location.hash, '/u_test/negocios', tab);
      assert.equal(doc.body.dataset.view, 'overview', tab);
    }
    panelModule(window, 'core/router').selectNavigationTab('agenda');
    assert.equal(window.location.pathname, '/u_test/negocios');
    assert.deepEqual(
      requests.filter((url) => !url.startsWith('/api/overview')),
      ['/api/auth/me', '/api/time', '/api/workspaces'],
    );
    assert.ok(requests.includes('/api/overview?period=today'));

    doc.querySelector<HTMLButtonElement>('#accountQuickMenu [data-nav-tab="account"]')!.click();
    assert.equal(doc.body.dataset.view, 'account');
    assert.equal(doc.title, 'Meus dados | Pazo');
    assert.deepEqual(labels('accountQuickMenu'), items, 'o menu não muda de uma tela para outra');
    assert.equal(current(), 'account');
    assert.equal(window.location.pathname, '/u_test/conta');
    await panelModule(window, 'core/session').init();
    assert.equal(doc.body.dataset.view, 'account');
    assert.equal(doc.getElementById('verticalMenuContainer'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Dentro de um negócio, as telas da Conta abrem na própria Conta', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'consultorio'), [
    'public/js/inbox/core.js',
  ]);
  try {
    const destinations: string[] = [];
    window.location.assign = (url: string) => {
      destinations.push(url);
    };
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'consultorio',
    });
    panelModule(window, 'core/state').currentUser.value = {
      slug: 'u_test',
      tenantId: 'a',
      canManageWorkspace: true,
    };
    window.history.replaceState(null, '', '/u_test/consultorio/atendimento');
    const router = panelModule(window, 'core/router');
    for (const tab of ['overview', 'acessos', 'plan', 'account', 'equipe'])
      router.selectNavigationTab(tab);
    assert.deepEqual(destinations, [
      '/u_test/negocios',
      '/u_test/acessos',
      '/u_test/plano',
      '/u_test/conta',
    ]);
  } finally {
    await window.happyDOM.close();
  }
});

test('Seletor troca de negócio para o Início dele sem levar a tela aberta', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'consultorio'), [
    'public/js/inbox/core.js',
  ]);
  try {
    const doc = window.document;
    assert.equal(doc.getElementById('verticalMenuDropdown')!.hidden, false);
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'consultorio',
    });
    window.history.replaceState(null, '', '/u_test/consultorio?origem=atalho');
    panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: true };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true, followup: true },
    };
    const destinations: string[] = [];
    window.location.assign = (url: string) => {
      destinations.push(url);
    };
    window.fetch = (async () =>
      window.Response.json({
        workspaces: [
          { id: 'a', slug: 'consultorio', name: 'Consultório', role: 'owner' },
          { id: 'b', slug: 'estudio', name: 'Estúdio', role: 'viewer' },
          { id: 'c', slug: 'filial', name: 'Filial', role: 'owner' },
        ],
      })) as any;
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();

    const selector = doc.getElementById('sidebarWorkspaceBtn')!;
    const viewerTarget = doc.querySelector<HTMLButtonElement>(
      '#sidebarWorkspacesList [data-workspace-slug="estudio"]',
    )!;
    const ownerTarget = doc.querySelector<HTMLButtonElement>(
      '#sidebarWorkspacesList [data-workspace-slug="filial"]',
    )!;
    for (const tab of ['conversas', 'conversas/instagram', 'agenda', 'followup']) {
      panelModule(window, 'core/router').selectNavigationTab(tab);
      selector.click();
      viewerTarget.click();
      assert.equal(destinations.at(-1), '/u_test/estudio/inicio');
      selector.click();
      ownerTarget.click();
      assert.equal(destinations.at(-1), '/u_test/filial/inicio');
    }
    assert.equal(doc.getElementById('sidebarWsLabel')!.textContent, 'Consultório');
    assert.equal(selector.getAttribute('aria-expanded'), 'false');
  } finally {
    await window.happyDOM.close();
  }
});

test('O cliente da API mantém método, corpo e cabeçalhos de Request no mesmo workspace', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'consultorio',
    });
    window.fetch = (async (input, init) =>
      window.Response.json({
        method: input.method,
        body: input.method === 'POST' ? await input.text() : null,
        headers: Object.fromEntries(
          Array.from(new window.Headers(init?.headers), ([key, value]) => [
            key.toLowerCase(),
            value,
          ]),
        ),
      })) as typeof window.fetch;
    const { apiFetch } = panelModule(window, 'core/fetch');
    const request = new window.Request('https://unit.invalid/api/appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"id":1}',
    });
    const result = await (await apiFetch(request)).json();
    assert.deepEqual(result, {
      method: 'POST',
      body: '{"id":1}',
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'Pazo',
        'x-workspace-slug': 'consultorio',
      },
    });
    const external = await (
      await apiFetch(new window.Request('https://elsewhere.invalid/api/appointments'))
    ).json();
    assert.deepEqual(external.headers, {});
  } finally {
    await window.happyDOM.close();
  }
});

test('Dashboard entry reveal consumes its one-shot marker and respects reduced motion', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const timers: { callback: () => void; delay: number }[] = [];
    window.setTimeout = ((callback: () => void, delay: number) => {
      timers.push({ callback, delay });
      return timers.length;
    }) as any;
    window.requestAnimationFrame = ((callback: () => void) => {
      callback();
      return 1;
    }) as any;
    loadScripts(window, ['inbox/core']);
    window.sessionStorage.setItem('pazo_entry_reveal', '1');
    window.document.documentElement.classList.add('pz-entry-pending');
    panelModule(window, 'core/navigation').revealAccountEntry();
    assert.ok(window.document.documentElement.classList.contains('pz-entry-revealing'));
    assert.equal(timers[0].delay, 550);
    timers[0].callback();
    assert.equal(window.sessionStorage.getItem('pazo_entry_reveal'), null);
    assert.ok(!window.document.documentElement.classList.contains('pz-entry-revealing'));
    window.matchMedia = (() => ({ matches: true })) as any;
    window.sessionStorage.setItem('pazo_entry_reveal', '1');
    assert.ok(INBOX_HTML.includes(assetPath('js/theme-init.js')));
    loadScripts(window, ['theme-init']);
    assert.ok(!window.document.documentElement.classList.contains('pz-entry-pending'));
    panelModule(window, 'core/navigation').revealAccountEntry();
    assert.equal(window.sessionStorage.getItem('pazo_entry_reveal'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Atualização automática remove os dados da aba quando o portal revoga acesso', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
  ]);
  try {
    const state = panelModule(window, 'core/state');
    state.currentAccess.value = workspaceAccess();
    state.currentCatalog.value = [{ id: 'ficticio', name: 'Oferta anterior' }];
    window.fetch = (async (input: string) =>
      String(input) === '/api/onboarding'
        ? window.Response.json({ code: 'TEAM_ACCESS_REVOKED' }, { status: 401 })
        : new window.Response('', { status: 200 })) as any;
    const refreshed = await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({
      background: true,
    });
    assert.equal(refreshed, false);
    assert.equal(state.currentAccess.value, null);
    assert.equal(state.currentCatalog.value.length, 0);
    assert.equal(window.location.pathname, '/login');
  } finally {
    await window.happyDOM.close();
  }
});

test('O menu Conta abre abaixo do botão e troca a aparência na própria lista', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const system = fakeSystemAppearance(window, false);
    loadScripts(window, ['inbox/core']);
    const menu = window.document.getElementById('accountQuickMenu') as any,
      trigger = window.document.getElementById('accountMenuTrigger') as any;
    trigger.getBoundingClientRect = () => new window.DOMRect(window.innerWidth - 60, 6, 48, 36);
    assert.equal(window.document.getElementById('headerAccountName')!.textContent, 'Conta');
    assert.equal(menu.dataset.open, 'false', 'fechado, o menu fica no lugar para sair com efeito');
    assert.equal(menu.hasAttribute('inert'), true);
    trigger.click();
    assert.equal(menu.dataset.open, 'true');
    assert.equal(menu.style.top, '50px');
    assert.equal(menu.style.right, '12px');
    assert.equal(menu.style.maxHeight, window.innerHeight - 58 + 'px');
    assert.deepEqual(
      [...menu.querySelectorAll('button')].map((item: Element) => item.textContent),
      [
        'Meus negócios',
        'Meus dados',
        'Pessoas e acessos',
        'Plano e cobrança',
        'AparênciaSistema',
        'Sistema',
        'Claro',
        'Escuro',
        'Sair',
      ],
    );
    const button = (selector: string) => menu.querySelector(selector) as any;
    const toggle = button('[data-account-action="appearance"]');
    const options = window.document.getElementById('accountAppearance')!;
    const isDark = () => window.document.documentElement.classList.contains('dark');
    const pressed = () => button('[data-appearance][aria-pressed="true"]').dataset.appearance;
    const press = (key: string) =>
      window.document.activeElement!.dispatchEvent(
        new window.KeyboardEvent('keydown', { key, bubbles: true }),
      );
    assert.equal(pressed(), 'system', 'sem escolha, vale o aparelho');
    assert.equal(isDark(), false);
    system.change(true);
    assert.equal(isDark(), true, 'acompanha o aparelho com o painel aberto');

    toggle.focus();
    press('ArrowDown');
    assert.equal(window.document.activeElement!.textContent, 'Sair', 'recolhida, é pulada');
    toggle.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(options.hasAttribute('inert'), false);
    toggle.focus();
    press('ArrowDown');
    assert.equal(window.document.activeElement!.textContent, 'Sistema');

    button('[data-appearance="light"]').click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(menu.dataset.open, 'true', 'escolher não fecha o menu');
    assert.equal(pressed(), 'light');
    assert.equal(isDark(), false);
    assert.equal(window.localStorage.getItem('pazo_appearance'), 'light');
    system.change(false);
    system.change(true);
    assert.equal(isDark(), false, 'a escolha vale mais que o aparelho');
    loadScripts(window, ['theme-init']);
    assert.equal(isDark(), false, 'a escolha continua ao recarregar');

    button('[data-appearance="system"]').click();
    assert.equal(isDark(), true);
    assert.equal(window.localStorage.getItem('pazo_appearance'), null);

    trigger.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(options.hasAttribute('inert'), true, 'fechar o menu recolhe a lista');
  } finally {
    await window.happyDOM.close();
  }
});

test('Negócio de destino carrega o canal solicitado e aplica as permissões dele', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'estudio'), []);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'estudio',
    });
    window.setInterval = (() => 1) as typeof window.setInterval;
    const requests: string[] = [];
    let canManageWorkspace = false;
    window.fetch = (async (url: string, options?: RequestInit) => {
      if (url === '/api/time') return window.Response.json({});
      assert.equal(new window.Headers(options?.headers as any).get('X-Workspace-Slug'), 'estudio');
      requests.push(url);
      if (url === '/api/auth/me') {
        return window.Response.json({
          user: { slug: 'u_test', canManageWorkspace },
          access: workspaceAccess({
            can_read_history: true,
            preset_id: 'link_sales',
            vertical: 'store',
            modules: { agenda: false, followup: true },
          }),
        });
      }
      if (url === '/api/workspaces') return window.Response.json({ workspaces: [] });
      if (url === '/api/workspace/home') return window.Response.json({}, { status: 500 });
      if (url.endsWith('/conversations')) return window.Response.json({ conversations: [] });
      throw new Error('Requisição inesperada: ' + url);
    }) as any;
    loadScripts(window, ['inbox/core']);
    loadScripts(window, ['inbox/chat']);

    const doc = window.document;
    for (const tab of ['agenda', 'followup']) {
      window.history.replaceState(null, '', '/u_test/estudio#' + tab);
      await panelModule(window, 'core/session').init();
      assert.equal(doc.body.dataset.view, 'inicio');
      assert.equal(window.location.pathname, '/u_test/estudio/inicio');
      assert.equal(doc.querySelector<HTMLButtonElement>('[data-nav-tab="' + tab + '"]'), null);
    }
    window.history.replaceState(null, '', '/u_test/estudio#conversas/whatsapp');
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(requests.includes('/api/channels/whatsapp/conversations'));

    assert.equal(doc.querySelector('[data-nav-tab="reports"]'), null);
    for (const canManage of [false, true]) {
      canManageWorkspace = canManage;
      window.history.replaceState(null, '', '/u_test/estudio?origem=atalho#reports');
      await panelModule(window, 'core/session').init();
      assert.equal(
        window.location.pathname + window.location.search + window.location.hash,
        '/u_test/estudio/inicio?origem=atalho',
      );
    }

    window.history.replaceState(null, '', '/u_test/estudio#conversas/instagram');
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.body.dataset.view, 'conversas');
    assert.equal(doc.body.dataset.channel, 'instagram');
    assert.ok(requests.includes('/api/channels/instagram/conversations'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Links antigos de Parâmetros abrem o Atendimento de quem cuida e o Início de quem só acompanha', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const doc = window.document;
    const tabs = [
      'config',
      'whatsapp-parametros',
      'instagram-parametros',
      'funis/whatsapp',
      'funis/instagram',
    ];
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.fetch = (async (url: string) =>
      url === '/api/workspace/home'
        ? window.Response.json({}, { status: 500 })
        : window.Response.json({ rules: [], conversations: [] })) as any;
    for (const canManageWorkspace of [true, false]) {
      panelModule(window, 'core/state').currentUser.value = {
        tenantId: 'test',
        canManageWorkspace,
      };
      const page = canManageWorkspace ? 'atendimento' : 'inicio';
      for (const tab of tabs) {
        window.history.replaceState(null, '', '/u_test/test?origem=atalho#' + tab);
        window.dispatchEvent(new window.PopStateEvent('popstate'));
        await window.happyDOM.whenAsyncComplete();
        assert.equal(window.location.pathname, '/u_test/test/' + page, tab);
        assert.equal(window.location.hash, '', tab);
        assert.equal(doc.body.dataset.view, page, tab);
      }
    }
  } finally {
    await window.happyDOM.close();
  }
});
