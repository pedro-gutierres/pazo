import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, watchToasts } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { PLANS } from '../../src/billing/plans';
import { loadScripts, panelModule } from '../helpers/panel-scripts';

test('Dashboard has unique field IDs and preserves every view and critical action', async () => {
  const window = await dom(INBOX_HTML, ['ui', 'inbox/core', 'inbox/support']);
  try {
    const ids = [...window.document.querySelectorAll('[id]')].map((element) => element.id);
    assert.equal(
      new Set(ids).size,
      ids.length,
      'Duplicate IDs make actions target the wrong field',
    );
    for (const id of [
      'viewChat',
      'viewAgenda',
      'viewConnections',
      'supportPanel',
      'viewPlan',
      'viewAccount',
      'viewTeam',
      'viewTracking',
      'viewCrm',
      'viewFollowup',
      'viewOverview',
      'viewOffers',
      'activationRoot',
      'conversationChannel',
      'billingRoot',
      'businessSettingsRoot',
      'agendaBlocksSection',
      'agendaModalsRoot',
    ]) {
      assert.ok(window.document.getElementById(id), id);
    }
    assert.ok(window.document.querySelectorAll('[data-nav-tab]').length >= 4);
  } finally {
    await window.happyDOM.close();
  }
});

test('The actual dashboard initializes and navigates all eight pages with offline API fixtures', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), []);
  const errors: string[] = [];
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    userSlug: 'u_test',
    workspaceSlug: 'test',
  });
  // Abre direto no Atendimento: a entrada padrão (Início) tem o próprio teste.
  window.history.replaceState(null, '', '/u_test/test#atendimento');
  window.console.error = (...values: any[]) =>
    errors.push(values.map((value) => value?.stack || String(value)).join(' '));
  window.setInterval = (() => 0) as any;
  const whatsapp = {
    configured: false,
    health_status: 'unknown',
    raw_phone_number_id: 'unconfigured:test',
    phone_number_id: null,
    waba_id: null,
    has_custom_token: false,
    token_source: 'none',
    display_phone_number: null,
    verified_name: null,
    connected_at: null,
    webhook_url: 'https://unit.invalid/webhook',
    embedded_signup: {
      enabled: false,
      missing_env: ['META_APP_ID'],
      app_id: null,
      config_id: null,
      graph_version: 'v26.0',
    },
  };
  const state = (connected: boolean, accountId: number) => ({
    connected,
    ready: false,
    enabled: false,
    can_operate: false,
    can_simulate: false,
    rule: null,
    requires_catalog: false,
    account_label: '',
    connection: connected
      ? {
          channelAccountId: accountId,
          connectionVersion: 0,
          aiVersion: 0,
          attendanceId: 'default',
          profileRevision: 1,
          bindingRevision: 1,
        }
      : undefined,
    blockers: ['rule', 'business_info'],
    readiness: { training: false },
  });
  const access = {
    can_operate: false,
    can_prepare: true,
    can_read_history: true,
    setup: { has_offer: false, has_business_info: false },
    channels: { whatsapp: state(false, 1), instagram: state(true, 2) },
    // Consultivo: o Funil é a tela principal e a Agenda vem junto para marcar a reunião.
    preset_id: 'consultive_leads',
    vertical: 'consultive',
    modules: { agenda: true, crm: true, followup: false, tracking: true, health: false },
    readiness: { training: false, whatsapp: false, agenda: false },
  };
  const fixtures: Record<string, unknown> = {
    '/api/auth/me': {
      user: {
        name: 'Pessoa',
        email: 'pessoa@example.test',
        tenantId: 'test',
        canManageWorkspace: true,
        canManageBilling: true,
        workspaceRole: 'owner',
      },
      access,
    },
    '/api/onboarding': { access },
    '/api/billing': { enabled: false, has_subscription: false, plan: 'free', plans: PLANS },
    '/api/professionals': { professionals: [] },
    '/api/appointments': { appointments: [] },
    '/api/agenda/blocks': { blocks: [] },
    '/api/business/config': {
      config: {
        business_name: 'Negócio',
        hours: '',
      },
    },
    '/api/channels/whatsapp/config': {
      config: { channelAccountId: 1, typing_indicator: false, revision: null },
    },
    '/api/channels/instagram/config': {
      config: { channelAccountId: 2, typing_indicator: false, revision: null },
    },
    '/api/connections': { connections: [] },
    '/api/attendance/profiles': {
      profiles: [
        {
          id: 'default',
          name: 'Principal',
          isDefault: true,
          overrides: {},
          validOfferIds: [],
          ready: false,
          boundAccounts: [],
          reach: { connectedCount: 0, enabledCount: 0 },
          revision: 1,
          allowCatalogActions: false,
          ruleId: null,
        },
      ],
    },
    '/api/rules': { rules: [] },
    '/api/business/profile': {
      business: { id: 'test', name: 'Negócio' },
      whatsapp,
      canManageWorkspace: true,
    },
    '/api/channels/whatsapp/conversations': { conversations: [] },
    '/api/channels/whatsapp/status': { whatsapp, canManageWorkspace: true },
    '/api/channels/instagram/status': {
      instagram: { configured: false, status: 'disconnected' },
    },
    '/api/workspace/webhooks': { webhooks: [] },
    '/api/time': { server_time: Date.now() },
    '/api/workspaces': { workspaces: [], userSlug: 'u_test' },
    '/api/support': {
      threadId: null,
      messages: [],
      ticket: null,
      hours: { open: false, nextOpening: null },
    },
  };
  const requests: string[] = [];
  const activations: unknown[] = [];
  const simulatedChannels: string[] = [];
  let staleActivation = false;
  window.fetch = (async (input: any, options?: RequestInit) => {
    const path = String(input).split('?')[0];
    requests.push(path);
    if (path === '/api/auth/me')
      assert.equal(new window.Headers(options?.headers as any).get('X-Workspace-Slug'), 'test');
    if (path === '/api/workspace/operational') {
      if (!options?.body) {
        const accountId = Number(
          new URL(String(input), window.location.origin).searchParams.get('channelAccountId'),
        );
        const channel = accountId === 2 ? 'instagram' : 'whatsapp';
        const conn = access.channels[channel].connection;
        return window.Response.json({
          channelAccountId: accountId,
          channel,
          connectionVersion: conn?.connectionVersion ?? 0,
          aiVersion: conn?.aiVersion ?? 0,
          profile: { id: conn?.attendanceId ?? 'default', revision: conn?.profileRevision ?? 1 },
          access,
          review: { channel, channelAccountId: accountId, id: channel + '-review' },
        });
      }
      const update = JSON.parse(String(options.body));
      activations.push(update);
      const channelName = update.channelAccountId === 2 ? 'instagram' : 'whatsapp';
      const channel = access.channels[channelName];
      if (staleActivation) {
        Object.assign(channel, {
          connected: false,
          ready: false,
          blockers: ['instagram_connection'],
        });
        return window.Response.json({ access }, { status: 409 });
      }
      channel.enabled = channel.can_operate = update.enabled;
      access.can_operate = access.channels.whatsapp.enabled || access.channels.instagram.enabled;
      return window.Response.json({ access });
    }
    if (path === '/api/attendance/simulation') {
      simulatedChannels.push(JSON.parse(String(options?.body)).channel);
      return window.Response.json({ reply: 'Vou encaminhar seu pedido.', action: 'handoff' });
    }
    assert.ok(path in fixtures, 'Unexpected request: ' + path);
    return new window.Response(JSON.stringify(fixtures[path]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as any;
  try {
    const scripts = [
      'ui',
      'inbox/billing',
      'inbox/onboarding',
      'inbox/core',
      'inbox/chat',
      'inbox/professionals',
      'inbox/agenda',
      'inbox/business',
      'inbox/settings',
      'inbox/connections',
      'inbox/support',
      'inbox/simulation',
    ];
    loadScripts(window, scripts);
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.title, 'Atendimento | Pazo');
    assert.equal(window.document.querySelector('h1')?.textContent, 'Atendimento');
    assert.equal(
      window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
      'atendimento',
    );
    const doc = window.document;
    assert.ok(requests.includes('/api/attendance/profiles'));
    assert.ok(requests.includes('/api/connections'));
    assert.ok(doc.getElementById('attendanceProfilesBar'));
    const home = doc.getElementById('viewAttendance')!;
    const simulator = doc.getElementById('attendanceSimulation')!;
    const form = doc.getElementById('simulationForm')!;
    const notice = doc.getElementById('simulationNotice')!;
    const whatsappCard = doc.getElementById('whatsappRuleCard')!;
    assert.equal(doc.getElementById('whatsappChatHeading')!.textContent, 'Atendimento no WhatsApp');
    assert.equal(
      doc.getElementById('instagramChatHeading')!.textContent,
      'Atendimento no Instagram Direct',
    );
    assert.doesNotMatch(
      doc.getElementById('instagramRuleCard')!.textContent!,
      /Atendimento no chat|Mensagens do Instagram Direct/,
    );
    assert.doesNotMatch(whatsappCard.textContent!, /Mensagens do WhatsApp|O funil orienta a IA/);
    assert.equal(doc.getElementById('saveRuleBinding')!.closest('.pz-save-bar'), null);
    assert.equal(doc.getElementById('saveRuleBinding-instagram')!.closest('.pz-save-bar'), null);
    for (const [channel, suffix] of [
      ['whatsapp', ''],
      ['instagram', '-instagram'],
    ]) {
      const panel = doc.getElementById(`${channel}RuleCard`)!;
      assert.equal(panel.querySelectorAll(':scope > section').length, 1);
      assert.doesNotMatch(panel.textContent!, /Novos clientes|Como a IA atende clientes antigos/);
      assert.equal(
        doc.getElementById(`ruleBindingForm${suffix}`)!.closest('section'),
        doc.getElementById(`${channel}ChatHeading`)!.closest('section'),
      );
      const funnelLabel = panel.querySelector(`label[for="channelRule${suffix}"]`)!;
      assert.equal(funnelLabel.textContent, 'Regra do canal');
      assert.equal(
        panel.querySelector(`label[for="channelRule${suffix}"] + [data-pazo-help]`),
        null,
      );
      const catalogLabel = doc.getElementById(`allowCatalogActions${suffix}`)!.closest('label')!;
      assert.equal(
        catalogLabel.textContent?.trim(),
        'Permitir que a IA também venda ou agende itens do catálogo que não estão nesta regra',
      );
      assert.match(
        catalogLabel.nextElementSibling?.getAttribute('data-pazo-help') ?? '',
        /Marcado:.*Desmarcado:/s,
      );
      assert.equal(doc.getElementById(`catalogActionsHint${suffix}`), null);
    }
    assert.ok(home.contains(simulator));
    assert.ok(home.contains(doc.getElementById('automaticServiceCard')));
    // Sem regras salvas, o simulador da lista fica escondido.
    assert.equal(simulator.hidden, true);
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([
      { id: 'r1', name: 'Agendar' } as any,
    ]);
    assert.equal(simulator.hidden, false);
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([]);
    assert.equal(simulator.hidden, true);
    assert.equal(form.hidden, false);
    assert.equal(doc.getElementById('simulationMessages')!.hidden, false);
    assert.equal((doc.getElementById('simulationInput') as HTMLInputElement).disabled, true);
    assert.equal(form.getAttribute('aria-label'), 'Selecione uma regra para começar.');
    assert.equal(notice.hidden, true);
    assert.equal(
      doc.querySelector(
        '#attendanceSetup, [data-simulate-linked-funnel], [data-chat-nav="simulation"]',
      ),
      null,
    );
    assert.deepEqual(simulatedChannels, []);
    assert.doesNotMatch(
      home.textContent,
      /Abrir conversas do WhatsApp|Módulos e Recursos|Acesse e gerencie as configurações do seu negócio|WhatsApp Oficial|Dados do negócio|Agenda e profissionais|Preparar Agenda/,
    );
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent, 'Com pendências');
    for (const channel of ['whatsapp', 'instagram']) {
      const actions = doc.getElementById(channel + 'ReadinessActions')!;
      assert.doesNotMatch(actions.textContent, /Selecionar a regra do canal/);
      assert.match(actions.textContent, /Configurações.*Abrir Configurações/s);
      const funnelRow = Array.from(actions.querySelectorAll('tr')).find(
        (row) => row.querySelector('th')?.textContent === 'Regra do canal',
      )!;
      assert.match(funnelRow.textContent!, /Pendente/);
      assert.match(
        funnelRow.querySelector('button')!.textContent!,
        /Escolher a regra abaixo|Criar uma regra/,
      );
    }
    assert.ok(doc.querySelector('#whatsappRuleCard #channelRule'));
    assert.ok(doc.querySelector('#instagramRuleCard #channelRule-instagram'));
    const statusTrigger = doc.getElementById('connectionStatusTrigger')!;
    const notificationsTrigger = doc.getElementById('notificationsTrigger')!;
    assert.ok(!doc.querySelector('#menuWhatsappStatusDot, #menuInstagramStatusDot'));
    assert.equal(doc.getElementById('connectionStatusNeutral')!.hidden, true);
    assert.ok(!requests.some((path) => path.endsWith('/status')));
    statusTrigger.click();
    assert.equal(statusTrigger.getAttribute('aria-expanded'), 'true');
    assert.ok(
      doc.querySelector('[data-connection-channel="whatsapp"] [data-state="disconnected"]'),
    );
    assert.ok(doc.querySelector('[data-connection-channel="instagram"] [data-state="connected"]'));
    notificationsTrigger.click();
    assert.equal(doc.getElementById('connectionStatusPopover')!.hidden, true);
    assert.equal(doc.getElementById('notificationsPopover')!.hidden, false);
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(doc.getElementById('notificationsPopover')!.hidden, true);
    assert.equal(doc.activeElement, notificationsTrigger);
    const destinations: string[] = [];
    window.location.assign = (url: string) => {
      destinations.push(url);
    };
    const launcher = doc.getElementById('supportOpenButton')!;
    launcher.click();
    await window.happyDOM.whenAsyncComplete();
    const draft = doc.getElementById('supportMessageInput') as HTMLInputElement;
    draft.value = 'Rascunho';
    assert.equal(doc.activeElement?.id, 'supportPanelTitle');
    assert.equal(window.sessionStorage.getItem('pazo_support_open:u_test'), '1');
    assert.equal(
      window.document.getElementById('sidebarBackToBusinesses')!.getAttribute('href'),
      '/u_test/dashboard',
    );
    panelModule(window, 'core/router').selectNavigationTab('overview');
    assert.deepEqual(destinations, ['/u_test/dashboard']);
    const expectedTab = (page: string) =>
      ({
        chat: 'conversas',
        painel: 'atendimento',
        regras: 'atendimento',
        ativacao: 'atendimento',
        settings: 'conexoes',
      })[page] || page;
    // Plano e Conta moram na Conta: dentro do negócio, levam para lá.
    for (const page of ['plan', 'account'])
      panelModule(window, 'core/router').selectNavigationTab(page);
    assert.deepEqual(destinations.slice(-2), [
      '/u_test/dashboard#plan',
      '/u_test/dashboard#account',
    ]);
    for (const page of ['painel', 'regras', 'ativacao', 'settings', 'agenda', 'chat']) {
      panelModule(window, 'core/router').selectNavigationTab(page);
      await window.happyDOM.whenAsyncComplete();
      assert.equal(
        window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
        expectedTab(page),
      );
    }
    assert.ok(doc.body.classList.contains('pz-support-open'));
    assert.equal(draft.value, 'Rascunho');
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(doc.body.classList.contains('pz-support-open'));
    doc.getElementById('supportCloseButton')!.click();
    assert.ok(!doc.body.classList.contains('pz-support-open'));
    assert.ok(doc.getElementById('supportPanel')!.hasAttribute('inert'));
    assert.equal(doc.activeElement, launcher);
    assert.equal(window.sessionStorage.getItem('pazo_support_open:u_test'), null);
    assert.ok(window.document.getElementById('conversationList'));
    assert.equal(window.document.getElementById('selectedMenuLabel')!.textContent, 'Conversas');
    panelModule(window, 'core/navigation').toggleVerticalMenu({ stopPropagation() {} });
    assert.equal(
      window.document.getElementById('verticalMenuTrigger')!.getAttribute('aria-expanded'),
      'true',
    );
    window.document.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(
      window.document.getElementById('verticalMenuTrigger')!.getAttribute('aria-expanded'),
      'false',
    );
    assert.equal(
      (window.document.getElementById('btnLaunchEmbeddedSignup') as any).disabled,
      true,
      'Missing Meta configuration must keep guided connection disabled',
    );
    for (const tab of ['painel', 'regras', 'ativacao', 'settings', 'agenda', 'chat']) {
      window.history.replaceState(null, '', '#' + tab);
      await panelModule(window, 'core/session').init();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(
        window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
        expectedTab(tab),
      );
    }
    window.history.replaceState(null, '', '#config');
    await panelModule(window, 'core/session').init();
    assert.equal(window.location.hash, '#config');
    assert.equal(
      window.document.getElementById('selectedMenuLabel')!.textContent,
      'Página indisponível',
    );
    for (const hash of ['#invalid', '#constructor', '#toString', '#support']) {
      window.history.replaceState(null, '', hash);
      await panelModule(window, 'core/session').init();
      await window.happyDOM.whenAsyncComplete();
      // Endereço desconhecido leva quem cuida do negócio ao Início.
      assert.equal(window.document.getElementById('selectedMenuLabel')!.textContent, 'Início');
    }
    window.history.replaceState(null, '', '#atendimento');
    await panelModule(window, 'core/session').init();
    await window.happyDOM.whenAsyncComplete();
    const whatsappState = access.channels.whatsapp;
    const instagram = access.channels.instagram;
    const channel = doc.querySelector<HTMLSelectElement>('#simulationChannel')!;
    const simulationInput = doc.querySelector<HTMLInputElement>('#simulationInput')!;
    assert.equal(window.location.hash, '#atendimento');
    Object.assign(whatsappState, {
      rule: { id: 'wa', name: 'Qualificar', kind: 'qualification', updated_at: '1' },
      blockers: ['business_info'],
    });
    await panelModule(window, 'onboarding/onboarding-page').loadOnboarding();
    // A tela de Regras, baixada ao abrir a aba, repassa ao simulador a lista de /api/rules:
    // a resposta passa a trazer as mesmas regras.
    fixtures['/api/rules'] = {
      rules: [
        {
          id: 'wa',
          name: 'Qualificar',
          kind: 'qualification',
          updated_at: '1',
          channels: [],
        },
        {
          id: 'ig',
          name: 'Enviar link',
          kind: 'sales',
          updated_at: '1',
          channels: [],
        },
      ],
    };
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([
      { id: 'wa', name: 'Qualificar', updated_at: '1' },
      { id: 'ig', name: 'Enviar link', updated_at: '1' },
    ]);
    const simulationRule = doc.getElementById('simulationRuleSelect') as HTMLSelectElement;
    simulationRule.value = 'wa';
    simulationRule.dispatchEvent(new window.Event('change'));
    assert.equal(form.hidden, false);
    assert.equal(simulationInput.disabled, false);
    assert.equal(form.hasAttribute('aria-label'), false);
    access.setup.has_business_info = true;
    instagram.blockers = ['rule'];
    Object.assign(whatsappState, { can_simulate: true, blockers: ['whatsapp_connection'] });
    await panelModule(window, 'onboarding/onboarding-page').loadOnboarding();
    assert.equal(form.hidden, false);
    simulationInput.value = 'Olá, quero pedir informações';
    simulationInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.match(doc.getElementById('simulationMessages')!.textContent, /Encaminhamento simulado/);
    assert.deepEqual(simulatedChannels, ['whatsapp']);
    assert.match(doc.getElementById('whatsappReadinessActions')!.textContent, /Conectar WhatsApp/);
    Object.assign(whatsappState, {
      connected: true,
      ready: true,
      blockers: [],
      account_label: '5511000000000',
      connection: {
        channelAccountId: 1,
        connectionVersion: 0,
        aiVersion: 0,
        attendanceId: 'default',
        profileRevision: 1,
        bindingRevision: 1,
      },
    });
    await panelModule(window, 'onboarding/onboarding-page').loadOnboarding();
    panelModule(window, 'core/router').selectNavigationTab('ativacao');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.getElementById('whatsappRuleCard')!.hidden, false);
    assert.equal(doc.getElementById('instagramRuleCard')!.hidden, true);
    assert.equal(doc.getElementById('whatsappOperationalButton')!.textContent, 'Ativar IA');
    const catalogHelp = doc.getElementById('allowCatalogActions')!.closest('label')!
      .nextElementSibling as HTMLButtonElement;
    assert.equal(catalogHelp.type, 'button');
    catalogHelp.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.match(
      doc.querySelector('[role="tooltip"]')?.textContent ?? '',
      /Marcado:.*Desmarcado:/s,
    );
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(doc.querySelector('[role="tooltip"]'), null);
    catalogHelp.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' }),
    );
    assert.equal(doc.querySelector('[role="tooltip"]'), null);
    catalogHelp.click();
    assert.match(
      doc.querySelector('[role="tooltip"]')?.textContent ?? '',
      /Marcado:.*Desmarcado:/s,
    );
    catalogHelp.click();
    assert.equal(doc.querySelector('[role="tooltip"]'), null);
    doc.getElementById('whatsappOperationalButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    const confirm = () =>
      doc.querySelector<HTMLButtonElement>('#pazoConfirmDialog [data-confirm-accept]')!;
    assert.equal((doc.getElementById('pazoConfirmDialog') as HTMLDialogElement).open, true);
    assert.match(
      doc.getElementById('pazoConfirmMessage')!.textContent!,
      /mensagens reais de 5511000000000/,
    );
    assert.equal(confirm().textContent, 'Ativar IA');
    assert.deepEqual(activations, []);
    confirm().click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(activations, [
      {
        channelAccountId: 1,
        enabled: true,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
        reviewId: 'whatsapp-review',
      },
    ]);
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent, 'IA ativa');

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    channel.value = 'instagram';
    channel.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    simulationRule.value = 'ig';
    simulationRule.dispatchEvent(new window.Event('change'));
    assert.equal(window.location.hash, '#atendimento');
    Object.assign(instagram, {
      rule: { id: 'ig', name: 'Enviar link', kind: 'sales', updated_at: '1' },
      can_simulate: true,
      ready: true,
      blockers: [],
      account_label: '@solar.norte',
    });
    await panelModule(window, 'onboarding/onboarding-page').loadOnboarding();
    assert.equal(doc.getElementById('simulationRule')!.textContent, 'Enviar link');
    assert.equal(form.hidden, false);
    panelModule(window, 'core/router').selectNavigationTab('ativacao');
    await window.happyDOM.whenAsyncComplete();
    doc
      .getElementById('whatsappAttendanceTab')!
      .dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal(doc.activeElement?.id, 'instagramAttendanceTab');
    assert.equal(
      doc.getElementById('instagramAttendanceTab')!.getAttribute('aria-selected'),
      'true',
    );
    assert.equal(doc.getElementById('instagramRuleCard')!.hidden, false);
    assert.equal(doc.getElementById('whatsappRuleCard')!.hidden, true);
    doc.getElementById('instagramOperationalButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(
      doc.getElementById('pazoConfirmMessage')!.textContent!,
      /mensagens reais de @solar\.norte/,
    );
    confirm().click();
    await window.happyDOM.whenAsyncComplete();
    doc.getElementById('instagramOperationalButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(activations, [
      {
        channelAccountId: 1,
        enabled: true,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
        reviewId: 'whatsapp-review',
      },
      {
        channelAccountId: 2,
        enabled: true,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
        reviewId: 'instagram-review',
      },
      {
        channelAccountId: 2,
        enabled: false,
        expectedConnectionVersion: 0,
        expectedAiVersion: 0,
      },
    ]);
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent, 'IA ativa');
    assert.equal(doc.getElementById('instagramAttendanceStatus')!.textContent, 'IA pausada');
    staleActivation = true;
    doc.getElementById('instagramOperationalButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    confirm().click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(
      doc.getElementById('instagramOperationalMessage')!.textContent!,
      /Confira as pendências atualizadas/,
    );
    assert.match(
      doc.getElementById('instagramReadinessActions')!.textContent!,
      /Conectar Instagram/,
    );
    assert.equal(
      (doc.getElementById('instagramOperationalButton') as HTMLButtonElement).disabled,
      true,
    );
    assert.deepEqual(simulatedChannels, ['whatsapp']);
    // Negócio que vende por link não tem Agenda: o menu esconde a tela.
    Object.assign(access, { preset_id: 'link_sales', vertical: 'store' });
    access.modules.agenda = false;
    panelModule(window, 'core/state').currentUser.value = {
      ...panelModule(window, 'core/state').currentUser.value,
      workspaceRole: 'admin',
      canManageBilling: false,
    };
    await panelModule(window, 'onboarding/onboarding-page').loadOnboarding();
    assert.equal(window.document.querySelector('[data-nav-tab="agenda"]'), null);
    assert.equal((window.document.querySelector('[data-nav-tab="plan"]') as any).hidden, true);
    panelModule(window, 'core/state').currentUser.value = {
      ...panelModule(window, 'core/state').currentUser.value,
      workspaceRole: 'member',
      canManageWorkspace: false,
    };
    panelModule(window, 'onboarding/onboarding-page').renderOnboarding();
    panelModule(window, 'core/router').selectNavigationTab('regras');
    assert.equal(window.document.body.dataset.view, 'chat');
    panelModule(window, 'core/router').selectNavigationTab('ativacao');
    assert.equal(window.document.body.dataset.view, 'chat');
    assert.match(window.location.hash, /^#conversas/);
    assert.equal(simulator.hidden, true);
    assert.equal(doc.querySelector<HTMLElement>('[data-nav-tab="conversas"]')!.hidden, false);
    assert.ok(
      [...doc.querySelectorAll<HTMLElement>('[data-channel-admin]')].every((group) => group.hidden),
    );
    assert.deepEqual(errors, []);
  } finally {
    await window.happyDOM.close();
  }
});

test('Falha ao carregar a conta interrompe a inicialização do painel', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const requests: string[] = [];
    const toasts: string[] = [];
    window.fetch = (async (input: any) => {
      requests.push(String(input));
      return new window.Response('<html>Erro interno</html>', { status: 500 });
    }) as any;
    loadScripts(window, [
      'ui',
      'inbox/billing',
      'inbox/onboarding',
      'inbox/core',
      'inbox/chat',
      'inbox/professionals',
      'inbox/agenda',
      'inbox/business',
      'inbox/settings',
      'inbox/connections',
      'inbox/support',
    ]);
    watchToasts(window, (message) => toasts.push(message));
    window.console.error = () => {};
    await panelModule(window, 'core/session').init();
    assert.deepEqual(requests, ['/api/auth/me']);
    assert.equal(toasts.length, 1);
    assert.ok(toasts[0].includes('Não foi possível carregar sua conta'));
  } finally {
    await window.happyDOM.close();
  }
});
