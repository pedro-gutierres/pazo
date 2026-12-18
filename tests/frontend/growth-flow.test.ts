import test from 'node:test';
import assert from 'node:assert/strict';
import { dom } from '../helpers/panel-dom';
import { INBOX_HTML } from '../../src/views/inbox';
import { panelModule } from '../helpers/panel-scripts';
import { isVisible } from '../helpers/visibility';

test('Tráfego respeita a função e o módulo, mostra cada canal e alerta para contar duas vezes', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/tracking.js']);
  try {
    // O Início só recebe quem não pode abrir a tela; o conteúdo dele tem testes próprios.
    panelModule(window, 'core/screens').registerScreen('inicio', () => {});
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'ws_test',
    });
    const nav = () => window.document.querySelector('[data-nav-tab="tracking"]') as any;
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services',
      modules: { tracking: true },
    };
    panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: false };
    panelModule(window, 'core/router').selectNavigationTab('tracking');
    assert.equal(window.document.body.dataset.view, 'inicio');
    assert.equal(nav(), null);

    panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: true };
    window.fetch = (async () =>
      window.Response.json({
        channels: {
          whatsapp: { enabled: true, status: 'needs_reconnect' },
          instagram: { enabled: false, status: 'off' },
        },
        custom_pixel: { dataset_id: '150' },
        capi_events: {
          lead_on_ad_message: true,
          qualified_on_handoff: true,
          schedule_on_appointment: false,
          purchase_manual: true,
        },
        text_rules: [],
        connections: [],
        webhooks: [],
        deliveries: [
          {
            kind: 'meta_capi',
            channel: 'instagram',
            event_name: 'LeadSubmitted',
            status: 'sent',
            created_at: '2026-11-19 15:00:00',
          },
        ],
      })) as any;
    panelModule(window, 'core/router').selectNavigationTab('tracking');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'tracking');
    assert.equal(nav()?.hidden, false);
    const field = (name: string) => window.document.querySelector('[name="' + name + '"]') as any;
    const row = (channel: string) =>
      window.document.querySelector('#trackingChannels [data-channel="' + channel + '"]')!
        .textContent;
    assert.match(row('whatsapp'), /Reconecte o WhatsApp/);
    assert.match(row('instagram'), /Desligado/);
    assert.equal(field('meta_whatsapp_enabled').checked, true);
    assert.equal(field('meta_instagram_enabled').checked, false);
    assert.equal(field('custom_dataset_id').value, '150');
    assert.equal(field('custom_token').value, '');
    assert.match(
      window.document.getElementById('trackingDeliveryList')!.textContent,
      /Instagram.*Contato novo/,
    );
    const warning = window.document.getElementById('trackingDoubleCount')!;
    assert.equal(warning.hidden, true);
    const sent: unknown[] = [];
    window.fetch = (async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return window.Response.json({
        channels: {
          whatsapp: { enabled: true, status: 'needs_reconnect' },
          instagram: { enabled: false, status: 'off' },
        },
        custom_pixel: { dataset_id: '150' },
        capi_events: {
          lead_on_ad_message: true,
          qualified_on_handoff: true,
          schedule_on_appointment: true,
          purchase_manual: true,
        },
        text_rules: [],
        connections: [],
        webhooks: [],
        deliveries: [],
        deliveries_total: 0,
      });
    }) as any;
    field('schedule_on_appointment').checked = true;
    field('schedule_on_appointment').dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(sent, [{ capi_events: { schedule_on_appointment: true } }]);
    assert.equal(warning.hidden, false);

    panelModule(window, 'core/state').currentAccess.value = {
      ...panelModule(window, 'core/state').currentAccess.value,
      modules: { tracking: false },
    };
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    assert.equal(window.document.body.dataset.view, 'inicio');
    assert.equal(nav(), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil fica acessível a quem só acompanha, e quem cuida pode ativar e desativar o Follow-up', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/crm.js',
    'public/js/inbox/followup.js',
  ]);
  try {
    // O Início só recebe quem não pode abrir a tela; o conteúdo dele tem testes próprios.
    panelModule(window, 'core/screens').registerScreen('inicio', () => {});
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'ws_test',
    });
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services',
      modules: { crm: true, followup: true },
    };
    panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: false };
    window.fetch = (async (raw: string) => {
      if (raw === '/api/onboarding')
        return window.Response.json({
          access: panelModule(window, 'core/state').currentAccess.value,
        });
      if (raw.includes('/pipeline'))
        return window.Response.json({
          stages: [{ id: 'open', name: 'Novo', color: '#64748b', kind: 'open' }],
          revision: '',
          lost_reasons: ['Preço'],
          cards: [],
          tags: [],
          totals: [],
          page_size: 50,
        });
      return window.Response.json(
        raw.endsWith('/jobs') ? { upcoming: [], recent: [] } : { steps: [], stages: [] },
      );
    }) as any;
    const nav = (tab: string) =>
      window.document.querySelector('[data-nav-tab="' + tab + '"]') as any;
    panelModule(window, 'core/router').selectNavigationTab('crm');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'crm');
    assert.match(window.document.getElementById('crmBoard')!.textContent, /Novo/);
    assert.equal(nav('crm').hidden, false);
    assert.equal(nav('followup'), null);
    assert.equal(isVisible(window.document.getElementById('crmManageStages')), false);
    panelModule(window, 'core/router').selectNavigationTab('followup');
    assert.equal(window.document.body.dataset.view, 'inicio');
    panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: true };
    panelModule(window, 'core/router').selectNavigationTab('followup');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'followup');
    assert.equal(nav('followup').hidden, false);
    window.document.getElementById('followupAddStep')!.click();
    assert.match(window.document.getElementById('followupSteps')!.textContent, /Passo 1/);
    const toggle = window.document.querySelector<HTMLInputElement>('#followupModuleToggle')!;
    toggle.checked = false;
    toggle.dispatchEvent(new window.Event('change'));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(panelModule(window, 'core/state').currentAccess.value.modules.followup, false);
    assert.equal(window.document.body.dataset.view, 'followup');
    assert.equal(window.document.getElementById('followupWorkspaceContent')!.hidden, true);
  } finally {
    await window.happyDOM.close();
  }
});
