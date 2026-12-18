import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { loadScripts, panelModule } from '../helpers/panel-scripts';

test('Sem negócios, Meus negócios abre as perguntas de criação no endereço próprio', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    const doc = window.document;
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.fetch = (async (url: string) =>
      url.startsWith('/api/overview')
        ? window.Response.json({ pool: null, workspaces: [] })
        : window.Response.json({ workspaces: [] })) as any;
    window.history.replaceState(null, '', '/u_test/negocios');
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();
    await panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    const empty = doc.getElementById('overviewEmptyState')!;
    assert.equal(empty.querySelector('h2')!.textContent, 'Crie seu primeiro negócio');
    empty.querySelector('button')!.click();
    const dialog = doc.querySelector<HTMLDialogElement>('#businessCreation')!;
    assert.equal(dialog.open, true);
    assert.equal(window.location.pathname, '/u_test/novo-negocio');
    assert.equal(
      doc.getElementById('businessCreationTitle')!.textContent,
      'Com o que você trabalha?',
    );
    dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }));
    assert.equal(dialog.open, false);
  } finally {
    await window.happyDOM.close();
  }
});

test('Criação pelo nicho: passo a passo, envio único e aviso de limite com o Plano', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js']);
  try {
    const own = { id: 'one', slug: 'ws_own', is_owner: true };
    const sent: { url: string; body: any }[] = [];
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: own.slug,
    });
    window.fetch = (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') sent.push({ url, body: JSON.parse(String(init.body)) });
      if (url === '/api/workspaces' && init?.method === 'POST') {
        return new window.Response(
          JSON.stringify({
            code: 'WORKSPACE_LIMIT_REACHED',
            error: 'O plano Free permite até 2 negócios ativos.',
          }),
          { status: 403 },
        );
      }
      return window.Response.json({ workspaces: [own], userSlug: 'u_test' });
    }) as any;
    const flow = panelModule(window, 'creation/creation-flow');
    const title = () => window.document.getElementById('businessCreationTitle')!.textContent;
    flow.openBusinessCreation();
    assert.equal(title(), 'Com o que você trabalha?');
    flow.chooseCreationNiche('salon');
    assert.equal(title(), 'Que nome seus clientes conhecem?');
    flow.changeCreationName('Studio Bela');
    // Nada vai ao servidor antes do último passo: o envio é único com requestId.
    assert.equal(sent.length, 0);
    await flow.continueBusinessCreation();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, '/api/workspaces');
    assert.equal(sent[0]!.body.niche, 'salon');
    assert.equal(sent[0]!.body.name, 'Studio Bela');
    assert.equal('answers' in sent[0]!.body, false);
    assert.match(sent[0]!.body.requestId, /^[0-9a-f-]{36}$/i);
    assert.match(
      window.document.getElementById('businessCreationError')!.textContent!,
      /Free.*2 negócios ativos/,
    );
    const plan = window.document.querySelector('#businessCreationError a')!;
    assert.equal(plan.getAttribute('href'), '/u_test/plano');
    assert.equal(window.document.querySelector<HTMLDialogElement>('#businessCreation')!.open, true);

    // Voltar conserva o nome digitado e permite trocar o nicho.
    flow.backBusinessCreation();
    assert.equal(title(), 'Com o que você trabalha?');
    flow.chooseCreationNiche('aesthetics');
    assert.equal(
      (window.document.getElementById('businessCreationName') as HTMLInputElement).value,
      'Studio Bela',
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Meus negócios abre na conta e preserva permissões de teto', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.history.replaceState(null, '', '/u_test/negocios');
    loadScripts(window, ['inbox/overview']);
    const requests: string[] = [];
    window.fetch = (async (url: string, options?: RequestInit) => {
      requests.push(url);
      if (url === '/api/auth/me') {
        assert.equal(new window.Headers(options?.headers as any).get('X-Workspace-Slug'), '');
        return window.Response.json({
          user: { slug: 'u_test', tenantId: '', canManageWorkspace: false },
          access: null,
        });
      }
      if (url === '/api/time') return window.Response.json({});
      if (url === '/api/workspaces')
        return window.Response.json({
          workspaces: [{ slug: 'ws_client', name: 'Cliente A', role: 'admin' }],
        });
      assert.equal(url, '/api/overview?period=today');
      return window.Response.json({
        pool: null,
        workspaces: [
          {
            slug: 'ws_client',
            name: 'Cliente A',
            owns: false,
            whatsapp: 'disconnected',
            ai_active: true,
            metrics: {
              leads: 4,
              paid: 2,
              appointments: 3,
              confirmed: 2,
              sales: 1,
              revenue_cents: 24000,
            },
            quota: { used: 1, limit: 2, state: 'ok' },
          },
        ],
      });
    }) as any;
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    assert.equal(doc.body.dataset.view, 'overview');
    // Sem negócio aberto não há canal para mostrar no cabeçalho.
    assert.equal(doc.getElementById('connectionStatusTrigger')!.hidden, true);
    assert.equal(doc.title, 'Meus negócios | Pazo');
    assert.equal(doc.querySelector('h1')?.textContent, 'Meus negócios');
    assert.equal(window.location.pathname, '/u_test/negocios');
    const card = doc.querySelector('[data-business-card="ws_client"]')!;
    assert.match(card.textContent!, /Precisa de atenção/);
    // Teto de respostas e arquivar só para o titular do negócio.
    assert.equal(doc.querySelector('[data-business-menu-trigger]'), null);
    assert.equal(
      card.querySelector('h2 a')?.getAttribute('href'),
      '/u_test/ws_client/conexoes?canal=whatsapp',
    );
    assert.equal(doc.querySelector('#businessCards a[href$="/reports"]'), null);
    assert.equal(doc.getElementById('viewReports'), null);
    assert.equal(requests.filter((url) => url.startsWith('/api/overview')).length, 1);
  } finally {
    await window.happyDOM.close();
  }
});

test('Meus negócios edita o teto de um negócio pela janela e recarrega a lista', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.history.replaceState(null, '', '/u_test/negocios');
    loadScripts(window, ['inbox/overview']);
    const requests: string[] = [];
    let limit: number | null = 10;
    let failSave = false;
    window.fetch = (async (url: string, options?: RequestInit) => {
      requests.push(options?.method === 'PATCH' ? `PATCH ${url} ${options.body}` : url);
      if (url === '/api/auth/me')
        return window.Response.json({
          user: { slug: 'u_test', tenantId: '', canManageWorkspace: false },
          access: null,
        });
      if (url === '/api/time') return window.Response.json({});
      if (url === '/api/workspaces')
        return window.Response.json({
          workspaces: [{ slug: 'ws_own', name: 'Meu negócio', role: 'owner' }],
        });
      if (url === '/api/overview/workspaces/ws_own/quota') {
        if (failSave)
          return window.Response.json({ error: 'Teto acima do plano.' }, { status: 400 });
        limit = JSON.parse(String(options?.body)).monthly_responses_limit;
        return window.Response.json({ ok: true });
      }
      assert.equal(url, '/api/overview?period=today');
      const metrics = {
        leads: 0,
        paid: 0,
        appointments: 0,
        confirmed: 0,
        sales: 0,
        revenue_cents: 0,
      };
      return window.Response.json({
        pool: { used: 1, limit: 100, allocated: limit ?? 0, available: 90, reset_at: null },
        workspaces: [
          {
            slug: 'ws_own',
            name: 'Meu negócio',
            owns: true,
            whatsapp: 'connected',
            ai_active: true,
            metrics,
            quota: { used: 1, limit, state: 'ok' },
          },
        ],
      });
    }) as any;
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    const dialog = () => doc.getElementById('overviewQuotaDialog') as HTMLDialogElement;
    const input = () => doc.querySelector('#overviewQuotaForm [name="limit"]') as HTMLInputElement;
    const submit = () =>
      doc
        .getElementById('overviewQuotaForm')!
        .dispatchEvent(new window.Event('submit', { cancelable: true }));
    assert.equal(dialog().open, false);

    const openQuota = async () => {
      doc
        .querySelector<HTMLButtonElement>(
          '[data-business-card="ws_own"] [data-business-menu-trigger]',
        )!
        .click();
      await window.happyDOM.whenAsyncComplete();
      doc.querySelector<HTMLButtonElement>('[data-overview-quota="ws_own"]')!.click();
      await window.happyDOM.whenAsyncComplete();
    };
    await openQuota();
    assert.equal(dialog().open, true);
    assert.equal(doc.getElementById('overviewQuotaWorkspace')!.textContent, 'Meu negócio');
    assert.equal(input().value, '10');
    input().value = '25';
    input().dispatchEvent(new window.Event('input'));
    submit();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(dialog().open, false);
    assert.deepEqual(requests.filter((url) => url.includes('overview')).slice(-2), [
      'PATCH /api/overview/workspaces/ws_own/quota {"monthly_responses_limit":25}',
      '/api/overview?period=today',
    ]);

    await openQuota();
    assert.equal(input().value, '25');
    input().value = '';
    input().dispatchEvent(new window.Event('input'));
    failSave = true;
    submit();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(dialog().open, true);
    assert.equal(doc.getElementById('overviewQuotaStatus')!.textContent, 'Teto acima do plano.');
    assert.equal(
      requests.at(-1),
      'PATCH /api/overview/workspaces/ws_own/quota {"monthly_responses_limit":null}',
    );
    doc.getElementById('overviewQuotaCancel')!.click();
    assert.equal(dialog().open, false);
    assert.equal(limit, 25);
  } finally {
    await window.happyDOM.close();
  }
});

test('Meus negócios mostra um cartão por negócio, com o menu só do titular', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.history.replaceState(null, '', '/u_test/negocios');
    loadScripts(window, ['inbox/overview']);
    const requests: string[] = [];
    const metrics = { leads: 5, paid: 1, appointments: 2, orders: 0, confirmed: 0, sales: 0 };
    let onlyMember = false;
    window.fetch = (async (url: string) => {
      requests.push(url);
      if (url === '/api/workspaces')
        return window.Response.json({
          workspaces: onlyMember
            ? [{ slug: 'ws_c', name: 'Negócio C', role: 'viewer' }]
            : [
                { slug: 'ws_a', name: 'Negócio A', role: 'admin' },
                { slug: 'ws_b', name: 'Negócio B', role: 'owner', is_owner: true },
              ],
        });
      assert.equal(url, '/api/overview?period=today');
      if (onlyMember) return window.Response.json({ pool: null, workspaces: [] });
      return window.Response.json({
        pool: { used: 2, limit: 10, allocated: 10 },
        workspaces: [
          {
            slug: 'ws_a',
            name: 'Negócio A',
            preset_id: 'agenda_services',
            owns: false,
            whatsapp: 'connected',
            instagram: 'error',
            metrics,
            quota: { limit: null, used: 2, state: 'ok' },
            ai_active: true,
          },
          {
            slug: 'ws_b',
            name: 'Negócio B',
            preset_id: 'consultive_leads',
            owns: true,
            whatsapp: 'disconnected',
            instagram: 'unconfigured',
            metrics,
            quota: { limit: 10, used: 0, state: 'ok' },
            ai_active: true,
          },
        ],
      });
    }) as any;
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();
    panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    const cardLinks = () =>
      [...doc.querySelectorAll('#businessCards h2 a')].map((link) => link.getAttribute('href'));
    // Cada cartão leva ao canal que precisa de reconexão.
    assert.deepEqual(cardLinks(), [
      '/u_test/ws_a/conexoes?canal=instagram',
      '/u_test/ws_b/conexoes?canal=whatsapp',
    ]);
    const first = doc.querySelector('[data-business-card="ws_a"]')!;
    assert.match(first.textContent!, /Precisa de atenção/);
    assert.doesNotMatch(doc.getElementById('businessCards')!.textContent!, /hoje|Instagram/);
    assert.equal(first.querySelector('[data-business-menu-trigger]'), null);
    doc
      .querySelector<HTMLButtonElement>('[data-business-card="ws_b"] [data-business-menu-trigger]')!
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(doc.querySelector('[data-overview-quota="ws_b"]'));
    assert.equal(doc.getElementById('overviewPoolPanel'), null);
    assert.ok(doc.getElementById('btnNewBusiness'));
    assert.equal(window.location.href, 'https://unit.invalid/u_test/negocios');

    // Quem só atende num negócio de outra pessoa ainda pode montar o próprio.
    onlyMember = true;
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();
    panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(cardLinks(), []);
    assert.equal(
      doc.querySelector('#overviewEmptyState h2')!.textContent,
      'Crie seu primeiro negócio',
    );
    assert.equal(requests.filter((url) => url.startsWith('/api/overview')).length, 2);
  } finally {
    await window.happyDOM.close();
  }
});

test('No limite, criar explica o plano; um arquivado é excluído com o nome digitado', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.history.replaceState(null, '', '/u_test/negocios');
    loadScripts(window, ['inbox/overview']);
    const requests: string[] = [];
    let archived = [{ slug: 'old', name: 'Loja Antiga' }];
    window.fetch = (async (url: string, init?: RequestInit) => {
      requests.push(`${init?.method ?? 'GET'} ${url} ${init?.body ?? ''}`.trim());
      if (url === '/api/workspaces')
        return window.Response.json({
          workspaces: [{ slug: 'ws_b', name: 'Negócio B', role: 'owner', is_owner: true }],
        });
      if (url.endsWith('/delete')) {
        archived = [];
        return window.Response.json({ success: true });
      }
      return window.Response.json({
        pool: null,
        workspace_limit: 1,
        can_create_workspace: false,
        can_manage_billing: true,
        archived,
        workspaces: [
          {
            slug: 'ws_b',
            name: 'Negócio B',
            preset_id: 'agenda_services',
            owns: true,
            whatsapp: 'unconfigured',
            instagram: 'unconfigured',
            metrics: {},
            quota: { limit: null, used: 0, state: 'ok' },
            ai_active: false,
          },
        ],
      });
    }) as any;
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();
    panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;

    assert.equal(doc.getElementById('overviewLimitNotice'), null);
    doc.getElementById('btnNewBusiness')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.getElementById('pazoConfirmTitle')!.textContent, 'Seu plano tem 1 negócio');
    assert.equal(doc.querySelector('[data-confirm-accept]')!.textContent, 'Ver planos');
    doc.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.pathname, '/u_test/plano');
    assert.equal(doc.getElementById('businessCreation')?.hasAttribute('open') ?? false, false);

    panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    doc.querySelector<HTMLButtonElement>('[data-delete-business="old"]')!.click();
    await window.happyDOM.whenAsyncComplete();
    const dialog = doc.getElementById('overviewDeleteDialog') as HTMLDialogElement;
    assert.equal(dialog.open, true);
    const input = dialog.querySelector<HTMLInputElement>('[name="business-name"]')!;
    input.value = 'Loja Antiga';
    input.dispatchEvent(new window.Event('input'));
    await window.happyDOM.whenAsyncComplete();
    dialog.querySelector('form')!.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.ok(requests.includes('POST /api/overview/workspaces/old/delete {"name":"Loja Antiga"}'));
    assert.equal(dialog.open, false);
    assert.equal(doc.querySelector('[data-delete-business="old"]'), null);
  } finally {
    await window.happyDOM.close();
  }
});
