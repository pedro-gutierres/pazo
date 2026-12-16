import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, trigger, workspaceAccess } from '../helpers/panel-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { panelModule } from '../helpers/panel-scripts';

test('Cartão vincula qualquer funil sem alterar seleção da simulação', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/business.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    const requests: any[] = [];
    const profileState = {
      id: 'default',
      name: 'Principal',
      isDefault: true,
      overrides: {},
      validOfferIds: [],
      ready: false,
      boundAccounts: [],
      reach: { connectedCount: 0, enabledCount: 0 },
      revision: 1,
      ruleId: null as string | null,
      allowCatalogActions: false,
    };
    let hasFunnels = false;
    const funnels = [
      { id: 'vender', name: 'Venda', kind: 'sales', active: true },
      { id: 'suporte', name: 'Suporte', kind: 'support', active: true },
      { id: 'inativo', name: 'Desativado', kind: 'booking', active: false },
    ];
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess({ modules: { agenda: false } });
    const whatsapp = Object.assign(workspace.channels.whatsapp, {
      can_simulate: true,
      rule: funnels[0],
    });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/onboarding') {
        whatsapp.rule = funnels.find((funnel) => funnel.id === profileState.ruleId)!;
        return window.Response.json({ access: workspace });
      }
      if (init?.method === 'PUT' && url === '/api/attendance/profiles/default/rule') {
        const body = JSON.parse(String(init.body));
        requests.push(body);
        profileState.ruleId = body.ruleId;
        profileState.allowCatalogActions = body.allowCatalogActions === true;
        profileState.revision++;
        return window.Response.json({ profile: { ...profileState } });
      }
      if (url === '/api/attendance/profiles') {
        return window.Response.json({ profiles: [{ ...profileState }] });
      }
      return window.Response.json(
        url === '/api/rules' ? { rules: hasFunnels ? funnels : [] } : { config: {} },
      );
    }) as any;
    const field = (id: string) => window.document.getElementById(id) as any;
    await panelModule(window, 'attendance/attendance-channel-form').loadRuleChannels();
    assert.equal(field('channelRule').value, '');
    assert.equal(field('whatsappSavedRule').hidden, true);
    assert.equal(field('ruleBindingHint').hidden, true);
    assert.ok(field('saveRuleBinding').disabled);
    assert.doesNotMatch(
      field('whatsappRuleCard').textContent,
      /Sem funil vinculado|Crie uma regra para usar neste canal/,
    );
    assert.equal(field('instagramSavedRule').hidden, true);
    assert.equal(field('ruleBindingHint-instagram').hidden, true);
    assert.doesNotMatch(
      field('instagramRuleCard').textContent,
      /Sem funil vinculado|Crie uma regra para usar neste canal/,
    );
    hasFunnels = true;
    profileState.ruleId = 'vender';
    await panelModule(window, 'attendance/attendance-channel-form').loadRuleChannels();
    assert.equal(field('channelRule').value, 'vender');
    assert.equal(field('allowCatalogActions').checked, false);
    const catalogHelp = field('allowCatalogActions')
      .closest('div')!
      .querySelector('[data-pazo-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(catalogHelp, /Marcado:/);
    assert.match(catalogHelp, /Desmarcado:/);
    assert.equal(field('allowCatalogActions-instagram').checked, false);
    field('allowCatalogActions').click();
    assert.equal(field('saveRuleBinding').disabled, false);
    field('ruleBindingForm').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(requests, [
      { ruleId: 'vender', allowCatalogActions: true, expectedRevision: 1 },
    ]);
    assert.equal(field('channelRule').value, 'vender');
    assert.equal(field('allowCatalogActions-instagram').checked, false);
    assert.ok(field('channelRule').querySelector('option[value=inativo]'));
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules(funnels);
    field('simulationRuleSelect').value = 'vender';
    field('simulationRuleSelect').dispatchEvent(new window.Event('change'));
    assert.equal(field('simulationInput').disabled, false);
    field('channelRule').value = 'suporte';
    field('channelRule').dispatchEvent(new window.Event('change'));
    assert.match(field('ruleBindingHint').textContent, /Salve a seleção/);
    assert.match(field('whatsappSavedRule').textContent, /Em uso: Venda · Vender produto/);
    assert.match(field('instagramSavedRule').textContent, /Em uso: Venda · Vender produto/);
    assert.equal(
      panelModule(window, 'attendance/attendance-channel-form').hasPendingRule('whatsapp'),
      true,
    );
    assert.equal(
      panelModule(window, 'attendance/attendance-channel-form').hasPendingRule('instagram'),
      false,
    );
    assert.equal(field('simulationInput').disabled, false);
    assert.equal(field('simulationRule').textContent, 'Venda');
    field('ruleBindingForm').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(requests, [
      { ruleId: 'vender', allowCatalogActions: true, expectedRevision: 1 },
      { ruleId: 'suporte', allowCatalogActions: true, expectedRevision: 2 },
    ]);
    assert.equal(field('allowCatalogActions').checked, true);
    assert.equal(field('whatsappSavedRule').hidden, false);
    assert.match(field('whatsappSavedRule').textContent, /Em uso: Suporte · Prestar suporte geral/);
    assert.match(field('instagramSavedRule').textContent, /Em uso: Venda · Vender produto/);
    assert.equal(field('simulationInput').disabled, false);
    assert.equal(field('simulationRule').textContent, 'Venda');
  } finally {
    await window.happyDOM.close();
  }
});

test('Editar funil vinculado retorna ao canal de origem', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/business.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const state = { enabled: false, ready: false, connected: false, blockers: ['rule'] };
    const workspace = workspaceAccess({
      channels: {
        whatsapp: { ...workspaceAccess().channels.whatsapp, ...state },
        instagram: { ...workspaceAccess().channels.instagram, ...state },
      },
    });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    let savedName: string;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
      const rule = {
        id: 'f1',
        name: 'Regra',
        kind: 'booking',
        updated_at: '1',
        channels: [],
        steps: { service_ids: ['avaliacao'] },
      };
      if (init?.method === 'PATCH') {
        savedName = JSON.parse(String(init.body)).name;
        return window.Response.json({ rule: { ...rule, name: savedName } });
      }
      if (path === '/api/catalog')
        return window.Response.json({
          items: [
            {
              id: 'avaliacao',
              name: 'Avaliação',
              kind: 'service',
              pricing: 'free',
              duration: '30 min',
              eligible: true,
            },
          ],
        });
      if (path === '/api/attendance/profiles') {
        return window.Response.json({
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
              ruleId: 'f1',
            },
          ],
        });
      }
      if (path === '/api/rules') return window.Response.json({ rules: [rule] });
      if (path === '/api/rules/f1') return window.Response.json({ rule });
      return window.Response.json({ config: {} });
    }) as any;
    for (const channel of ['whatsapp', 'instagram']) {
      panelModule(window, 'core/router').selectNavigationTab('atendimento', {
        returnChannel: channel,
      });
      await window.happyDOM.whenAsyncComplete();
      const suffix = channel === 'instagram' ? '-instagram' : '';
      window.document
        .querySelector<HTMLButtonElement>('#ruleBindingForm' + suffix + ' [data-edit-linked-rule]')!
        .click();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.document.body.dataset.view, 'atendimento');
      assert.equal(window.document.getElementById('ruleEditor')!.hidden, false);
      assert.equal(window.document.getElementById('ruleObjectiveForm')!.hidden, true);
      assert.equal(window.document.getElementById('ruleEditorHeading')!.textContent, 'Regra');
      (window.document.getElementById('cancelRuleDetails') as HTMLButtonElement).click();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.document.body.dataset.view, 'atendimento');
      assert.equal(window.document.getElementById(channel + 'RuleCard')!.hidden, false);
      // O <select> da regra é trocado pelo controle do painel (ui.ts): o foco vai ao botão dele.
      assert.equal(window.document.activeElement, trigger(window, 'channelRule' + suffix));
    }
    window.document
      .querySelector<HTMLButtonElement>('#ruleBindingForm-instagram [data-edit-linked-rule]')!
      .click();
    await window.happyDOM.whenAsyncComplete();
    window.document.querySelector<HTMLInputElement>('#ruleConfig [name="name"]')!.value =
      'Consulta inicial';
    (window.document.getElementById('saveRule') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(savedName, 'Consulta inicial');
    assert.equal(window.document.body.dataset.view, 'atendimento');
    assert.equal(window.document.activeElement, trigger(window, 'channelRule-instagram'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Cartão salva o vínculo do Instagram sem recarregar os dados editados do negócio', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/business.js']);
  try {
    const workspace = workspaceAccess({ modules: { agenda: false } });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    const calls: string[] = [];
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/onboarding') return window.Response.json({ access: workspace });
      calls.push(url);
      if (init?.method === 'PUT' && url === '/api/attendance/profiles/default/rule') {
        const body = JSON.parse(String(init.body));
        assert.deepEqual(body, {
          ruleId: 'ig',
          allowCatalogActions: false,
          expectedRevision: 1,
        });
        return window.Response.json({
          profile: {
            id: 'default',
            name: 'Principal',
            isDefault: true,
            overrides: {},
            validOfferIds: [],
            ready: false,
            boundAccounts: [],
            reach: { connectedCount: 0, enabledCount: 0 },
            revision: 2,
            allowCatalogActions: false,
            ruleId: 'ig',
          },
        });
      }
      if (url === '/api/attendance/profiles') {
        return window.Response.json({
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
        });
      }
      if (url === '/api/business/config')
        return window.Response.json({ config: { business_name: 'Negócio' } });
      if (url === '/api/rules')
        return window.Response.json({
          rules: [{ id: 'ig', name: 'Instagram', kind: 'sales', active: true }],
        });
      return window.Response.json({ config: {} });
    }) as any;
    await panelModule(window, 'business/business-page').loadBusinessConfig();
    const field = (id: string) => window.document.getElementById(id) as any;
    field('wsEditName').value = 'Edição em andamento';
    field('wsEditName').dispatchEvent(new window.Event('input', { bubbles: true }));
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/router').selectNavigationTab('atendimento');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'atendimento');
    assert.equal(window.document.getElementById('studioChannel'), null);
    assert.equal(field('wsEditName').value, 'Edição em andamento');
    field('channelRule-instagram').value = 'ig';
    field('channelRule-instagram').dispatchEvent(new window.Event('change'));
    field('ruleBindingForm-instagram').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls.filter((url) => url === '/api/business/config').length, 1);
    assert.equal(calls.filter((url) => url === '/api/attendance/profiles/default/rule').length, 1);
  } finally {
    await window.happyDOM.close();
  }
});
