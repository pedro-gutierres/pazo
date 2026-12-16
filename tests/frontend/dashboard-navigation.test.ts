import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, workspaceAccess } from '../helpers/panel-dom';
import { assetPath } from '../../src/views/assets';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { loadScripts, panelModule } from '../helpers/panel-scripts';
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
    for (const id of ['accountMenuTrigger', 'headerAccountName', 'topUserName', 'topUserEmail'])
      assert.ok(header.querySelector('#' + id), id);
    assert.ok(window.document.querySelector('#accountQuickMenu #themeIcon'));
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
    // A troca rápida só existe dentro de um negócio, com 2 ou mais negócios na conta.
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
        niche_template: 'barbershop',
        team_structure: 'team',
        addons: ['crm', 'followup'],
        modules: { agenda: true, crm: true, followup: true, tracking: false },
      }),
    };
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    const sidebar = window.document.getElementById('verticalMenuContainer')!;
    const entries = [
      ...sidebar.querySelectorAll(
        '.pz-brand, #sidebarBackToBusinesses, .pz-nav-divider, .pz-nav-group-divider, #sidebarWorkspaceBtn, [data-nav-channel], #sidebarCollapseTrigger, [data-nav-tab]:not(.pz-nav-subitem)',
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
        'sidebarBackToBusinesses',
        'sidebarWorkspaceBtn',
        'inicio',
        'agenda',
        'conversas',
        'separator',
        'servicos',
        'pessoas',
        'atendimento',
        'separator',
        'followup',
        'crm',
        'separator',
        'conexoes',
        'workspace-settings',
        'sidebarCollapseTrigger',
      ],
    );
    assert.equal(entries[0].getAttribute('href'), '/u_test/dashboard');
    assert.equal(entries[1].getAttribute('href'), '/u_test/dashboard');
    assert.equal(entries[1].textContent, 'Meus negócios');
    // Com um negócio só, o nome dele não abre troca rápida.
    assert.equal(entries[2].tagName, 'DIV');
    assert.equal(window.document.getElementById('sidebarWorkspaceDropdown'), null);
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

test('A Conta não tem menu lateral: barra superior com Meus negócios, Acessos, Plano e Conta', async () => {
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
          { id: 'b', slug: 'estudio', name: 'Estúdio Sul', role: 'member', is_owner: false },
        ],
      });
    }) as any;

    window.history.replaceState(null, '', '/u_test/dashboard?origem=atalho#conversas');
    await panelModule(window, 'core/session').init();
    assert.equal(
      window.location.pathname + window.location.search + window.location.hash,
      '/u_test/dashboard?origem=atalho',
    );
    assert.equal(doc.body.dataset.view, 'overview');
    assert.equal(doc.getElementById('verticalMenuContainer'), null);
    const bar = doc.getElementById('accountBarNav')!;
    assert.deepEqual(
      [...bar.querySelectorAll('[data-nav-tab]')].map((item) => item.textContent),
      ['Meus negócios', 'Acessos', 'Plano', 'Conta'],
    );
    assert.equal(
      bar.querySelector('[aria-current="page"]')?.getAttribute('data-nav-tab'),
      'overview',
    );
    // Conta e Plano já estão na barra; o menu do perfil fica com tema e Sair.
    assert.equal(
      doc.querySelector('#accountQuickMenu [data-nav-tab="plan"]')?.hasAttribute('hidden'),
      true,
    );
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
      window.dispatchEvent(new window.HashChangeEvent('hashchange'));
      assert.equal(window.location.hash, '', tab);
      assert.equal(doc.body.dataset.view, 'overview', tab);
    }
    panelModule(window, 'core/router').selectNavigationTab('agenda');
    assert.equal(window.location.hash, '');
    assert.deepEqual(
      requests.filter((url) => !url.startsWith('/api/overview')),
      ['/api/auth/me', '/api/time', '/api/workspaces'],
    );
    assert.ok(requests.includes('/api/overview?period=today'));

    bar.querySelector<HTMLButtonElement>('[data-nav-tab="account"]')!.click();
    assert.equal(doc.body.dataset.view, 'account');
    assert.equal(window.location.hash, '#account');
    window.history.replaceState(null, '', '#account');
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
    window.history.replaceState(
      null,
      '',
      '/u_test/consultorio?checkout_session_id=cs_1#atendimento',
    );
    const router = panelModule(window, 'core/router');
    for (const tab of ['overview', 'acessos', 'plan', 'account', 'equipe'])
      router.selectNavigationTab(tab);
    assert.deepEqual(destinations, [
      '/u_test/dashboard',
      '/u_test/dashboard#acessos',
      '/u_test/dashboard?checkout_session_id=cs_1#plan',
      '/u_test/dashboard#account',
    ]);
  } finally {
    await window.happyDOM.close();
  }
});

test('Seletor troca de negócio para a entrada segura do papel sem carregar lastNavHash', async () => {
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
          { id: 'b', slug: 'estudio', name: 'Estúdio', role: 'member' },
          { id: 'c', slug: 'filial', name: 'Filial', role: 'owner' },
        ],
      })) as any;
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();

    const selector = doc.getElementById('sidebarWorkspaceBtn')!;
    const memberTarget = doc.querySelector<HTMLButtonElement>(
      '#sidebarWorkspacesList [data-workspace-slug="estudio"]',
    )!;
    const ownerTarget = doc.querySelector<HTMLButtonElement>(
      '#sidebarWorkspacesList [data-workspace-slug="filial"]',
    )!;
    for (const tab of ['conversas', 'conversas/instagram', 'agenda', 'followup']) {
      panelModule(window, 'core/router').selectNavigationTab(tab);
      selector.click();
      memberTarget.click();
      assert.equal(destinations.at(-1), '/u_test/estudio#conversas');
      selector.click();
      ownerTarget.click();
      assert.equal(destinations.at(-1), '/u_test/filial#inicio');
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

test('Account popover opens below the header button and contains the theme control', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    loadScripts(window, ['inbox/core']);
    const menu = window.document.getElementById('accountQuickMenu') as any,
      trigger = window.document.getElementById('accountMenuTrigger') as any;
    trigger.getBoundingClientRect = () => new window.DOMRect(window.innerWidth - 60, 6, 48, 36);
    trigger.click();
    assert.equal(menu.style.top, '50px');
    assert.equal(menu.style.right, '12px');
    assert.equal(menu.style.maxHeight, window.innerHeight - 58 + 'px');
    assert.ok(menu.querySelector('[data-account-action="toggle-theme"]'));
    assert.ok(
      !window.document.querySelector('.pz-sidebar-footer [data-account-action="toggle-theme"]'),
    );
    window.localStorage.setItem('pazo_theme', 'light');
    panelModule(window, 'core/theme').initTheme();
    assert.equal(window.document.getElementById('accountThemeLabel')!.textContent, 'Modo escuro');
    (menu.querySelector('[data-account-action="toggle-theme"]') as HTMLButtonElement).click();
    assert.equal(window.document.getElementById('accountThemeLabel')!.textContent, 'Modo claro');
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
      if (url.endsWith('/conversations')) return window.Response.json({ conversations: [] });
      throw new Error('Requisição inesperada: ' + url);
    }) as any;
    loadScripts(window, ['inbox/core']);
    loadScripts(window, ['inbox/chat']);

    const doc = window.document;
    for (const tab of ['agenda', 'followup']) {
      window.history.replaceState(null, '', '/u_test/estudio#' + tab);
      await panelModule(window, 'core/session').init();
      assert.equal(doc.body.dataset.view, 'chat');
      assert.equal(window.location.hash, '#conversas');
      assert.equal(doc.querySelector<HTMLButtonElement>('[data-nav-tab="' + tab + '"]'), null);
    }
    await window.happyDOM.whenAsyncComplete();
    assert.ok(requests.includes('/api/channels/whatsapp/conversations'));

    assert.equal(doc.querySelector('[data-nav-tab="reports"]'), null);
    for (const [canManage, section] of [
      [false, 'conversas'],
      [true, 'inicio'],
    ] as const) {
      canManageWorkspace = canManage;
      window.history.replaceState(null, '', '/u_test/estudio?origem=atalho#reports');
      await panelModule(window, 'core/session').init();
      assert.equal(
        window.location.pathname + window.location.search + window.location.hash,
        '/u_test/estudio?origem=atalho#' + section,
      );
    }

    window.history.replaceState(null, '', '/u_test/estudio#conversas/instagram');
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.body.dataset.view, 'chat');
    assert.equal(doc.body.dataset.channel, 'instagram');
    assert.ok(requests.includes('/api/channels/instagram/conversations'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Links antigos de Parâmetros exibem erro e preservam o endereço', async () => {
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
    let loadedFunnels = 0;
    window.fetch = (async (url: string) => {
      if (String(url).startsWith('/api/rules')) loadedFunnels++;
      return window.Response.json({ rules: [] });
    }) as any;
    for (const canManageWorkspace of [true, false]) {
      panelModule(window, 'core/state').currentUser.value = {
        tenantId: 'test',
        canManageWorkspace,
      };
      for (const tab of tabs) {
        const path = '/u_test/test?origem=atalho#' + tab;
        window.history.replaceState(null, '', path);
        window.dispatchEvent(new window.HashChangeEvent('hashchange'));
        assert.equal(
          window.location.pathname + window.location.search + window.location.hash,
          path,
        );
        assert.equal(doc.getElementById('dashboardPageHeader')!.textContent, 'Página indisponível');
        assert.deepEqual(
          [...doc.querySelectorAll('[data-dashboard-view]:not(.hidden)')].map((view) => view.id),
          ['viewUnavailable'],
        );
        assert.equal(doc.querySelector('[aria-current="page"]'), null);
      }
    }
    assert.equal(loadedFunnels, 0);
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(
      [...doc.querySelectorAll('[data-dashboard-view]:not(.hidden)')].map((view) => view.id),
      ['viewAttendance'],
    );
    // A aba Regras lê a lista para a tela e para os formulários de canal da Ativação.
    assert.equal(loadedFunnels, 2);
  } finally {
    await window.happyDOM.close();
  }
});
