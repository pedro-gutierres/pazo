import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, watchToasts, workspaceAccess } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { loadScripts, panelModule } from '../helpers/panel-scripts';
import { isVisible } from '../helpers/visibility';

test('A conexão do WhatsApp usa um botão único e encaminha a sessão v5 ao Pazo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/inbox/core.js',
    'public/js/inbox/connections.js',
  ]);
  try {
    let launch: any;
    let submitted: any;
    window.FB = {
      init() {},
      login(callback: (data: unknown) => void, config: unknown) {
        launch = config;
        callback({ authResponse: { code: 'code-from-meta' } });
        window.dispatchEvent(
          new window.MessageEvent('message', {
            origin: 'https://www.facebook.com',
            data: {
              type: 'WA_EMBEDDED_SIGNUP',
              event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
              data: {
                phone_number_id: '123456',
                messaging_account_ids: ['67890'],
                is_on_biz_app: true,
              },
            },
          }),
        );
      },
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/channels/instagram/status')
        return Response.json({
          instagram: { configured: false, status: 'disconnected', logins: [] },
          canConnectOAuth: true,
        });
      if (path === '/api/workspace/webhooks') return Response.json({ webhooks: [] });
      if (path.endsWith('/status'))
        return Response.json({
          canManageWorkspace: true,
          canConnectOAuth: true,
          whatsapp: {
            configured: false,
            embedded_signup: { enabled: true, app_id: '987', config_id: '654' },
          },
        });
      if (path.endsWith('/start')) return Response.json({ attempt_id: 'signup-attempt' });
      submitted = JSON.parse(String(init?.body));
      return Response.json({
        success: true,
        whatsapp: {
          configured: true,
          connection_mode: 'coexistence',
          health_status: 'connected',
          embedded_signup: { enabled: true },
        },
      });
    }) as any;
    await panelModule(window, 'channels/connections-page').openConnectionsPage('whatsapp');
    assert.equal(window.document.querySelectorAll('#btnLaunchEmbeddedSignup').length, 1);
    assert.equal(
      window.document.getElementById('btnLaunchEmbeddedSignup')!.textContent,
      'Conectar WhatsApp',
    );
    await panelModule(window, 'channels/whatsapp-connect').launchMetaEmbeddedSignup();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(JSON.parse(JSON.stringify(launch.extras)), { version: 'v5' });
    assert.deepEqual(submitted, {
      attempt_id: 'signup-attempt',
      code: 'code-from-meta',
      phone_number_id: '123456',
      messaging_account_ids: ['67890'],
      is_on_biz_app: true,
    });
    assert.match(
      window.document.getElementById('settingsWhatsappStatus')!.textContent!,
      /Conectado, junto com o app do celular/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('O PIN do WhatsApp fica na janela que pediu a confirmação de senha', async () => {
  const window = await dom(inboxHtml(undefined, 'ana', 'loja'), [
    'inbox/core',
    'inbox/connections',
  ]);
  try {
    const { document: doc } = window;
    let answer: ((response: Response) => void) | undefined;
    const result = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    window.fetch = (async (path: string, options?: RequestInit) => {
      if (path === '/api/channels/instagram/status')
        return window.Response.json({
          instagram: { configured: false, status: 'disconnected', logins: [] },
          canConnectOAuth: true,
        });
      if (path === '/api/workspace/webhooks') return window.Response.json({ webhooks: [] });
      if (path === '/api/channels/whatsapp/status') {
        return window.Response.json({
          whatsapp: { configured: true, can_reveal_pin: true },
          canManageWorkspace: true,
        });
      }
      assert.equal(path, '/api/channels/whatsapp/registration-pin');
      assert.deepEqual(JSON.parse(String(options?.body)), { currentPassword: 'senha-de-teste' });
      return result;
    }) as any;
    await panelModule(window, 'channels/connections-page').openConnectionsPage('whatsapp');
    doc.querySelector<HTMLButtonElement>('#btnWhatsappPin')!.click();
    const dialog = doc.querySelector<HTMLDialogElement>('#whatsappPinDialog')!;
    const field = doc.querySelector<HTMLInputElement>('#whatsappPinPassword')!;
    assert.equal(dialog.open, true);
    field.value = 'senha-de-teste';
    doc
      .querySelector<HTMLFormElement>('#whatsappPinForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(field.value, '');
    dialog.close();
    await window.happyDOM.whenAsyncComplete();
    answer?.(window.Response.json({ pin: '123456' }) as any);
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.getElementById('whatsappPinResult')!.textContent, '');
  } finally {
    await window.happyDOM.close();
  }
});

test('Automatic status refresh handles transport failures without false save errors and recovers', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const toasts: string[] = [];
    watchToasts(window, (message) => toasts.push(message));
    window.console.warn = () => {};
    loadScripts(window, ['inbox/core', 'inbox/onboarding', 'inbox/settings']);
    // O aviso de atualização mora no menu lateral, que só existe dentro de um negócio.
    panelModule(window, 'core/state').currentUser.value = { tenantId: 'test' };
    const access = workspaceAccess();
    window.fetch = (async () => new window.Response('{}', { status: 500 })) as any;
    assert.equal(
      await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({ background: true }),
      false,
    );
    assert.deepEqual(toasts, []);
    window.fetch = (async () =>
      new window.Response(JSON.stringify({ access }), {
        status: 200,
      })) as any;
    assert.equal(await panelModule(window, 'onboarding/onboarding-page').loadOnboarding(), true);
    window.document.getElementById('togglePasswordFields')!.click();
    await window.happyDOM.whenAsyncComplete();
    const field = window.document.getElementById('spCurrentPassword') as any;
    field.value = 'Alteração ainda não salva';
    window.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as any;
    assert.equal(
      await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({ background: true }),
      false,
    );
    assert.deepEqual(toasts, []);
    assert.ok(
      window.document
        .getElementById('onboardingRefreshNotice')!
        .textContent.includes('temporariamente indisponível'),
    );
    assert.equal(field.value, 'Alteração ainda não salva');
    for (const status of [429, 503]) {
      window.fetch = (async () => new window.Response('{}', { status })) as any;
      await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({ background: true });
      assert.equal(toasts.length, 0);
    }
    window.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as any;
    await panelModule(window, 'onboarding/onboarding-page').loadOnboarding();
    assert.equal(toasts.length, 1);
    assert.ok(toasts[0].includes('Verifique sua conexão'));
    assert.ok(!toasts[0].includes('Failed to fetch'));
    for (const status of [401, 403]) {
      window.fetch = (async () => new window.Response('{}', { status })) as any;
      await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({ background: true });
      assert.equal(toasts.length, status === 401 ? 2 : 3);
    }
    window.fetch = (async () =>
      new window.Response(JSON.stringify({ access }), {
        status: 200,
      })) as any;
    assert.equal(
      await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({ background: true }),
      true,
    );
    assert.equal(isVisible(window.document.getElementById('onboardingRefreshNotice')), false);
    // A atualização do status não recarrega o Plano: a tela nem chegou a ser desenhada.
    assert.equal(window.document.getElementById('billingRoot')!.childElementCount, 0);
    let resolve!: (response: any) => void,
      calls = 0;
    window.fetch = (() => {
      calls++;
      return new Promise((r) => (resolve = r));
    }) as any;
    const pending = panelModule(window, 'onboarding/onboarding-page').loadOnboarding({
      background: true,
    });
    assert.equal(
      await panelModule(window, 'onboarding/onboarding-page').loadOnboarding({ background: true }),
      false,
    );
    assert.equal(calls, 1);
    resolve(new window.Response(JSON.stringify({ access }), { status: 200 }));
    assert.equal(await pending, true);
    assert.equal(field.value, 'Alteração ainda não salva');
    const timers: (() => void)[] = [];
    const originalTimeout = window.setTimeout;
    window.setTimeout = ((callback: () => void) => {
      timers.push(callback);
      return 1;
    }) as any;
    window.fetch = ((_url: any, options: any) =>
      new Promise((_resolve, reject) =>
        options.signal.addEventListener('abort', () =>
          reject(new window.DOMException('Aborted', 'AbortError')),
        ),
      )) as any;
    const timed = panelModule(window, 'onboarding/onboarding-page').loadOnboarding({
      background: true,
    });
    timers[0]();
    assert.equal(await timed, false);
    window.setTimeout = originalTimeout;
    assert.equal(toasts.length, 3);
  } finally {
    await window.happyDOM.close();
  }
});

test('linhas de status de conexão abrem a tela Conexões já no canal clicado', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/connections.js',
    'public/js/inbox/settings.js',
  ]);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'ws_a',
    });
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'ws_a',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      vertical: 'agenda',
      channels: {
        whatsapp: { ...workspaceAccess().channels.whatsapp, connected: false },
        instagram: { ...workspaceAccess().channels.instagram, connected: true },
      },
    };
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    const doc = window.document;
    const clickChannel = (channel: string) => {
      doc.getElementById('connectionStatusTrigger')!.click();
      doc.querySelector<HTMLButtonElement>(`[data-connection-channel="${channel}"]`)!.click();
      assert.equal(doc.getElementById('connectionStatusPopover')!.hidden, true);
    };
    const requests: string[] = [];
    window.fetch = (async (path: string) => {
      requests.push(path);
      if (path === '/api/channels/instagram/status')
        return window.Response.json({
          instagram: {
            configured: true,
            status: 'connected',
            logins: ['facebook'],
            username: 'conta',
            display_name: 'Conta',
          },
          canConnectOAuth: true,
        });
      if (path === '/api/workspace/webhooks') return window.Response.json({ webhooks: [] });
      assert.equal(path, '/api/channels/whatsapp/status');
      return window.Response.json({
        whatsapp: { configured: false },
        canManageWorkspace: true,
        canConnectOAuth: true,
      });
    }) as any;
    clickChannel('instagram');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.search, '?canal=instagram');
    assert.equal(isVisible(window.document.getElementById('viewConnections')), true);
    assert.ok(doc.getElementById('instagramConnectionDetail'));
    assert.equal(doc.getElementById('whatsappConnectionDetail'), null);
    assert.ok(requests.includes('/api/channels/instagram/status'));

    clickChannel('whatsapp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.search, '?canal=whatsapp');
    assert.equal(isVisible(window.document.getElementById('viewConnections')), true);
    assert.ok(doc.getElementById('whatsappConnectionDetail'));
    assert.equal(doc.getElementById('instagramConnectionDetail'), null);
    assert.ok(requests.includes('/api/channels/whatsapp/status'));

    const view = doc.getElementById('whatsappConnectionDetail')!;
    assert.equal(view.querySelectorAll('section[aria-labelledby]').length, 1);
    for (const removedId of [
      'manualWaDetails',
      'waNumberScenario',
      'esPinInput',
      'btnRunWaDiagnose',
      'btnSubscribeWebhook',
      'waDiagnosticsResults',
      'settingsWaTopPill',
    ]) {
      assert.equal(doc.getElementById(removedId), null, removedId);
    }
    assert.doesNotMatch(
      view.textContent!,
      /Conexão manual|Dados técnicos|Cobrança da Meta|Está tudo funcionando|Verificar conexão|Qual número você vai usar/i,
    );

    const statusEl = doc.getElementById('settingsWhatsappStatus')!;
    const noticeEl = doc.getElementById('settingsWhatsappNotice')!;
    const connectBtn = doc.getElementById('btnLaunchEmbeddedSignup') as HTMLButtonElement;
    const disconnectBtn = doc.getElementById('btnDisconnectWhatsapp') as HTMLButtonElement;
    assert.equal(statusEl.textContent, 'Desconectado');
    assert.equal(connectBtn.hidden, false);
    assert.equal(disconnectBtn.hidden, true);

    const baseWa = {
      configured: true,
      health_status: 'connected',
      display_phone_number: '+55 11 98765-4321',
      verified_name: 'Negócio A',
      embedded_signup: {
        enabled: true,
        app_id: 'app1',
        config_id: 'cfg1',
        graph_version: 'v26.0',
        missing_env: [],
      },
    };
    window.fetch = (async () =>
      window.Response.json({
        whatsapp: baseWa,
        canManageWorkspace: true,
        canConnectOAuth: true,
      })) as any;
    await panelModule(window, 'channels/whatsapp-connect').loadBusinessSettingsView();
    assert.equal(statusEl.textContent, 'Conectado · +55 11 98765-4321 · Negócio A');
    assert.equal(connectBtn.hidden, true);
    assert.equal(disconnectBtn.hidden, false);

    window.fetch = (async () =>
      window.Response.json({
        whatsapp: { ...baseWa, health_status: 'error' },
        canManageWorkspace: true,
        canConnectOAuth: true,
      })) as any;
    await panelModule(window, 'channels/whatsapp-connect').loadBusinessSettingsView();
    assert.equal(statusEl.textContent, 'Reconexão necessária');
    assert.equal(connectBtn.hidden, false);
    assert.equal(connectBtn.textContent, 'Reconectar WhatsApp');
    assert.equal(connectBtn.disabled, false);
    assert.equal(disconnectBtn.hidden, false);
    assert.match(noticeEl.textContent!, /Reconecte o número/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Conexão do Instagram em Preact mostra opções de login, aviso de Página e desconexão', async () => {
  const window = await dom(inboxHtml(undefined, 'ana', 'studio-ana', 'Ana'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/settings.js',
  ]);
  try {
    let connected = false;
    let disconnectCalls = 0;
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/channels/instagram/status') {
        return new Response(
          JSON.stringify({
            canConnectOAuth: true,
            instagram: connected
              ? {
                  configured: true,
                  status: 'connected',
                  username: 'studio.ana',
                  display_name: 'Studio Ana',
                  logins: ['facebook', 'instagram'],
                  linked_page: 'not_shared',
                }
              : {
                  configured: true,
                  status: 'disconnected',
                  username: null,
                  display_name: null,
                  logins: ['facebook', 'instagram'],
                  linked_page: null,
                },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === '/api/channels/instagram/disconnect' && init?.method === 'POST') {
        disconnectCalls++;
        connected = false;
        return new Response(
          JSON.stringify({
            instagram: {
              configured: true,
              status: 'disconnected',
              username: null,
              display_name: null,
              logins: ['facebook', 'instagram'],
              linked_page: null,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as any;

    const doc = window.document;
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
    const { selectNavigationTab } = panelModule(window, 'core/router');
    loadScripts(window, ['inbox/connections']);
    selectNavigationTab('conexoes/instagram');
    await window.happyDOM.whenAsyncComplete();

    assert.equal(doc.getElementById('settingsInstagramStatus')!.textContent, 'Desconectado');
    assert.equal(doc.getElementById('settingsInstagramChoice')!.hidden, false);
    assert.equal(
      (doc.getElementById('settingsInstagramConnectFacebook') as HTMLButtonElement).disabled,
      false,
    );
    assert.equal(
      (doc.getElementById('settingsInstagramConnect') as HTMLButtonElement).disabled,
      false,
    );
    assert.equal(doc.getElementById('settingsInstagramDisconnect')!.hidden, true);

    connected = true;
    selectNavigationTab('conexoes/instagram');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(
      doc.getElementById('settingsInstagramStatus')!.textContent,
      'Conectado · @studio.ana',
    );
    assert.equal(doc.getElementById('settingsInstagramChoice')!.hidden, true);
    assert.equal(doc.getElementById('settingsInstagramDisconnect')!.hidden, false);
    assert.match(
      doc.getElementById('settingsInstagramNotice')!.textContent!,
      /Nenhuma Página do Facebook foi compartilhada/,
    );

    (doc.getElementById('settingsInstagramDisconnect') as HTMLButtonElement).click();
    const confirmDialog = doc.getElementById('pazoConfirmDialog') as HTMLDialogElement;
    assert.ok(confirmDialog?.open);
    (confirmDialog.querySelector('[data-confirm-accept]') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();

    assert.equal(disconnectCalls, 1);
    assert.equal(doc.getElementById('settingsInstagramStatus')!.textContent, 'Desconectado');
    assert.equal(
      doc.getElementById('settingsInstagramNotice')!.textContent,
      'Instagram desconectado.',
    );
  } finally {
    await window.happyDOM.close();
  }
});
