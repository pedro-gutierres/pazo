import { groupSupportHistory } from '../../src/client/support-history';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Window } from 'happy-dom';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
import { INBOX_BLOCKS_VIEW_HTML } from '../../src/views/inbox/blocks-view';
import { REGISTER_HTML } from '../../src/views/register';
import { LOGIN_HTML } from '../../src/views/login';
import { LANDING_HTML } from '../../src/views/landing';
import { ADMIN_HTML } from '../../src/views/admin';
import {
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  escapeHtml,
  safeJsonForScript,
} from '../../src/shared/http';
import { html as safeHtml, raw as rawHtml, renderHtml } from '../../src/client/html';
import { workspaceSettingsMissing } from '../../src/shared/business-rules';
import { ruleObjectiveSummary } from '../../src/rules/contract';
import type { Env } from '../../src/shared/types';
import { PLANS } from '../../src/billing/plans';
import { handoffRule, serviceRule, salesRule, triageRule } from '../helpers/rule-fixtures';

// DOM-only tests: no browser, network, external scripts, screenshots or layout rendering.
async function dom(html: string, scripts: string[] = ['public/js/ui.js']) {
  const window = new Window({
    url: 'https://unit.invalid',
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      enableImageFileLoading: false,
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
    },
  });
  window.fetch = (async () => {
    throw new Error('Network is disabled in frontend unit tests');
  }) as any;
  window.document.write(
    html
      .replace(/<script\b(?![^>]*type=["']application\/json["'])[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<link\b[^>]*>/gi, ''),
  );
  // The emulator has no layout. Fixed rectangles test popup logic, not visual appearance.
  window.HTMLElement.prototype.getClientRects = () => [new window.DOMRect(30, 30, 220, 40)] as any;
  window.HTMLElement.prototype.getBoundingClientRect = () => new window.DOMRect(30, 30, 220, 40);
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.eval(fs.readFileSync('public/js/inbox/data.js', 'utf8'));
  for (const script of scripts) window.eval(fs.readFileSync(script, 'utf8'));
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await window.happyDOM.whenAsyncComplete();
  return window;
}
const source = 'public/js/ui.js';
function trigger(window: Window, id: string) {
  return window.document.querySelector(`[data-for="${id}"] .pazo-control-trigger`) as any;
}

test('Os fluxos do Pazo não usam pop-ups nativos de confirmação, alerta ou validação', () => {
  const forbidden = /(?:^|[^\w.$])(?:window\.)?(?:confirm|alert|prompt)\s*\(|\breportValidity\s*\(/;
  for (const directory of ['src/client', 'src/views', 'src/routes']) {
    for (const file of fs
      .readdirSync(directory, { recursive: true })
      .filter((name) => name.endsWith('.ts'))) {
      const path = directory + '/' + file;
      assert.doesNotMatch(fs.readFileSync(path, 'utf8'), forbidden, path);
    }
  }
});

test('Desativa preenchimento automático em formulários e campos avulsos ou inseridos depois', async () => {
  const window = await dom(`<form autocomplete="on">
    <input id="email" type="email" autocomplete="email">
    <input id="password" type="password" autocomplete="current-password">
  </form><input id="search" type="search"><input id="day" type="date">`);
  try {
    const { document } = window;
    assert.equal(document.querySelector('form')!.getAttribute('autocomplete'), 'off');
    for (const id of ['email', 'password', 'search', 'day'])
      assert.equal(document.getElementById(id)!.getAttribute('autocomplete'), 'off');
    const field = document.createElement('textarea');
    document.querySelector('form')!.append(field);
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field.getAttribute('autocomplete'), 'off');
  } finally {
    await window.happyDOM.close();
  }
});

test('Valida somente campos ativos e associa cada aviso ao controle visível', async () => {
  const window = await dom(`<form id="sample">
    <div><label for="email">E-mail</label><input id="email" type="email" required aria-describedby="emailHint"><small id="emailHint">Use o e-mail de acesso.</small></div>
    <label class="pazo-field">Data<input id="day" type="date" required></label>
    <fieldset data-pazo-field-group><legend>Objetivo</legend>
      <label><input id="goal" name="goal" type="radio" value="a" required>Opção A</label>
      <label><input name="goal" type="radio" value="b" required>Opção B</label>
    </fieldset>
    <div hidden><input id="future" required></div>
    <button type="submit">Salvar</button>
  </form>`);
  try {
    const { document } = window;
    const form = document.getElementById('sample') as any;
    const email = document.getElementById('email') as any;
    const day = document.getElementById('day') as any;
    const dateTrigger = trigger(window, 'day');
    let validSubmissions = 0;
    form.addEventListener('submit', (event: Event) => {
      event.preventDefault();
      validSubmissions++;
    });
    email.value = 'inválido';
    const edit = (input: any) => input.dispatchEvent(new window.Event('input', { bubbles: true }));
    edit(email);
    assert.equal(document.querySelector('.pazo-field-error'), null);
    assert.equal(form.noValidate, true);
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(validSubmissions, 0);
    assert.equal(document.activeElement, email);
    assert.deepEqual(
      [...form.querySelectorAll('.pazo-field-error')].map((node) => node.textContent),
      ['Informe um e-mail válido.', 'Selecione uma data.', 'Selecione uma opção.'],
    );
    assert.equal(dateTrigger.getAttribute('aria-invalid'), 'true');
    assert.equal(
      dateTrigger.parentElement.nextElementSibling.id,
      dateTrigger.getAttribute('aria-describedby'),
    );
    assert.equal(email.nextElementSibling.textContent, 'Informe um e-mail válido.');
    assert.ok(email.getAttribute('aria-describedby').split(' ').includes('emailHint'));
    assert.equal(document.getElementById('future')!.hasAttribute('aria-invalid'), false);
    email.value = 'pessoa@example.test';
    edit(email);
    assert.equal(email.getAttribute('aria-describedby'), 'emailHint');
    assert.equal(email.hasAttribute('aria-invalid'), false);
    day.value = '2030-02-01';
    edit(day);
    const goal = document.getElementById('goal') as any;
    goal.checked = true;
    edit(goal);
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(validSubmissions, 1);
    assert.equal(form.querySelector('.pazo-field-error'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('A confirmação do Pazo cancela sem executar e protege a ação durante o envio', async () => {
  const window = await dom('<button id="action">Excluir</button>');
  try {
    const { document } = window;
    const opener = document.getElementById('action')!;
    opener.focus();
    const options = { title: 'Excluir item?', action: 'Excluir', danger: true, opener };
    let requests = 0;
    let release: () => void;
    const request = new Promise<void>((resolve) => {
      release = resolve;
    });
    const send = async () => {
      requests++;
      await request;
    };
    const cancel = window.pazoUI.runConfirmedAction(options, send);
    const dialog = document.getElementById('pazoConfirmDialog')!;
    assert.equal(document.activeElement?.textContent, 'Cancelar');
    dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }));
    await cancel;
    await window.happyDOM.whenAsyncComplete();
    assert.equal(requests, 0);
    assert.equal(document.activeElement, opener);
    const confirm = window.pazoUI.runConfirmedAction(options, send);
    dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await window.pazoUI.runConfirmedAction(options, send);
    assert.equal(requests, 1);
    release();
    await confirm;
  } finally {
    await window.happyDOM.close();
  }
});

test('Dropdown changes the native value and emits the existing change event once', async () => {
  const window = await dom(
    '<label for="choice">Profissional</label><select id="choice"><option value="a">Ana</option><option value="b">Bia</option><option value="c" disabled>Indisponível</option></select>',
  );
  try {
    let changes = 0;
    const select = window.document.getElementById('choice') as any;
    select.addEventListener('change', () => changes++);
    trigger(window, 'choice').click();
    const items = window.document.querySelectorAll('.pazo-option') as any;
    assert.equal(items.length, 3);
    assert.equal(items[2].disabled, true);
    items[1].click();
    assert.equal(select.value, 'b');
    assert.equal(changes, 1);
    assert.equal(trigger(window, 'choice').textContent, 'Bia');
    assert.equal(window.document.querySelector('.pazo-popover'), null);
  } finally {
    await window.happyDOM.close();
  }
});
test('Dynamic dropdowns reflect loaded options, programmatic selection and disabled state', async () => {
  const window = await dom('<label for="choice">Profissional</label><select id="choice"></select>');
  try {
    const select = window.document.getElementById('choice') as any;
    select.innerHTML = '<option value="a">Ana</option><option value="b">Bia</option>';
    select.value = 'b';
    select.disabled = true;
    await window.happyDOM.whenAsyncComplete();
    assert.equal(trigger(window, 'choice').textContent, 'Bia');
    assert.equal(trigger(window, 'choice').disabled, true);
    assert.equal(window.document.querySelectorAll('[data-for=choice]').length, 1);
    select.disabled = false;
    window.pazoUI.refresh();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(trigger(window, 'choice').disabled, false);
  } finally {
    await window.happyDOM.close();
  }
});
test('Long option lists can be searched without changing the saved value', async () => {
  const window = await dom(
    '<select id="choice">' +
      Array.from(
        { length: 10 },
        (_, index) => `<option value="${index}">Serviço ${index}</option>`,
      ).join('') +
      '</select>',
  );
  try {
    trigger(window, 'choice').click();
    const search = window.document.querySelector('.pazo-popover-search') as any;
    search.value = 'servico 8';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(window.document.querySelectorAll('.pazo-option').length, 1);
    assert.equal((window.document.getElementById('choice') as any).value, '0');
    (window.document.querySelector('.pazo-option') as any).click();
    assert.equal((window.document.getElementById('choice') as any).value, '8');
  } finally {
    await window.happyDOM.close();
  }
});
test('Escape closes the selector and restores focus; required input focuses its visible control', async () => {
  const window = await dom(
    '<form><label for="choice">Área</label><select id="choice" required><option value="">Selecione</option><option value="a">Odontologia</option></select></form>',
  );
  try {
    trigger(window, 'choice').click();
    window.document.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(window.document.querySelector('.pazo-popover'), null);
    assert.equal(window.document.activeElement, trigger(window, 'choice'));
    (window.document.getElementById('choice') as any).dispatchEvent(
      new window.Event('invalid', { cancelable: true }),
    );
    assert.equal(trigger(window, 'choice').getAttribute('aria-invalid'), 'true');
  } finally {
    await window.happyDOM.close();
  }
});
test('Calendar preserves ISO dates and supports leap days and limits', async () => {
  const window = await dom(
    '<label for="day">Dia</label><input id="day" type="date" value="2032-02-10" min="2032-02-05" max="2032-02-29">',
  );
  try {
    trigger(window, 'day').click();
    assert.equal((window.document.querySelector('[data-date="2032-02-04"]') as any).disabled, true);
    (window.document.querySelector('[data-date="2032-02-29"]') as any).click();
    assert.equal((window.document.getElementById('day') as any).value, '2032-02-29');
    assert.ok(trigger(window, 'day').textContent.includes('29'));
  } finally {
    await window.happyDOM.close();
  }
});
test('Keyboard navigation crosses calendar months correctly', async () => {
  const window = await dom('<input id="day" type="date" value="2030-01-31">');
  try {
    trigger(window, 'day').click();
    const day = window.document.querySelector('[data-date="2030-01-31"]') as any;
    day.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    assert.equal((window.document.activeElement as any).dataset.date, '2030-02-01');
    (window.document.activeElement as any).click();
    assert.equal((window.document.getElementById('day') as any).value, '2030-02-01');
  } finally {
    await window.happyDOM.close();
  }
});
test('Time picker accepts exact minutes without rounding and rejects invalid hours', async () => {
  const window = await dom(
    '<label for="hour">Das</label><input id="hour" type="time" value="09:07" required>',
  );
  try {
    trigger(window, 'hour').click();
    const exact = window.document.querySelector('.pazo-time-exact') as any;
    exact.value = '25:00';
    const apply = [...window.document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Usar horário',
    ) as any;
    apply.click();
    assert.equal((window.document.getElementById('hour') as any).value, '09:07');
    assert.ok(window.document.querySelector('.pazo-error')!.textContent);
    exact.value = '14:37';
    apply.click();
    assert.equal((window.document.getElementById('hour') as any).value, '14:37');
  } finally {
    await window.happyDOM.close();
  }
});
test('Block editor keeps day/time values and validates overnight periods', async () => {
  const window = await dom(INBOX_BLOCKS_VIEW_HTML, [source, 'public/js/inbox/onboarding.js']);
  try {
    const field = (id: string) => window.document.getElementById(id) as unknown as HTMLInputElement;
    field('blockDate').value = '2030-01-01';
    field('blockStartTime').value = '23:30';
    field('blockEndTime').value = '00:30';
    assert.equal(window.syncBlockPeriod(), false);
    field('blockMultipleDays').checked = true;
    assert.equal(window.syncBlockPeriod(), false);
    assert.equal(field('blockEndTime').disabled, true);
    assert.equal(field('blockEndDate').value, '2030-01-02');
    assert.equal(field('blockEndDayTime').required, true);
    field('blockEndDayTime').value = '00:45';
    assert.equal(window.syncBlockPeriod(), true);
    assert.equal(field('blockStart').value, '2030-01-01T23:30');
    assert.equal(field('blockEnd').value, '2030-01-02T00:45');
    field('blockMultipleDays').checked = false;
    field('blockEndTime').value = '23:50';
    assert.equal(window.syncBlockPeriod(), true);
    assert.equal(field('blockEnd').value, '2030-01-01T23:50');
    assert.equal(field('blockEndDayTime').disabled, true);
    assert.equal(window.document.getElementById('occupationCsv'), null);
  } finally {
    await window.happyDOM.close();
  }
});
test('Dashboard has unique field IDs and preserves every view and critical action', async () => {
  const window = await dom(INBOX_HTML);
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
      'viewSettings',
      'supportPanel',
      'viewPlan',
      'viewAccount',
      'viewTeam',
      'viewTracking',
      'viewCrm',
      'viewFollowup',
      'viewOverview',
      'viewOffers',
      'whatsappAttendanceStatus',
      'instagramAttendanceStatus',
      'whatsappOperationalButton',
      'instagramOperationalButton',
      'conversationChannel',
      'plano',
      'checkout-free',
      'checkout-pro',
      'checkout-ultra',
      'billingPortal',
      'billingUpdatePaymentMethod',
      'billingCheckoutModal',
      'billingPaymentMethodModal',
      'wsEditName',
      'wsStepHealth',
      'wsStepTeam',
      'wsStepService',
      'wsStepPhysicalAddress',
      'wsStepHours',
      'blockStart',
      'blockEnd',
      'appDate',
    ]) {
      assert.ok(window.document.getElementById(id), id);
    }
    assert.equal(window.document.querySelectorAll('[data-nav-tab]').length, 15);
  } finally {
    await window.happyDOM.close();
  }
});

test('A conexão do WhatsApp usa um botão único e encaminha a sessão v5 ao Pazo', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/settings.js']);
  try {
    let launch: any;
    let submitted: any;
    window.applyCommercialLocks = () => {};
    window.showToast = () => {};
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
    await window.loadClinicSettingsView();
    assert.equal(window.document.querySelectorAll('#btnLaunchEmbeddedSignup').length, 1);
    assert.equal(
      window.document.getElementById('btnLaunchEmbeddedSignup')!.textContent,
      'Conectar WhatsApp',
    );
    await window.launchMetaEmbeddedSignup();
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
      /Conectado \(junto com o app WhatsApp Business\)/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('business fields, attendance base, offers and WhatsApp instructions live in their respective pages', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const business = window.document.getElementById('viewWorkspaceSettings')!;
    const offers = window.document.getElementById('viewOffers')!;
    const funnels = window.document.getElementById('viewRules')!;
    const whatsapp = window.document.getElementById('whatsappRuleCard')!;
    for (const id of [
      'wsEditName',
      'wsStepHealth',
      'wsStepTeam',
      'wsStepService',
      'wsStepPhysicalAddress',
      'wsStepHours',
      'trainingSchedule',
      'cfgAddress',
      'cfgOnlineServiceDetails',
    ])
      assert.ok(business.querySelector('#' + id), id);
    for (const id of ['cfgDoctorName', 'cfgDoctorCro', 'cfgInsurance', 'cfgClinicalRules'])
      assert.ok(business.querySelector('#' + id), id);
    assert.equal(business.querySelector('button[onclick="loadWorkspaceSettingsView()"]'), null);
    assert.equal(business.querySelectorAll('#businessConfigForm [data-pazo-help]').length, 3);
    assert.equal(business.querySelector('#wsStepTeam [data-pazo-help]'), null);
    assert.equal(business.querySelector('#wsStepService [data-pazo-help]'), null);
    assert.equal(business.querySelector('#wsStepHours [data-pazo-help]'), null);
    assert.ok(business.querySelector('#wsHoursAlwaysWarning'));
    assert.match(
      business
        .querySelector('#soloIdentityModeGroup [data-pazo-help]')
        ?.getAttribute('data-pazo-help') ?? '',
      /"Dra\. Ana".*"Estúdio Bela Forma"/,
    );
    for (const id of [
      'wsStatOwner',
      'wsStatCreatedAt',
      'wsEditAgenda',
      'spCnpj',
      'spLegalName',
      'btnSaveWsName',
    ])
      assert.equal(business.querySelector('#' + id), null);
    assert.equal(business.querySelector('#businessRegistrationDetails'), null);
    assert.ok(business.querySelector('#btnSaveBusinessConfig'));
    for (const id of ['catalogRows', 'createProduct', 'createService', 'saveCatalogItem'])
      assert.ok(offers.querySelector('#' + id), id);
    assert.equal(business.querySelector('#generalServicesList'), null);
    assert.equal(business.querySelector('#addBusinessOffer'), null);
    assert.equal(business.querySelector('#cfgInitEvalDuration'), null);
    assert.equal(funnels.querySelectorAll('input[name="objective"]').length, 4);
    assert.ok(whatsapp.querySelector('#channelRule'));
    for (const id of [
      'odontoList',
      'esteticaList',
      'wsSettingsHeading',
      'cfgClinicName',
      'cfgSpecialties',
      'cfgEmergencyContact',
      'cfgExtra',
      'businessProfessionalsList',
    ])
      assert.equal(business.querySelector('#' + id), null);
    assert.doesNotMatch(
      business.textContent,
      /Dados e políticas compartilhados|Identidade do negócio|Outras informações|Profissionais e agendas/,
    );
    assert.equal(business.querySelector('[data-playbook-list]'), null);
    assert.ok(funnels.querySelector('#ruleDirectory #createRule'));
    for (const card of [whatsapp, window.document.getElementById('instagramRuleCard')!]) {
      assert.equal(card.querySelector('[data-studio-funnel="create"]'), null);
      assert.doesNotMatch(card.textContent, /Criar regra|Ajustes do canal/);
      assert.ok(card.querySelector('[data-edit-linked-rule]'));
    }
    assert.equal(whatsapp.querySelector('#cfgAddress'), null);
    assert.equal(business.querySelector('#cfgTone'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Business settings reveals questions progressively, toggles health/online/solo live, and preserves hidden fields on save', async () => {
  const savedBusinessPayloads: any[] = [];
  const savedWorkspacePayloads: any[] = [];
  const okJson = (payload: unknown) =>
    ({ ok: true, status: 200, json: async () => payload }) as any;
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/training.js',
    'public/js/inbox/settings.js',
  ]);
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/business/config' && (!init?.method || init.method === 'GET')) {
      return okJson({ config: { clinic_name: 'Consultoria Nova' } });
    }
    if (url === '/api/business/config' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      savedBusinessPayloads.push(body);
      return okJson({ success: true, config: { clinic_name: 'Consultoria Nova', ...body } });
    }
    if (url === '/api/workspace/settings' && (!init?.method || init.method === 'GET')) {
      return okJson({
        workspace: {
          id: 'ws-1',
          slug: 'ws-1',
          name: 'Consultoria Nova',
          modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
        },
        members: [
          {
            user_id: 1,
            name: 'Ana',
            email: 'ana@pazo.test',
            role: 'owner',
            created_at: '2026-01-01',
          },
        ],
        invites: [],
      });
    }
    if (url === '/api/workspace/settings' && init?.method === 'PATCH') {
      savedWorkspacePayloads.push(JSON.parse(String(init.body || '{}')));
      return okJson({ success: true });
    }
    if (url === '/api/onboarding') {
      return okJson({
        access: {
          can_prepare: true,
          can_read_history: true,
          can_operate: false,
          modules: { agenda: true, crm: true, tracking: true, followup: false, health: true },
          readiness: { training: true },
          channels: {
            whatsapp: {
              ready: true,
              enabled: false,
              requires_catalog: false,
              readiness: { training: true },
            },
            instagram: {
              ready: false,
              enabled: false,
              requires_catalog: false,
              readiness: { training: true },
            },
          },
        },
      });
    }
    if (url === '/api/workspaces') return okJson({ workspaces: [] });
    return okJson({});
  }) as any;
  try {
    await window.loadWorkspaceSettingsView();
    await window.loadClinicConfig();

    const doc = window.document;
    const choose = (name: string, value: string) => {
      for (const el of doc.querySelectorAll(`input[name="${name}"]`)) {
        (el as any).checked = (el as any).value === value;
      }
      const input = doc.querySelector(`input[name="${name}"][value="${value}"]`) as any;
      assert.ok(input, `${name}=${value}`);
      window.syncBusinessSettingsFlow();
    };

    // 1ª abertura: apenas a pergunta 1 (solo/equipe) aparece; demais passos e blocos ocultos; nome do workspace no topo com aviso
    assert.match(
      doc.getElementById('wsWorkspaceIdentityCard')!.textContent || '',
      /apenas para identificar este espaço de trabalho/i,
    );
    assert.equal(doc.getElementById('wsStepTeam')!.hidden, false);
    assert.equal(doc.getElementById('wsStepHealth')!.hidden, true);
    assert.equal(doc.getElementById('wsStepService')!.hidden, true);
    assert.equal(doc.getElementById('wsStepPhysicalAddress')!.hidden, true);
    assert.equal(doc.getElementById('wsStepHours')!.hidden, true);
    assert.equal(doc.getElementById('businessSoloSection')!.hidden, true);
    assert.equal(doc.getElementById('businessTeamIdentitySection')!.hidden, true);
    assert.equal(doc.getElementById('businessHealthSection')!.hidden, true);
    assert.equal(doc.getElementById('businessSaveBar')!.hidden, true);
    assert.equal(
      doc.getElementById('wsMembersCard'),
      null,
      'Gestão de acessos removida de Configurações e centralizada em Equipe',
    );
    assert.equal(
      doc.getElementById('settingsPanelWorkspaces'),
      null,
      'Lista de negócios removida de Conta',
    );
    assert.equal(doc.getElementById('settingsPanelInvites'), null, 'Convites removidos de Conta');
    assert.ok(
      doc.querySelector('[data-nav-tab="equipe"]'),
      'Botão Equipe presente no menu lateral principal',
    );
    assert.equal(
      doc.querySelector('input[name="wsHoursMode"][value="on_demand"]'),
      null,
      'Opção sob demanda removida',
    );

    // Passo 1: Trabalho sozinho revela card "Sobre você", pergunta 2 (saúde) e adapta textos para "você"
    choose('wsTeamStructure', 'solo');
    assert.equal(doc.getElementById('businessSoloSection')!.hidden, false);
    assert.equal(doc.getElementById('businessTeamIdentitySection')!.hidden, true);
    assert.equal(doc.getElementById('soloBrandNameSlot')!.hidden, true);
    assert.equal(doc.getElementById('wsStepHealth')!.hidden, false);
    assert.equal(
      doc.getElementById('wsHealthQuestionLabel')!.textContent,
      'Você faz parte do nicho de saúde?',
    );
    assert.equal(
      doc.getElementById('wsServiceQuestionLabel')!.textContent,
      'Como você atende seus clientes?',
    );
    assert.equal(
      doc.getElementById('wsPhysicalQuestionLabel')!.textContent,
      'Você possui endereço físico?',
    );
    assert.equal(doc.getElementById('wsStepService')!.hidden, true);

    // Passo 2: marcar Saúde = Sim revela imediatamente o bloco de saúde, move registro para "Sobre você" e libera pergunta 3
    choose('wsHealthMode', 'yes');
    assert.equal(doc.getElementById('businessHealthSection')!.hidden, false);
    assert.equal(doc.getElementById('soloCouncilSlot')!.hidden, false);
    assert.equal(doc.getElementById('councilFieldWrap')!.parentElement!.id, 'soloCouncilSlot');
    assert.equal(doc.getElementById('healthDoctorNameWrap')!.hidden, true);
    assert.equal(
      doc.getElementById('businessHealthSummary')!.textContent,
      'Atendimento clínico e convênios',
    );
    assert.equal(doc.getElementById('wsStepService')!.hidden, false);
    assert.equal(
      doc.getElementById('wsHoursQuestionLabel')!.textContent,
      'Como funcionam os seus horários?',
    );

    // Passo 3: Online revela pergunta de endereço físico (ainda não abre endereço/estacionamento)
    choose('wsServiceMode', 'online');
    assert.equal(doc.getElementById('wsStepPhysicalAddress')!.hidden, false);
    assert.equal(doc.getElementById('businessAddressBlock')!.hidden, true);
    assert.equal(doc.getElementById('businessParkingBlock')!.hidden, true);
    assert.equal(doc.getElementById('wsStepHours')!.hidden, true);

    // Passo 4: Online + Sim (possui endereço físico) revela Endereço, mas mantém Estacionamento oculto
    choose('wsHasPhysicalAddress', 'yes');
    assert.equal(doc.getElementById('businessOperationSection')!.hidden, false);
    assert.equal(doc.getElementById('businessAddressBlock')!.hidden, false);
    assert.equal(doc.getElementById('businessParkingBlock')!.hidden, true);
    assert.equal(doc.getElementById('businessOnlineBlock')!.hidden, false);
    assert.equal(doc.getElementById('wsStepHours')!.hidden, false);

    // Presencial + Não (ex: atendimento a domicílio) oculta Endereço e Estacionamento
    choose('wsServiceMode', 'in_person');
    choose('wsHasPhysicalAddress', 'no');
    assert.equal(doc.getElementById('businessAddressBlock')!.hidden, true);
    assert.equal(doc.getElementById('businessParkingBlock')!.hidden, true);

    // Presencial + Sim revela Endereço e Estacionamento
    choose('wsHasPhysicalAddress', 'yes');
    assert.equal(doc.getElementById('businessAddressBlock')!.hidden, false);
    assert.equal(doc.getElementById('businessParkingBlock')!.hidden, false);

    // Volta para Online + Não para testar horários e salvamento
    choose('wsServiceMode', 'online');
    choose('wsHasPhysicalAddress', 'no');
    assert.equal(doc.getElementById('businessAddressBlock')!.hidden, true);
    assert.equal(doc.getElementById('businessParkingBlock')!.hidden, true);

    // Passo 5a: Horários definidos no solo coloca grade + pausa para almoço dentro do card "Sobre você",
    // mantendo os seletores de horário do almoço ocultos (.hidden + hidden) e desabilitados até marcar o checkbox
    choose('wsHoursMode', 'scheduled');
    assert.equal(
      doc.getElementById('businessScheduleBlock')!.parentElement!.id,
      'soloScheduleSlot',
    );
    assert.equal(doc.getElementById('soloScheduleSlot')!.hidden, false);
    assert.equal(doc.getElementById('soloBreakBlock')!.hidden, false);
    assert.equal(doc.getElementById('soloBreakFields')!.hidden, true);
    assert.equal(doc.getElementById('soloBreakFields')!.classList.contains('hidden'), true);
    assert.equal((doc.getElementById('cfgSoloBreakStart') as any).disabled, true);
    assert.equal((doc.getElementById('cfgSoloBreakEnd') as any).disabled, true);
    assert.equal(doc.getElementById('wsHoursAlwaysWarning')!.hidden, true);

    // Ao marcar "Você faz pausa para almoço?", os seletores de almoço aparecem e são habilitados
    (doc.getElementById('cfgSoloBreakEnabled') as any).checked = true;
    window.syncBusinessSettingsFlow();
    assert.equal(doc.getElementById('soloBreakFields')!.hidden, false);
    assert.equal(doc.getElementById('soloBreakFields')!.classList.contains('hidden'), false);
    assert.equal((doc.getElementById('cfgSoloBreakStart') as any).disabled, false);
    assert.equal((doc.getElementById('cfgSoloBreakEnd') as any).disabled, false);
    (doc.getElementById('cfgSoloBreakEnabled') as any).checked = false;
    window.syncBusinessSettingsFlow();
    assert.equal(doc.getElementById('soloBreakFields')!.classList.contains('hidden'), true);

    // Passo 5b: 24h oculta grade/almoço, exibe aviso em amarelo e libera botão salvar
    choose('wsHoursMode', 'always');
    assert.equal(doc.getElementById('businessScheduleBlock')!.hidden, true);
    assert.equal(doc.getElementById('soloBreakBlock')!.hidden, true);
    assert.equal(doc.getElementById('wsHoursAlwaysWarning')!.hidden, false);
    assert.equal(doc.getElementById('businessSaveBar')!.hidden, false);

    // Alternar para marca comercial revela campo de nome da marca dentro de "Sobre você"
    choose('wsSoloIdentityMode', 'brand');
    assert.equal(doc.getElementById('soloBrandNameSlot')!.hidden, false);
    assert.equal(
      doc.getElementById('businessNameFieldWrap')!.parentElement!.id,
      'soloBrandNameSlot',
    );

    (doc.getElementById('wsEditName') as any).value = 'Workspace Principal';
    (doc.getElementById('cfgBusinessName') as any).value = 'Estúdio Clara';
    (doc.getElementById('cfgSoloName') as any).value = 'Dra. Clara';
    (doc.getElementById('cfgOnlineServiceDetails') as any).value =
      'Atendimento para todo o Brasil via Google Meet.';
    await window.saveBusinessConfig();

    assert.equal(savedBusinessPayloads.length, 1);
    assert.equal(savedBusinessPayloads[0].clinic_name, 'Estúdio Clara');
    assert.equal(savedBusinessPayloads[0].team_structure, 'solo');
    assert.equal(savedBusinessPayloads[0].solo_identity_mode, 'brand');
    assert.equal(savedBusinessPayloads[0].service_mode, 'online');
    assert.equal(savedBusinessPayloads[0].has_physical_address, false);
    assert.equal(savedBusinessPayloads[0].hours_mode, 'always');
    assert.equal(savedBusinessPayloads[0].solo_profile_name, 'Dra. Clara');
    assert.equal(savedBusinessPayloads[0].doctor_name, 'Dra. Clara');
    assert.equal(
      savedBusinessPayloads[0].online_service_details,
      'Atendimento para todo o Brasil via Google Meet.',
    );
    assert.equal(
      Object.hasOwn(savedBusinessPayloads[0], 'address'),
      false,
      'Não deve sobrescrever endereço oculto',
    );
    assert.equal(
      Object.hasOwn(savedBusinessPayloads[0], 'parking'),
      false,
      'Não deve sobrescrever estacionamento oculto',
    );
    assert.equal(
      Object.hasOwn(savedBusinessPayloads[0], 'schedule_days'),
      false,
      'Não deve sobrescrever grade oculta',
    );
    assert.equal(savedWorkspacePayloads.at(-1)?.name, 'Workspace Principal');
    assert.equal(savedWorkspacePayloads.at(-1)?.modules?.health, true);

    // Simular múltiplos profissionais ativos: deve bloquear transição para solo
    window.setBusinessWorkspaceMeta({ health: true, activeProfessionalsCount: 2 });
    choose('wsTeamStructure', 'solo');
    assert.equal(doc.getElementById('wsSoloBlockedNotice')!.hidden, false);
    assert.equal((doc.getElementById('btnSaveBusinessConfig') as any).disabled, true);

    // Alternar para Equipe revela card "Sobre o negócio", oculta pergunta/grade de horários e move feriados para #teamHolidaySlot
    choose('wsTeamStructure', 'team');
    assert.equal(doc.getElementById('wsSoloBlockedNotice')!.hidden, true);
    assert.equal((doc.getElementById('btnSaveBusinessConfig') as any).disabled, false);
    assert.equal(doc.getElementById('businessSoloSection')!.hidden, true);
    assert.equal(doc.getElementById('businessTeamIdentitySection')!.hidden, false);
    assert.equal(
      doc.getElementById('businessNameFieldWrap')!.parentElement!.id,
      'teamBusinessNameSlot',
    );
    assert.equal(
      doc.getElementById('wsHealthQuestionLabel')!.textContent,
      'O negócio faz parte do nicho de saúde?',
    );
    assert.equal(
      doc.getElementById('wsServiceQuestionLabel')!.textContent,
      'Como o negócio atende os clientes?',
    );
    assert.equal(
      doc.getElementById('wsPhysicalQuestionLabel')!.textContent,
      'O negócio possui endereço físico?',
    );
    assert.equal(doc.getElementById('wsStepHours')!.hidden, true);
    assert.equal(doc.getElementById('wsStepHours')!.classList.contains('hidden'), true);
    assert.equal(doc.getElementById('businessScheduleBlock')!.hidden, true);
    assert.equal(doc.getElementById('holidayControlWrap')!.parentElement!.id, 'teamHolidaySlot');
    assert.equal(doc.getElementById('teamHolidaySlot')!.hidden, false);
    assert.equal(doc.getElementById('businessSaveBar')!.hidden, false);
    assert.equal(doc.getElementById('councilFieldWrap')!.parentElement!.id, 'teamCouncilSlot');
  } finally {
    await window.happyDOM.close();
  }
});

test('Solo workspace hides professional controls across agenda, blocks, catalog and funnels and redirects professionals route', async () => {
  const okJson = (payload: unknown) =>
    ({ ok: true, status: 200, json: async () => payload }) as any;
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  const savedCatalog: any[] = [];
  window.__PAZO_CONTEXT__ = { workspaceSlug: 'solo-ws', userSlug: 'ana' };
  window.currentUser = { canManageWorkspace: true, canManageBilling: true };
  window.currentAccess = {
    can_prepare: true,
    can_read_history: true,
    can_operate: true,
    team_structure: 'solo',
    modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
    readiness: { training: true, agenda: true, whatsapp: false },
    channels: {
      whatsapp: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: true, agenda: true, whatsapp: false },
        blockers: [],
      },
      instagram: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: true, agenda: true, whatsapp: false },
        blockers: [],
      },
    },
  };
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/catalog' && (!init?.method || init.method === 'GET')) {
      return okJson({
        agenda: true,
        team_structure: 'solo',
        service_mode: 'online',
        revision: 'rev-1',
        professionals: [{ id: 7, name: 'Ana Solo', all_services: true }],
        items: [
          {
            id: 'srv-1',
            kind: 'service',
            modality: 'online',
            name: 'Consultoria',
            duration: '1h',
            pricing: 'paid',
            price: 'R$ 200',
            note: 'Sessão individual',
            eligible: true,
            pending: [],
            professional_ids: [7],
          },
        ],
      });
    }
    if (url === '/api/catalog' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body || '{}'));
      savedCatalog.push(body);
      return okJson({
        agenda: true,
        team_structure: 'solo',
        revision: 'rev-2',
        professionals: [{ id: 7, name: 'Ana Solo', all_services: true }],
        items: [{ id: 'srv-2', ...body, eligible: true, pending: [], professional_ids: [7] }],
        item: { id: 'srv-2', ...body, eligible: true, pending: [], professional_ids: [7] },
      });
    }
    if (url === '/api/professionals') {
      return okJson({
        professionals: [
          {
            id: 7,
            name: 'Ana Solo',
            active: 1,
            working_days: '[1,2,3,4,5]',
            start_hour: '08:00',
            end_hour: '18:00',
          },
        ],
        services: [{ id: 'srv-1', name: 'Consultoria', duration: '1h', professionalIds: [7] }],
      });
    }
    if (url === '/api/agenda/blocks') return okJson({ blocks: [] });
    if (url === '/api/appointments') return okJson({ appointments: [] });
    if (url === '/api/rules') return okJson({ rules: [] });
    if (url === '/api/onboarding') return okJson({ access: window.currentAccess });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    window.syncWorkspaceGatingUI();

    for (const id of [
      'agendaProfessionalsLink',
      'dailyProfessionalFilterWrap',
      'blockProfessionalField',
      'appProfessionalField',
      'detProfessionalField',
    ]) {
      assert.equal(doc.getElementById(id)!.hidden, true, `${id} deve ficar oculto no modo solo`);
    }

    // Tentar abrir rota de profissionais redireciona para Agenda
    window.selectNavigationTab('agenda/profissionais');
    assert.equal(doc.body.dataset.view, 'agenda');

    // Catálogo de serviços não mostra seletor de profissionais nem botão cadastrar profissional,
    // e traz Modalidade obrigatória com 3 opções e pré-selecionada para online
    window.selectNavigationTab('catalogo/servicos');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createService') as HTMLButtonElement).click();
    assert.equal(doc.getElementById('catalogProfessionals'), null);
    assert.equal(doc.getElementById('catalogCreateProfessional'), null);
    const modalitySelect = doc.querySelector(
      '#catalogForm select[name="modality"]',
    ) as HTMLSelectElement | null;
    assert.ok(modalitySelect);
    assert.equal(modalitySelect.required, true);
    assert.deepEqual(
      Array.from(modalitySelect.options, (o) => o.value),
      ['', 'presencial', 'online', 'ambos'],
    );
    assert.equal(modalitySelect.value, 'online');

    // Funil de qualificação com reunião oculta o seletor de closers
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createRule') as HTMLButtonElement).click();
    (doc.querySelector('input[name="objective"][value="qualify_handoff"]') as any).checked = true;
    (doc.getElementById('continueRuleObjective') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    const modeSelect = doc.getElementById('ruleAttendanceMode') as any;
    modeSelect.value = 'local_agenda_with_room_link';
    modeSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal((doc.querySelector('[data-meeting-closers-field]') as any).hidden, true);
  } finally {
    await window.happyDOM.close();
  }
});
test('Pages no longer publish demo credentials or imply signup starts the trial', () => {
  assert.ok(!LOGIN_HTML.includes('admin123'));
  assert.ok(!LOGIN_HTML.includes('admin@clinica.com'));
  assert.ok(!REGISTER_HTML.includes('Iniciar Teste Grátis'));
  assert.ok(LANDING_HTML.includes('Ative o WhatsApp quando estiver tudo pronto'));
  assert.ok(!INBOX_HTML.includes('type="datetime-local"'));
  for (const section of ['como-funciona', 'recursos', 'planos', 'duvidas']) {
    assert.ok(LANDING_HTML.includes('id="' + section + '"'));
    assert.ok(LANDING_HTML.includes('href="#' + section + '"'));
  }
  assert.ok(LANDING_HTML.includes('R$ 1.970 por ano'));
  assert.ok(LANDING_HTML.includes('R$ 4.970 por ano'));
  assert.ok(LANDING_HTML.includes('Plano Free'));
  assert.ok(LANDING_HTML.includes('R$ 197/mês'));
  assert.ok(LANDING_HTML.includes('R$ 497/mês'));
  assert.ok(LANDING_HTML.includes('href="/register"'));
  assert.ok(LANDING_HTML.includes('Todas as contas incluem suporte e simulação de atendimento.'));
  assert.ok(LANDING_HTML.includes('Planos por quantidade de workspaces'));
  assert.ok(
    LANDING_HTML.includes(
      'O plano Free oferece <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp e Instagram.',
    ),
  );
  assert.ok(LANDING_HTML.includes('Crie um workspace gratuitamente'));
  assert.ok(!LANDING_HTML.includes('importar os horários ocupados como bloqueios via CSV'));
  for (const page of [LANDING_HTML, REGISTER_HTML, INBOX_HTML])
    assert.doesNotMatch(page, /30 (mensagens|respostas)|Test Drive|Simulador da IA/i);
  assert.ok(LANDING_HTML.includes('até 50 respostas automáticas com IA por mês'));
});

test('Admin mostra as métricas das DLQs e mantém as ocorrências como texto', async () => {
  const window = await dom(ADMIN_HTML, []);
  try {
    const requests: string[] = [];
    window.fetch = async (input) => {
      requests.push(String(input));
      return new window.Response(
        JSON.stringify({
          tenants: [],
          stats: { dlq_24h: 2, dlq_7d: 7 },
          dead_letters: [
            {
              queue_name: 'pazo-inbox-dlq',
              channel: 'instagram',
              job_kind: 'reply',
              created_at: Date.UTC(2026, 10, 28, 22),
            },
          ],
        }),
      );
    };
    window.eval(fs.readFileSync('public/js/admin.js', 'utf8'));
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await window.happyDOM.whenAsyncComplete();

    assert.deepEqual(requests, ['/api/admin/overview']);
    assert.match(window.document.getElementById('stats')?.textContent ?? '', /24 h: 2/);
    assert.match(window.document.getElementById('stats')?.textContent ?? '', /7 dias: 7/);
    const occurrence = window.document.querySelector('#adminDeadLetters li');
    assert.match(
      occurrence?.textContent ?? '',
      /19:00 · Instagram · Resposta automática · pazo-inbox-dlq/,
    );
    assert.equal(occurrence?.children.length, 0);
  } finally {
    await window.happyDOM.close();
  }
});

test('Registration sends a code, verifies email, then creates an empty account', async () => {
  const window = await dom(REGISTER_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    const field = (id: string) => window.document.getElementById(id) as any;
    const calls: { url: string; body: any }[] = [];
    window.fetch = (async (url: string, options: any) => {
      const body = JSON.parse(options.body);
      calls.push({ url, body });
      if (url.endsWith('/code'))
        return new window.Response(JSON.stringify({ success: true }), { status: 200 });
      if (url.endsWith('/verify'))
        return new window.Response(
          JSON.stringify({ success: true, verificationToken: 'verified-token' }),
          { status: 200 },
        );
      return new window.Response(JSON.stringify({ success: true, redirect: '/u_test/dashboard' }), {
        status: 201,
      });
    }) as any;
    field('email').value = 'invalido';
    await window.nextQuizStep();
    assert.equal(calls.length, 0);
    field('email').value = 'mariana@example.test';
    await window.nextQuizStep();
    assert.equal(calls[0].url, '/api/auth/register/code');
    assert.equal(field('quizStepLabel').textContent, 'Etapa 2 de 3');
    field('verificationCode').value = '123456';
    await window.nextQuizStep();
    assert.equal(calls[1].url, '/api/auth/register/verify');
    assert.equal(field('quizStepLabel').textContent, 'Etapa 3 de 3');
    field('password').value = 'curta';
    await window.handleRegister({ preventDefault() {} });
    assert.equal(calls.length, 2);
    field('password').value = 'senha-segura';
    await window.handleRegister({ preventDefault() {} });
    assert.equal(calls[2].url, '/api/auth/register');
    assert.deepEqual(Object.keys(calls[2].body).sort(), ['email', 'password', 'verificationToken']);
    assert.equal(window.location.pathname, '/u_test/dashboard');
    assert.ok(!REGISTER_HTML.includes('businessKind'));
    assert.ok(!REGISTER_HTML.includes('adminName'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Login reports invalid credentials and restores its submit button', async () => {
  const window = await dom(LOGIN_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    (window.document.getElementById('email') as any).value = 'pessoa@example.test';
    (window.document.getElementById('password') as any).value = 'senha-de-teste';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/login');
      assert.equal(JSON.parse(options.body).email, 'pessoa@example.test');
      return new window.Response(JSON.stringify({ error: 'Credenciais inválidas.' }), {
        status: 401,
      });
    }) as any;
    await window.handleLogin({ preventDefault() {} });
    assert.equal(
      window.document.getElementById('errorMessage')!.textContent,
      'Credenciais inválidas.',
    );
    assert.equal((window.document.getElementById('submitBtn') as any).disabled, false);
    window.togglePasswordVisibility();
    assert.equal((window.document.getElementById('password') as any).type, 'text');
  } finally {
    await window.happyDOM.close();
  }
});

test('Login page supports forgot password and reset password transitions and validation', async () => {
  const window = await dom(LOGIN_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    // Initial state: loginForm visible, forgotForm hidden, resetForm hidden
    assert.equal(window.document.getElementById('loginForm')!.classList.contains('hidden'), false);
    assert.equal(window.document.getElementById('forgotForm')!.classList.contains('hidden'), true);
    assert.equal(window.document.getElementById('resetForm')!.classList.contains('hidden'), true);

    // Click "Esqueci minha senha"
    window.showForgotPassword();
    assert.equal(window.document.getElementById('loginForm')!.classList.contains('hidden'), true);
    assert.equal(window.document.getElementById('forgotForm')!.classList.contains('hidden'), false);
    assert.equal(window.document.getElementById('authTitle')!.textContent, 'Recuperar senha');

    // Request code
    (window.document.getElementById('forgotEmail') as any).value = 'doutor@exemplo.com';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/forgot-password');
      assert.equal(JSON.parse(options.body).email, 'doutor@exemplo.com');
      return new window.Response(JSON.stringify({ success: true }), { status: 200 });
    }) as any;

    await window.handleForgotPassword({ preventDefault() {} });
    assert.equal(window.document.getElementById('resetForm')!.classList.contains('hidden'), false);
    assert.equal((window.document.getElementById('resetEmail') as any).value, 'doutor@exemplo.com');
    assert.equal(
      window.document.getElementById('successAlert')!.classList.contains('hidden'),
      false,
    );

    // Mismatch passwords validation
    (window.document.getElementById('resetCode') as any).value = '123456';
    (window.document.getElementById('newPassword') as any).value = 'nova-senha-123';
    (window.document.getElementById('confirmNewPassword') as any).value = 'senha-diferente';
    await window.handleResetPassword({ preventDefault() {} });
    const mismatch = window.document.getElementById('confirmNewPassword')!;
    assert.equal(
      window.document.getElementById(mismatch.getAttribute('aria-describedby')!)?.textContent,
      'As senhas digitadas não coincidem.',
    );

    // Successful reset
    (window.document.getElementById('confirmNewPassword') as any).value = 'nova-senha-123';
    window.fetch = (async (url: any, options: any) => {
      assert.equal(url, '/api/auth/reset-password');
      const body = JSON.parse(options.body);
      assert.equal(body.email, 'doutor@exemplo.com');
      assert.equal(body.code, '123456');
      assert.equal(body.newPassword, 'nova-senha-123');
      return new window.Response(JSON.stringify({ success: true }), { status: 200 });
    }) as any;

    await window.handleResetPassword({ preventDefault() {} });
    assert.equal(window.document.getElementById('loginForm')!.classList.contains('hidden'), false);
    assert.equal((window.document.getElementById('email') as any).value, 'doutor@exemplo.com');
    assert.equal(
      window.document.getElementById('successAlert')!.classList.contains('hidden'),
      false,
    );
  } finally {
    await window.happyDOM.close();
  }
});
test('The actual dashboard initializes and navigates all eight pages with offline API fixtures', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), []);
  const errors: string[] = [];
  window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'test' };
  window.history.replaceState(null, '', '/u_test/test');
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
  const state = (connected: boolean) => ({
    connected,
    ready: false,
    enabled: false,
    can_operate: false,
    can_simulate: false,
    rule: null,
    requires_catalog: false,
    account_label: '',
    blockers: ['rule', 'business_info'],
    readiness: { training: false },
  });
  const access = {
    can_operate: false,
    can_prepare: true,
    can_read_history: true,
    setup: { has_offer: false, has_business_info: false },
    channels: { whatsapp: state(false), instagram: state(true) },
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
      config: { clinic_name: 'Negócio', hours: '', procedure_items: [], initial_consultation: {} },
    },
    '/api/channels/whatsapp/config': { config: {} },
    '/api/channels/instagram/config': { config: {} },
    '/api/rules': { rules: [] },
    '/api/clinic/profile': {
      clinic: { id: 'test', name: 'Negócio' },
      whatsapp,
      canManageWorkspace: true,
    },
    '/api/channels/whatsapp/conversations': { conversations: [] },
    '/api/clinic/whatsapp/status': { whatsapp, canManageWorkspace: true },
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
        const channel = new URL(String(input), window.location.origin).searchParams.get('channel');
        return window.Response.json({ access, review: { channel, id: channel + '-review' } });
      }
      const update = JSON.parse(String(options.body));
      activations.push(update);
      const channel = access.channels[update.channel as 'whatsapp' | 'instagram'];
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
      'inbox/training',
      'inbox/settings',
      'inbox/support',
      'inbox/simulation',
    ];
    window.eval(
      scripts.map((name) => fs.readFileSync('public/js/' + name + '.js', 'utf8')).join('\n'),
    );
    await window.init();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.title, 'Regras | Pazo');
    assert.equal(window.document.querySelector('h1')?.textContent, 'Regras');
    assert.equal(
      window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
      'regras',
    );
    const doc = window.document;
    const home = doc.getElementById('viewRules')!;
    const simulator = doc.getElementById('attendanceSimulation')!;
    const form = doc.getElementById('simulationForm')!;
    const notice = doc.getElementById('simulationNotice')!;
    const whatsappCard = doc.getElementById('whatsappRuleCard')!;
    assert.equal(doc.getElementById('whatsappChatHeading')!.textContent, 'Conversas');
    assert.equal(doc.getElementById('instagramChatHeading')!.textContent, 'Direct');
    assert.doesNotMatch(
      doc.getElementById('instagramRuleCard')!.textContent!,
      /Atendimento no chat|Mensagens do Instagram Direct/,
    );
    assert.doesNotMatch(whatsappCard.textContent!, /Mensagens do WhatsApp|O funil orienta a IA/);
    assert.equal(doc.getElementById('saveRuleBinding')!.closest('.pazo-save-bar'), null);
    assert.equal(doc.getElementById('saveRuleBinding-instagram')!.closest('.pazo-save-bar'), null);
    for (const [channel, suffix] of [
      ['whatsapp', ''],
      ['instagram', '-instagram'],
    ]) {
      const panel = doc.getElementById(`${channel}RuleCard`)!;
      assert.equal(panel.querySelectorAll('.pazo-card').length, 1);
      assert.doesNotMatch(panel.textContent!, /Novos clientes|Como a IA atende clientes antigos/);
      assert.equal(
        doc.getElementById(`ruleBindingForm${suffix}`)!.closest('.pazo-card'),
        doc.getElementById(`${channel}ChatHeading`)!.closest('.pazo-card'),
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
        'Permitir vendas e agendamentos de serviços e produtos que não estão cadastrados dentro da regra',
      );
      assert.match(
        catalogLabel.nextElementSibling?.getAttribute('data-pazo-help') ?? '',
        /Marcado:.*Desmarcado:/s,
      );
      assert.equal(doc.getElementById(`catalogActionsHint${suffix}`), null);
    }
    assert.ok(home.contains(simulator));
    assert.equal(home.contains(doc.getElementById('automaticServiceCard')), false);
    assert.ok(
      doc.getElementById('viewActivation')!.contains(doc.getElementById('automaticServiceCard')),
    );
    assert.equal(simulator.hidden, false);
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
      assert.equal(funnelRow.querySelector('button'), null);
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
    assert.ok(doc.querySelector('[data-connection-channel="whatsapp"] .fa-xmark.is-disconnected'));
    assert.ok(doc.querySelector('[data-connection-channel="instagram"] .fa-check.is-connected'));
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
    window.document.querySelector<HTMLButtonElement>('[data-nav-tab="overview"]')!.click();
    assert.deepEqual(destinations, ['/u_test/dashboard']);
    const expectedTab = (page: string) =>
      ({ chat: 'conversas', painel: 'regras', settings: 'whatsapp-conexao' })[page] || page;
    for (const page of [
      'painel',
      'plan',
      'regras',
      'ativacao',
      'settings',
      'agenda',
      'account',
      'chat',
    ]) {
      window.selectNavigationTab(page);
      await window.happyDOM.whenAsyncComplete();
      assert.equal(
        window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
        expectedTab(page),
      );
    }
    assert.ok(doc.body.classList.contains('pazo-support-open'));
    assert.equal(draft.value, 'Rascunho');
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(doc.body.classList.contains('pazo-support-open'));
    doc.getElementById('supportCloseButton')!.click();
    assert.ok(!doc.body.classList.contains('pazo-support-open'));
    assert.ok(doc.getElementById('supportPanel')!.hasAttribute('inert'));
    assert.equal(doc.activeElement, launcher);
    assert.equal(window.sessionStorage.getItem('pazo_support_open:u_test'), null);
    assert.ok(window.document.getElementById('conversationList'));
    assert.equal(window.document.getElementById('selectedMenuLabel')!.textContent, 'Conversas');
    window.toggleVerticalMenu({ stopPropagation() {} });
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
    for (const tab of [
      'painel',
      'plan',
      'regras',
      'ativacao',
      'settings',
      'agenda',
      'account',
      'chat',
    ]) {
      window.history.replaceState(null, '', '#' + tab);
      await window.init();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(
        window.document.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
        expectedTab(tab),
      );
    }
    window.history.replaceState(null, '', '#config');
    await window.init();
    assert.equal(window.location.hash, '#config');
    assert.equal(
      window.document.getElementById('selectedMenuLabel')!.textContent,
      'Página indisponível',
    );
    for (const hash of ['#invalid', '#constructor', '#toString', '#support']) {
      window.history.replaceState(null, '', hash);
      await window.init();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.document.getElementById('selectedMenuLabel')!.textContent, 'Regras');
    }
    const whatsappState = access.channels.whatsapp;
    const instagram = access.channels.instagram;
    const channel = doc.querySelector<HTMLSelectElement>('#simulationChannel')!;
    const simulationInput = doc.querySelector<HTMLInputElement>('#simulationInput')!;
    assert.equal(window.location.hash, '#regras');
    Object.assign(whatsappState, {
      rule: { id: 'wa', name: 'Qualificar', objective_type: 'qualify_handoff', updated_at: '1' },
      blockers: ['business_info'],
    });
    await window.loadOnboarding();
    window.refreshSimulationRules([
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
    await window.loadOnboarding();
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
    });
    await window.loadOnboarding();
    window.selectNavigationTab('ativacao');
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
      { enabled: true, channel: 'whatsapp', reviewId: 'whatsapp-review' },
    ]);
    assert.equal(doc.getElementById('whatsappAttendanceStatus')!.textContent, 'IA ativa');

    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    channel.value = 'instagram';
    channel.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    simulationRule.value = 'ig';
    simulationRule.dispatchEvent(new window.Event('change'));
    assert.equal(window.location.hash, '#regras');
    Object.assign(instagram, {
      rule: { id: 'ig', name: 'Enviar link', objective_type: 'sell_link', updated_at: '1' },
      can_simulate: true,
      ready: true,
      blockers: [],
      account_label: '@solar.norte',
    });
    await window.loadOnboarding();
    assert.equal(doc.getElementById('simulationRule')!.textContent, 'Enviar link');
    assert.equal(form.hidden, false);
    window.selectNavigationTab('ativacao');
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
      { enabled: true, channel: 'whatsapp', reviewId: 'whatsapp-review' },
      { enabled: true, channel: 'instagram', reviewId: 'instagram-review' },
      { enabled: false, channel: 'instagram' },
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
    access.modules.agenda = false;
    window.currentUser = { ...window.currentUser, workspaceRole: 'admin', canManageBilling: false };
    await window.loadOnboarding();
    assert.equal((window.document.querySelector('[data-nav-tab="agenda"]') as any).hidden, true);
    assert.equal((window.document.querySelector('[data-nav-tab="plan"]') as any).hidden, true);
    window.selectNavigationTab('plan');
    assert.equal(window.document.body.dataset.view, 'chat');
    window.currentUser = {
      ...window.currentUser,
      workspaceRole: 'member',
      canManageWorkspace: false,
    };
    window.renderOnboarding();
    window.selectNavigationTab('regras');
    assert.equal(window.document.body.dataset.view, 'chat');
    window.selectNavigationTab('ativacao');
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
    window.eval(
      [
        'ui',
        'inbox/billing',
        'inbox/onboarding',
        'inbox/core',
        'inbox/chat',
        'inbox/professionals',
        'inbox/agenda',
        'inbox/training',
        'inbox/settings',
        'inbox/support',
      ]
        .map((name) => fs.readFileSync('public/js/' + name + '.js', 'utf8'))
        .join('\n'),
    );
    window.showToast = (message: string) => toasts.push(message);
    window.console.error = () => {};
    await window.init();
    assert.deepEqual(requests, ['/api/auth/me']);
    assert.equal(toasts.length, 1);
    assert.ok(toasts[0].includes('Não foi possível carregar sua conta'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Suporte preserva histórico, rascunho e identidade da retentativa', async () => {
  const window = await dom(INBOX_HTML, []);
  const field = (id: string) => window.document.getElementById(id) as any;
  const now = new Date().toISOString();
  const messages = [
    { id: '2', role: 'user', content: 'Posso usar uma agenda externa?', createdAt: now },
    { id: '3', role: 'assistant', content: '<script>exemplo literal</script>', createdAt: now },
  ];
  const calls: Array<{ path: string; body: any }> = [];
  let state: any;
  let sends = 0;
  const wait = () => window.happyDOM.whenAsyncComplete();
  const type = (value: string) => {
    field('supportMessageInput').value = value;
    field('supportMessageInput').dispatchEvent(new window.Event('input'));
  };
  const submit = () =>
    field('supportForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
  try {
    window.fetch = (async (url: string, options: RequestInit) => {
      const path = String(url),
        body = options.body ? JSON.parse(String(options.body)) : null;
      calls.push({ path, body });
      if (path === '/api/support/conversations') {
        return window.Response.json({
          conversations: state
            ? [{ id: state.threadId, title: 'Agenda externa', updatedAt: now }]
            : [],
          before: null,
        });
      }
      if (path === '/api/support/chat') {
        sends++;
        if (sends === 1)
          return window.Response.json({ error: 'Aguarde um momento.' }, { status: 429 });
        if (sends === 2) {
          state = {
            threadId: body.threadId,
            messages: [messages[0]],
            before: null,
            turn: { status: 'failed', requestId: body.requestId, leaseUntil: 0 },
          };
          return window.Response.json(
            { error: 'A IA está indisponível.', messageSaved: true },
            { status: 502 },
          );
        }
        state = { threadId: body.threadId, messages, before: '2', turn: null };
        return window.Response.json(state);
      }
      assert.equal(
        new URL(path, 'https://unit.invalid').searchParams.get('threadId'),
        state.threadId,
      );
      if (path.includes('before='))
        return window.Response.json({
          ...state,
          before: null,
          turn: null,
          messages: [{ id: '1', role: 'assistant', content: 'Mensagem anterior', createdAt: now }],
        });
      return window.Response.json(state);
    }) as any;
    window.eval(fs.readFileSync('public/js/inbox/support.js', 'utf8'));
    field('supportOpenButton').click();
    assert.deepEqual(calls, []);
    assert.equal(field('supportConversationView').dataset.empty, 'true');

    type(messages[0].content);
    submit();
    assert.equal(field('supportConversationView').dataset.empty, 'false');
    await wait();
    assert.match(field('supportNotice').textContent, /Aguarde um momento/);
    assert.equal(field('supportMessageInput').value, messages[0].content);
    submit();
    await wait();
    assert.match(field('supportNotice').textContent, /mensagem ficou registrada/);
    assert.match(field('supportMessagesArea').textContent, /Posso usar uma agenda externa/);
    assert.equal(field('supportMessageInput').value, '');
    assert.equal(field('supportRetryButton').hidden, false);
    field('supportRetryButton').click();
    await wait();
    const attempts = calls.filter((call) => call.path === '/api/support/chat');
    assert.deepEqual(attempts[0].body, attempts[1].body);
    assert.deepEqual(attempts[2].body, {
      threadId: attempts[1].body.threadId,
      requestId: attempts[1].body.requestId,
    });
    assert.match(field('supportMessagesArea').textContent, /<script>exemplo literal<\/script>/);
    assert.equal(field('supportMessagesArea').querySelector('script'), null);
    field('supportHistoryButton').click();
    await wait();
    assert.match(field('supportMessagesArea').firstElementChild.textContent, /Mensagem anterior/);
    assert.equal(field('supportHistoryButton').hidden, true);

    type('Rascunho');
    field('supportShowHistoryButton').click();
    await wait();
    assert.equal(field('supportCloseButton').hidden, true);
    assert.equal(field('supportConversationView').hasAttribute('inert'), true);
    assert.match(field('supportConversationList').textContent, /Hoje.*Agenda externa/);
    field('supportCloseButton').click();
    assert.ok(window.document.body.classList.contains('pazo-support-open'));
    field('supportBackButton').click();
    await wait();
    assert.equal(field('supportMessageInput').value, 'Rascunho');
    assert.equal(field('supportCloseButton').hidden, false);
    field('supportShowHistoryButton').click();
    await wait();
    field('supportNewButton').click();
    assert.equal(field('supportMessageInput').value, '');
    assert.equal(field('supportConversationView').dataset.empty, 'true');
    assert.deepEqual(calls.filter((call) => call.body).length, 3);
  } finally {
    await window.happyDOM.close();
  }
});

test('Resposta de suporte segue para o chat de origem ao selecionar outro', async () => {
  const window = await dom(INBOX_HTML, []);
  const field = (id: string) => window.document.getElementById(id) as any;
  const now = new Date().toISOString();
  let first: any;
  let resolveAnswer: (value: unknown) => void;
  const answer = new Promise((resolve) => {
    resolveAnswer = resolve;
  });
  const state = (threadId: string, content: string) => ({
    threadId,
    before: null,
    turn: null,
    messages: [{ id: '1', role: 'assistant', content, createdAt: now }],
  });
  try {
    window.fetch = (async (path: string, options: RequestInit) => {
      if (path === '/api/support/conversations')
        return window.Response.json({
          conversations: [
            { id: 'older', title: 'Chat anterior', updatedAt: now },
            { id: first.threadId, title: 'Chat atual', updatedAt: now },
          ],
          before: null,
        });
      if (path.endsWith('/chat')) {
        first = JSON.parse(String(options.body));
        return window.Response.json(await answer);
      }
      const id = new URL(path, 'https://unit.invalid').searchParams.get('threadId');
      return window.Response.json(id === 'older' ? state(id, 'Outra resposta') : await answer);
    }) as any;
    window.eval(fs.readFileSync('public/js/inbox/support.js', 'utf8'));
    field('supportOpenButton').click();
    const input = field('supportMessageInput');
    input.value = 'Pergunta nova';
    input.dispatchEvent(new window.Event('input'));
    field('supportForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    field('supportShowHistoryButton').click();

    const button = await new Promise<HTMLButtonElement>((resolve, reject) => {
      const retry = (remaining: number) => {
        const item = field('supportConversationList').querySelector('[data-thread-id="older"]');
        if (item) resolve(item);
        else if (remaining) setTimeout(() => retry(remaining - 1), 10);
        else reject(new Error('Conversa anterior não apareceu'));
      };
      retry(100);
    });
    button.click();
    input.focus();
    input.value = 'Rascunho do chat anterior';
    input.dispatchEvent(new window.Event('input'));
    assert.equal(field('supportSendButton').disabled, true);
    resolveAnswer(state(first.threadId, 'Resposta do primeiro chat'));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.activeElement, input);
    assert.equal(input.value, 'Rascunho do chat anterior');
    assert.match(field('supportMessagesArea').textContent, /Outra resposta/);
    assert.doesNotMatch(field('supportMessagesArea').textContent, /Resposta do primeiro chat/);
    field('supportShowHistoryButton').click();
    await window.happyDOM.whenAsyncComplete();
    field('supportConversationList')
      .querySelector('[data-thread-id="' + first.threadId + '"]')
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('supportMessagesArea').textContent, /Resposta do primeiro chat/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Histórico agrupa por data de Brasília e respeita os limites de cada período', () => {
  const now = Date.parse('2026-11-28T01:00:00Z');
  const dates = [
    '2026-11-28T00:30:00Z',
    '2026-11-26T18:00:00Z',
    '2026-11-23T18:00:00Z',
    '2026-10-29T18:00:00Z',
    '2026-05-27T18:00:00Z',
    '2026-05-26T18:00:00Z',
  ];
  const items = dates.map((updatedAt, index) => ({
    id: String(index),
    title: 'Conversa ' + index,
    updatedAt,
  }));
  const groups = groupSupportHistory(items, now);
  assert.deepEqual(
    groups.map((group) => group.label),
    ['Hoje', 'Ontem', 'Esta semana', 'Últimos 30 dias', 'Últimos 6 meses', 'Último ano'],
  );
  assert.deepEqual(
    groups.flatMap((group) => group.conversations),
    items,
  );
});

test('Simulador reinicia ao trocar canal e mantém o anexo para retentar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/simulation.js']);
  const field = (id: string) => window.document.getElementById(id) as any;
  const calls: Array<{
    body: { channel: string; requestId: string; message: string; history: unknown[] };
    file?: File;
    resolve: (response: unknown) => void;
  }> = [];
  try {
    window.fetch = ((path: string, init: RequestInit) => {
      assert.equal(path, '/api/attendance/simulation');
      const data = init.body as FormData;
      const body = JSON.parse(typeof init.body === 'string' ? init.body : String(data.get('data')));
      return new Promise((resolve) =>
        calls.push({
          body,
          file: typeof init.body === 'string' ? undefined : (data.get('file') as File),
          resolve,
        }),
      );
    }) as any;
    const channels = {
      whatsapp: { can_simulate: true, rule: { id: 'wa', name: 'WhatsApp', updated_at: '1' } },
      instagram: { can_simulate: true, rule: { id: 'ig', name: 'Instagram', updated_at: '1' } },
    };
    window.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { channels };
    window.refreshSimulationRules([
      { id: 'wa', name: 'WhatsApp', updated_at: '1' },
      { id: 'ig', name: 'Instagram', updated_at: '1' },
    ]);
    field('simulationRuleSelect').value = 'wa';
    field('simulationRuleSelect').dispatchEvent(new window.Event('change'));
    const choose = (channel: 'whatsapp' | 'instagram') => {
      field('simulationChannel').value = channel;
      field('simulationChannel').dispatchEvent(new window.Event('change'));
    };
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const send = (text: string) => {
      field('simulationInput').value = text;
      field('simulationInput').dispatchEvent(new window.Event('input', { bubbles: true }));
      field('simulationForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    };
    const respond = async (index: number, data: unknown, status = 200) => {
      calls[index].resolve(window.Response.json(data, { status }));
      await tick();
    };
    choose('whatsapp');
    send('Mensagem WA');
    assert.equal(calls[0].body.channel, 'whatsapp');
    choose('instagram');
    send('Mensagem IG');
    await respond(0, { reply: 'Resposta WA' });
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta WA/);
    await respond(1, { reply: 'Resposta IG' });
    assert.match(field('simulationMessages').textContent, /Resposta IG/);
    choose('whatsapp');
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta WA/);
    send('Mensagem que será descartada');
    assert.deepEqual(calls[2].body.history, []);
    field('simulationReset').click();
    await respond(2, { reply: 'Resposta atrasada' });
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta atrasada|Resposta WA/);
    choose('instagram');
    assert.doesNotMatch(field('simulationMessages').textContent, /Resposta IG/);

    const input = field('simulationFile');
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new window.File(['Conteúdo'], 'instruções.txt', { type: 'text/plain' })],
    });
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(field('simulationAttachment').textContent, /instruções.txt/);
    send('Veja o documento');
    assert.equal(calls[3].file?.name, 'instruções.txt');
    await respond(3, { error: 'Falha temporária' }, 502);
    assert.equal(field('simulationRetry').hidden, false);
    field('simulationRetry').click();
    assert.equal(calls[4].body.requestId, calls[3].body.requestId);
    await respond(4, { reply: 'Documento lido' });
    assert.match(field('simulationMessages').textContent, /Documento lido/);

    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: class {} });
    Object.defineProperty(window, 'OfflineAudioContext', { configurable: true, value: class {} });
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new DOMException('Permissão negada', 'NotAllowedError');
        },
      },
    });
    field('simulationRecord').click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('simulationNotice').textContent, /microfone.*permissão/);
    assert.equal(field('simulationAttach').disabled, false);

    let stoppedTracks = 0;
    Object.defineProperty(window.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => ({
          getTracks: () => [
            {
              stop: () => {
                stoppedTracks++;
              },
            },
          ],
        }),
      },
    });
    Object.defineProperty(window, 'MediaRecorder', {
      configurable: true,
      value: class {
        state = 'inactive';
        mimeType = 'audio/webm';
        ondataavailable?: (event: { data: Blob }) => void;
        onstop?: () => void;
        start() {
          this.state = 'recording';
        }
        stop() {
          this.state = 'inactive';
          this.ondataavailable?.({ data: new window.Blob(['áudio de teste']) as unknown as Blob });
          this.onstop?.();
        }
      },
    });
    Object.defineProperty(window, 'OfflineAudioContext', {
      configurable: true,
      value: class {
        length = 3200;
        async decodeAudioData() {
          return {
            length: 1600,
            numberOfChannels: 1,
            getChannelData: () => new Float32Array(1600),
          };
        }
      },
    });
    field('simulationRecord').click();
    await tick();
    assert.equal(field('simulationRecord').getAttribute('aria-label'), 'Concluir gravação');
    field('simulationRecord').click();
    await tick();
    assert.ok(stoppedTracks);
    assert.ok(field('simulationAttachment').querySelector('audio'));
    send('');
    assert.equal(calls[5].file?.type, 'audio/wav');
    await respond(5, { reply: 'Áudio recebido', transcript: 'Oi, quero ajuda' });
    assert.match(field('simulationMessages').textContent, /Oi, quero ajuda/);
    assert.ok(field('simulationMessages').querySelector('[data-chat-action="play"]'));
    window.refreshSimulationRules([
      { id: 'wa', name: 'WhatsApp', updated_at: '2' },
      { id: 'ig', name: 'Instagram', updated_at: '1' },
    ]);
    assert.doesNotMatch(field('simulationMessages').textContent, /Áudio recebido|Resposta IG/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Client sidebar separates operation and account controls without an administrative entry', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), []);
  try {
    assert.equal(window.document.getElementById('superAdminNavBtn'), null);
    assert.equal(window.document.querySelector('.pazo-topbar'), null);
    const footer = window.document.querySelector('.pazo-sidebar-footer')!;
    assert.deepEqual(
      [...footer.querySelectorAll('button')].map((button) => button.id),
      ['sidebarCollapseTrigger'],
    );
    const support = window.document.getElementById('supportOpenButton')!;
    assert.equal(support.textContent.trim(), '');
    assert.equal(support.getAttribute('aria-label'), 'Abrir suporte');
    assert.ok(support.querySelector('.pazo-support-mark[aria-hidden="true"]'));
    assert.equal(support.closest('#verticalMenuContainer'), null);
    assert.equal(window.document.querySelector('[data-nav-tab="support"], #viewSupport'), null);
    const header = window.document.querySelector('.pazo-dashboard-page-header')!;
    for (const id of ['accountMenuTrigger', 'headerAccountName', 'topUserName', 'topUserEmail'])
      assert.ok(header.querySelector('#' + id), id);
    assert.ok(window.document.querySelector('#accountQuickMenu #themeIcon'));
    window.eval(fs.readFileSync('public/js/inbox/core.js', 'utf8'));
    const sidebar = window.document.getElementById('verticalMenuContainer')!;
    assert.equal(sidebar.querySelector('.pazo-nav-submenu'), null);
    for (const channel of ['whatsapp', 'instagram']) {
      assert.ok(
        sidebar.querySelector('#verticalMenuDropdown > [data-nav-tab="' + channel + '-conexao"]'),
      );
    }
    const toggle = footer.querySelector('button')!;
    window.toggleSidebarCollapse();
    sidebar
      .querySelector('[data-nav-tab="agenda"]')!
      .dispatchEvent(
        new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
      );
    assert.ok(sidebar.classList.contains('pazo-sidebar-peek'));
    toggle.firstElementChild!.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.ok(!sidebar.classList.contains('pazo-sidebar-peek'));
    assert.ok(window.document.body.classList.contains('pazo-sidebar-collapsed'));
    window.toggleSidebarCollapse();
    assert.ok(!window.document.body.classList.contains('pazo-sidebar-collapsed'));
    assert.equal(window.document.querySelectorAll('[data-nav-tab]').length, 15);
  } finally {
    await window.happyDOM.close();
  }
});

test('Seletor de negócios fecha quando o mouse sai do painel dinâmico', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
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
      assert.equal(dropdown.classList.contains('hidden'), !open);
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
    assert.ok(!sidebar.classList.contains('pazo-sidebar-peek'));

    enter(selector);
    assertOpen(false);
    selector.click();
    assertOpen(true);
    enter(collapse);
    assertOpen(false);
    assert.ok(!sidebar.classList.contains('pazo-sidebar-peek'));

    await window.happyDOM.setViewport({ width: 390, height: 760 });
    selector.click();
    leave('mouse');
    assertOpen(true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Modo do painel lateral é restaurado ao trocar de negócio e voltar à Visão geral', async () => {
  const sidebarModeStorageKey = 'pazo_sidebar_mode';
  const core = fs.readFileSync('public/js/inbox/core.js', 'utf8');
  const modeButton = (window: Window) => window.document.getElementById('sidebarCollapseTrigger')!;
  const overview = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    assert.equal(modeButton(overview).getAttribute('aria-expanded'), 'true');
    modeButton(overview).click();
    const savedMode = overview.localStorage.getItem(sidebarModeStorageKey);
    assert.equal(savedMode, 'dynamic');

    const html = inboxHtml(undefined, 'u_test', 'loja');
    assert.ok(html.includes('/js/inbox/boot-body.js'));
    const bootBody = fs.readFileSync('public/js/inbox/boot-body.js', 'utf8');
    const workspace = await dom(html, []);
    try {
      workspace.localStorage.setItem(sidebarModeStorageKey, savedMode);
      workspace.eval(bootBody);
      assert.ok(workspace.document.body.classList.contains('pazo-sidebar-collapsed'));
      workspace.eval(core);
      assert.equal(modeButton(workspace).getAttribute('aria-expanded'), 'false');
      assert.equal(modeButton(workspace).getAttribute('aria-label'), 'Expandir menu');

      modeButton(workspace).click();
      const fixedMode = workspace.localStorage.getItem(sidebarModeStorageKey);
      assert.equal(fixedMode, 'fixed');
      overview.localStorage.setItem(sidebarModeStorageKey, fixedMode);
      const restored = Object.assign(new overview.Event('pageshow'), { persisted: true });
      overview.dispatchEvent(restored);
      assert.ok(!overview.document.body.classList.contains('pazo-sidebar-collapsed'));
      assert.equal(modeButton(overview).getAttribute('aria-expanded'), 'true');
      assert.equal(modeButton(overview).getAttribute('aria-label'), 'Recolher menu');
    } finally {
      await workspace.happyDOM.close();
    }
  } finally {
    await overview.happyDOM.close();
  }
});

test('Suporte restaura a abertura em outra página e respeita o estado atualizado ao voltar', async () => {
  const key = 'pazo_support_open:u_test';
  const html = inboxHtml(undefined, 'u_test', 'loja');
  assert.ok(html.includes('/js/inbox/boot-body.js'));
  const bootBody = fs.readFileSync('public/js/inbox/boot-body.js', 'utf8');
  const window = await dom(html, []);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'loja' };
    window.sessionStorage.setItem(key, '1');
    window.sessionStorage.setItem(
      'pazo_support_selection:u_test',
      JSON.stringify({ threadId: 'existing', history: true }),
    );
    window.eval(bootBody);
    assert.ok(window.document.body.classList.contains('pazo-support-open'));

    const requests: string[] = [];
    window.fetch = (async (input: string, options: RequestInit) => {
      requests.push(input);
      assert.equal(new window.Headers(options.headers as any).has('X-Workspace-Slug'), false);
      if (input === '/api/support/conversations')
        return window.Response.json({ conversations: [], before: null });
      return window.Response.json({
        threadId: 'existing',
        messages: [{ id: '1', role: 'assistant', content: 'Conversa existente', createdAt: '' }],
      });
    }) as any;
    for (const script of ['core', 'support'])
      window.eval(fs.readFileSync('public/js/inbox/' + script + '.js', 'utf8'));
    await window.happyDOM.whenAsyncComplete();
    const panel = window.document.getElementById('supportPanel')!;
    assert.equal(panel.hasAttribute('inert'), false);
    assert.equal(window.document.getElementById('supportChat')!.dataset.view, 'history');
    assert.equal(window.document.getElementById('supportCloseButton')!.hidden, true);
    window.document.getElementById('supportBackButton')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.match(panel.textContent, /Conversa existente/);
    assert.ok(requests.includes('/api/support?threadId=existing'));
    assert.ok(requests.includes('/api/support/conversations'));

    window.sessionStorage.removeItem(key);
    window.dispatchEvent(Object.assign(new window.Event('pageshow'), { persisted: true }));
    assert.ok(!window.document.body.classList.contains('pazo-support-open'));
    assert.ok(panel.hasAttribute('inert'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Menu lateral segue a ordem da Visão geral até o botão de recolher', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), []);
  try {
    const sidebar = window.document.getElementById('verticalMenuContainer')!;
    const entries = [
      ...sidebar.querySelectorAll(
        '.pazo-brand, .pazo-nav-divider, .pazo-nav-group-divider, #sidebarWorkspaceBtn, [data-nav-channel], #sidebarCollapseTrigger, [data-nav-tab]:not(.pazo-nav-subitem)',
      ),
    ];
    assert.deepEqual(
      entries.map(
        (item) =>
          item.getAttribute('data-nav-tab') ||
          item.getAttribute('data-nav-channel') ||
          item.getAttribute('role') ||
          item.id ||
          item.className,
      ),
      [
        'pazo-brand',
        'overview',
        'equipe',
        'separator',
        'sidebarWorkspaceBtn',
        'conversas',
        'crm',
        'agenda',
        'followup',
        'separator',
        'regras',
        'ativacao',
        'offers',
        'separator',
        'whatsapp-conexao',
        'instagram-conexao',
        'tracking',
        'workspace-settings',
        'sidebarCollapseTrigger',
      ],
    );
    assert.equal(entries[0].getAttribute('href'), '/u_test/dashboard');
    assert.ok(entries[1].querySelector('.fa-table-cells-large'));
    assert.ok(entries[2].querySelector('.fa-users'));
    assert.ok(sidebar.querySelector('[data-nav-tab="regras"] .fa-sliders'));
    assert.ok(sidebar.querySelector('[data-nav-tab="ativacao"] .fa-power-off'));
    assert.equal(
      window.document
        .getElementById('sidebarWorkspaceDropdown')!
        .textContent!.includes('Workspaces'),
      false,
    );
    const settings = sidebar.querySelector('[data-nav-tab="workspace-settings"]')!;
    assert.equal(
      window.document.getElementById('verticalMenuDropdown')!.lastElementChild,
      settings,
    );
    assert.equal(settings.textContent, 'Configurações');
    assert.ok(settings.querySelector('.fa-gear'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Dashboard esconde as seções de negócio e mantém o seletor e a página Conta', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    const doc = window.document;
    const menu = doc.getElementById('verticalMenuDropdown')!;
    const destinations: string[] = [];
    const requests: string[] = [];
    assert.equal(menu.hidden, true);
    assert.equal(doc.getElementById('viewWorkspaceRequired'), null);
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: '' };
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.location.assign = (url: string) => {
      destinations.push(url);
    };
    window.loadAccountWorkspaces = () => {};
    window.loadAccountInvites = () => {};
    window.fetch = (async (url: string) => {
      requests.push(url);
      if (url === '/api/auth/me') {
        return window.Response.json({
          user: { slug: 'u_test', tenantId: 'outro-negocio' },
          access: null,
        });
      }
      if (url === '/api/time') return window.Response.json({});
      assert.equal(url, '/api/workspaces');
      return window.Response.json({
        workspaces: [
          {
            id: 'a',
            slug: 'consultorio',
            name: 'Consultório <b>Centro</b>',
            role: 'owner',
            modules: { followup: true },
          },
          { id: 'b', slug: 'estudio', name: 'Estúdio Sul', role: 'member' },
        ],
      });
    }) as any;

    window.history.replaceState(null, '', '/u_test/dashboard?origem=atalho#conversas');
    await window.init();
    assert.equal(
      window.location.pathname + window.location.search + window.location.hash,
      '/u_test/dashboard?origem=atalho',
    );
    assert.equal(doc.body.dataset.view, 'overview');
    assert.equal(menu.hidden, true);
    assert.deepEqual(
      [...doc.querySelectorAll('#verticalMenuContainer [data-nav-tab]:not([hidden])')]
        .filter((item) => !item.closest('[hidden]'))
        .map((item) => item.getAttribute('data-nav-tab')),
      ['overview'],
    );
    assert.equal(
      doc.querySelector('[aria-current="page"]')?.getAttribute('data-nav-tab'),
      'overview',
    );
    assert.equal(
      doc.querySelector('#accountQuickMenu [data-nav-tab="plan"]')?.hasAttribute('hidden'),
      true,
    );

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
    window.selectNavigationTab('agenda');
    assert.equal(window.location.hash, '');
    assert.deepEqual(requests, ['/api/auth/me', '/api/time', '/api/workspaces']);

    window.history.replaceState(null, '', '#account');
    await window.init();
    assert.equal(doc.body.dataset.view, 'account');
    assert.equal(window.location.hash, '#account');
    assert.equal(menu.hidden, true);

    const selector = doc.getElementById('sidebarWorkspaceBtn')!;
    const list = doc.getElementById('sidebarWorkspacesList')!;
    assert.equal(doc.getElementById('sidebarWsLabel')!.textContent, 'Selecione um workspace');
    selector.click();
    assert.deepEqual(
      [...list.querySelectorAll('button')].map((button) => button.dataset.workspaceSlug),
      ['consultorio', 'estudio'],
    );
    assert.equal(list.querySelector('b'), null);
    list.querySelector('button')!.click();
    selector.click();
    list.querySelector<HTMLButtonElement>('[data-workspace-slug="estudio"]')!.click();
    assert.deepEqual(destinations, ['/u_test/consultorio#regras', '/u_test/estudio#conversas']);
  } finally {
    await window.happyDOM.close();
  }
});

test('Seletor troca de negócio mantendo a seção e o canal ativos', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'consultorio'), [
    'public/js/inbox/core.js',
  ]);
  try {
    const doc = window.document;
    assert.equal(doc.getElementById('verticalMenuDropdown')!.hidden, false);
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'consultorio' };
    window.history.replaceState(null, '', '/u_test/consultorio?origem=atalho');
    window.pazoState.currentUser = { canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true, followup: true } };
    window.loadProfessionals = () => {};
    window.loadAppointments = () => {};
    const destinations: string[] = [];
    window.location.assign = (url: string) => {
      destinations.push(url);
    };
    window.fetch = (async () =>
      window.Response.json({
        workspaces: [
          { id: 'a', slug: 'consultorio', name: 'Consultório', role: 'owner' },
          { id: 'b', slug: 'estudio', name: 'Estúdio', role: 'member' },
        ],
      })) as any;
    await window.loadSidebarWorkspaces();

    const selector = doc.getElementById('sidebarWorkspaceBtn')!;
    const target = doc.querySelector<HTMLButtonElement>(
      '#sidebarWorkspacesList [data-workspace-slug="estudio"]',
    )!;
    for (const tab of ['conversas', 'conversas/instagram', 'agenda', 'followup']) {
      window.selectNavigationTab(tab);
      selector.click();
      target.click();
      assert.equal(destinations.at(-1), '/u_test/estudio#' + tab);
    }
    assert.equal(doc.getElementById('sidebarWsLabel')!.textContent, 'Consultório');
    assert.equal(selector.getAttribute('aria-expanded'), 'false');
  } finally {
    await window.happyDOM.close();
  }
});

test('O interceptor mantém método, corpo e cabeçalhos de Request no mesmo workspace', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const { transformSync } = await import('esbuild');
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'consultorio' };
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
    const { code } = transformSync(fs.readFileSync('src/client/core/fetch.ts', 'utf8'), {
      loader: 'ts',
    });
    window.eval(code);
    const request = new window.Request('https://unit.invalid/api/appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"id":1}',
    });
    const result = await (await window.fetch(request)).json();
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
      await window.fetch(new window.Request('https://elsewhere.invalid/api/appointments'))
    ).json();
    assert.deepEqual(external.headers, {});
  } finally {
    await window.happyDOM.close();
  }
});

test('Visão geral oferece o modal de primeiro workspace após confirmar a lista vazia', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: '' };
    const doc = window.document;
    const empty = doc.getElementById('overviewEmptyState')!;
    window.fetch = (async () => new window.Response(null, { status: 503 })) as any;
    await window.loadSidebarWorkspaces();
    assert.equal(empty.hidden, true);
    window.fetch = (async () => window.Response.json({ workspaces: [] })) as any;
    await window.loadSidebarWorkspaces();
    assert.equal(empty.hidden, false);
    assert.equal(doc.getElementById('overviewContent')!.hidden, true);
    const create = empty.querySelector('button')!;
    assert.equal(create.textContent, 'Criar primeiro workspace');
    create.click();
    const dialog = doc.querySelector<HTMLDialogElement>('#modalCreateWorkspace')!;
    assert.equal(dialog.open, true);
    assert.ok(dialog.querySelector('#newWorkspaceName[autofocus]'));
    dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }));
    assert.equal(dialog.open, false);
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
    window.eval(fs.readFileSync('public/js/inbox/core.js', 'utf8'));
    window.sessionStorage.setItem('pazo_entry_reveal', '1');
    window.document.documentElement.classList.add('pazo-entry-pending');
    window.revealAccountEntry();
    assert.ok(window.document.documentElement.classList.contains('pazo-entry-revealing'));
    assert.equal(timers[0].delay, 550);
    timers[0].callback();
    assert.equal(window.sessionStorage.getItem('pazo_entry_reveal'), null);
    assert.ok(!window.document.documentElement.classList.contains('pazo-entry-revealing'));
    window.matchMedia = (() => ({ matches: true })) as any;
    window.sessionStorage.setItem('pazo_entry_reveal', '1');
    assert.ok(INBOX_HTML.includes('/js/theme-init.js'));
    window.eval(fs.readFileSync('public/js/theme-init.js', 'utf8'));
    assert.ok(!window.document.documentElement.classList.contains('pazo-entry-pending'));
    window.revealAccountEntry();
    assert.equal(window.sessionStorage.getItem('pazo_entry_reveal'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Catálogo separa produtos e serviços e cadastra somente os campos do tipo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const items: any[] = [
      {
        id: 'avaliacao',
        kind: 'service',
        name: 'Avaliação',
        duration: '35 min',
        pricing: 'free',
        eligible: true,
        pending: [],
        professional_ids: [1],
      },
      {
        id: 'consulta',
        kind: 'service',
        name: 'Consulta',
        duration: '50 min',
        pricing: 'paid',
        price: '125.50',
        currency: 'EUR',
        eligible: false,
        pending: [],
        professional_ids: [1],
      },
      {
        id: 'revisao',
        kind: 'service',
        name: 'Revisão',
        duration: '25 min',
        pricing: 'paid',
        price: 'US$ 75',
        category: 'Legado',
        eligible: false,
        pending: ['Profissionais'],
        professional_ids: [],
      },
    ];
    const professionals = [{ id: 1, name: 'Ana' }];
    let submitted: any;
    let writes = 0;
    const notifications: Array<[string, string?]> = [];
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.showToast = (message: string, color?: string) => {
      notifications.push([message, color]);
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        if (path === '/api/catalog/revisao') {
          assert.deepEqual(JSON.parse(String(init.body)), { revision: 'primeira' });
          items.splice(
            items.findIndex((item) => item.id === 'revisao'),
            1,
          );
          return window.Response.json({ items, professionals, revision: 'servico-excluido' });
        }
        assert.match(path, /^\/api\/catalog\/produto-/);
        assert.deepEqual(JSON.parse(String(init.body)), { revision: 'segunda' });
        const id = path.split('/').at(-1);
        items.splice(
          items.findIndex((item) => item.id === id),
          1,
        );
        return window.Response.json({ items, professionals, revision: 'terceira' });
      }
      assert.equal(path, '/api/catalog');
      if (init?.method === 'POST') {
        writes++;
        submitted = JSON.parse(String(init.body));
        const pending = [
          ...(!submitted.price ? ['Preço'] : []),
          ...(submitted.no_checkout_url
            ? submitted.payment_instructions
              ? []
              : ['Como funciona o pagamento desse produto']
            : submitted.checkout_url
              ? []
              : ['Link de pagamento']),
        ];
        const item = {
          ...submitted,
          id: 'produto-' + items.length,
          eligible: !pending.length,
          pending,
          professional_ids: [],
        };
        items.push(item);
        return window.Response.json({ items, item, professionals, revision: 'segunda' });
      }
      return window.Response.json({ items, professionals, revision: 'primeira' });
    }) as any;
    window.selectNavigationTab('catalogo/servicos');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(
      Array.from(
        field('catalogTable').querySelectorAll('thead th'),
        (heading) => heading.textContent,
      ),
      ['Nome', 'Duração', 'Preço', 'Uso em regras'],
    );
    const serviceRows = field('catalogRows').querySelectorAll('tr');
    assert.deepEqual(
      Array.from(serviceRows[0].children, (cell) => cell.textContent?.trim()),
      ['Avaliação', '35 min', 'Gratuito', ''],
    );
    assert.ok(serviceRows[0].querySelector('[aria-label="Pronto para regras"]'));
    assert.match(serviceRows[1].textContent!, /EUR 125,50/);
    assert.ok(serviceRows[1].querySelector('[aria-label="Fora das regras"]'));
    assert.ok(serviceRows[2].querySelector('.pazo-catalog-pending'));
    assert.match(serviceRows[2].textContent!, /Informações incompletas/);
    serviceRows[2].querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    const serviceForm = field('catalogForm');
    assert.equal(serviceForm.querySelector<HTMLInputElement>('[name="price"]')!.value, '75');
    assert.equal(serviceForm.querySelector<HTMLSelectElement>('[name="currency"]')!.value, 'USD');
    click('cancelCatalogEdit');
    const removeService = field('catalogRows').querySelector<HTMLButtonElement>(
      '[data-catalog-delete="revisao"]',
    )!;
    assert.equal(removeService.getAttribute('aria-label'), 'Excluir Revisão');
    removeService.click();
    const serviceConfirmation = field('pazoConfirmDialog') as HTMLDialogElement;
    assert.match(
      serviceConfirmation.textContent!,
      /Excluir serviço\?.*O serviço “Revisão” será excluído/s,
    );
    serviceConfirmation.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(field('catalogRows').textContent!.includes('Revisão'));
    removeService.click();
    serviceConfirmation.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(!field('catalogRows').textContent!.includes('Revisão'));
    assert.deepEqual(notifications.pop(), ['Serviço excluído.', undefined]);
    click('createService');
    assert.match(field('catalogEditor').textContent!, /Profissionais que atendem.*Ana/s);
    const duration = serviceForm.querySelector<HTMLInputElement>('[name="duration"]')!;
    assert.equal(duration.type, 'text');
    assert.equal(duration.inputMode, 'numeric');
    assert.equal(duration.required, true);
    const modality = serviceForm.querySelector<HTMLSelectElement>('[name="modality"]')!;
    assert.equal(modality.required, true);
    modality.value = 'presencial';
    assert.equal(
      duration.dispatchEvent(new window.InputEvent('beforeinput', { data: 'a', cancelable: true })),
      false,
    );
    assert.equal(field('catalogForm').querySelector('[name="checkout_url"]'), null);
    assert.equal(field('catalogForm').querySelector('[name="no_checkout_url"]'), null);
    assert.equal(serviceForm.querySelector('[name="category"]'), null);
    const serviceHelp = Array.from(
      serviceForm.querySelectorAll<HTMLButtonElement>('[data-pazo-help-hover]'),
    );
    assert.deepEqual(
      serviceHelp.map((help) => help.previousElementSibling?.textContent),
      ['Nome', 'Descrição', 'Condição de pagamento'],
    );
    assert.equal(serviceHelp[2].textContent, 'i');
    serviceHelp[2].dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.match(
      document.querySelector('[role="tooltip"]')!.textContent!,
      /serviço gratuito.*presencial ou online/s,
    );
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const servicePricing = serviceForm.querySelector<HTMLSelectElement>('[name="pricing"]')!;
    const servicePrice = serviceForm.querySelector<HTMLInputElement>('[name="price"]')!;
    const serviceCurrency = serviceForm.querySelector<HTMLSelectElement>('[name="currency"]')!;
    assert.equal(serviceCurrency.value, 'BRL');
    assert.deepEqual(
      Array.from(serviceCurrency.options, (option) => option.value),
      ['BRL', 'USD', 'EUR'],
    );
    servicePricing.value = 'paid';
    servicePricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(servicePrice.required, true);
    assert.equal(
      servicePrice.dispatchEvent(
        new window.InputEvent('beforeinput', { data: 'R$', cancelable: true }),
      ),
      false,
    );
    servicePricing.value = 'free';
    servicePricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(servicePrice.disabled, true);
    assert.equal(serviceCurrency.disabled, true);
    window.selectNavigationTab('offers');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#catalogo/produtos');
    assert.equal(field('catalogStatus').textContent, 'Nenhum produto cadastrado.');
    click('createProduct');
    const form = field('catalogForm');
    const input = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    assert.equal(form.querySelector('[name="duration"]'), null);
    assert.equal(form.querySelector('[name="active"]'), null);
    assert.equal(form.querySelector('[name="category"]'), null);
    const helps = Array.from(form.querySelectorAll<HTMLButtonElement>('[data-pazo-help-hover]'));
    assert.deepEqual(
      helps.map((help) => help.previousElementSibling?.textContent),
      ['Nome', 'Descrição', 'Entrega ou retirada'],
    );
    for (const help of helps) assert.equal(help.type, 'button');
    const fulfillment = input('fulfillment');
    const fulfillmentHelp = helps[2];
    const fulfillmentLabel = fulfillmentHelp.previousElementSibling!;
    assert.equal(fulfillmentLabel.getAttribute('for'), fulfillment.id);
    const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
    const pointer = (target: EventTarget, type: string, pointerType = 'mouse') =>
      target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerType }));

    window.innerWidth = 288;
    pointer(fulfillmentHelp, 'pointerover');
    assert.match(tooltip()!.textContent!, /como o frete é calculado/);
    assert.equal(fulfillmentHelp.getAttribute('aria-describedby'), tooltip()!.id);
    assert.equal(tooltip()!.style.width, '264px');
    assert.equal(tooltip()!.style.left, '12px');
    pointer(fulfillmentHelp, 'pointerout');
    pointer(tooltip()!, 'pointerover');
    await window.happyDOM.whenAsyncComplete();
    assert.ok(tooltip());
    pointer(tooltip()!, 'pointerout');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(tooltip(), null);

    pointer(fulfillmentHelp, 'pointerover', 'touch');
    assert.equal(tooltip(), null);
    fulfillmentHelp.click();
    assert.ok(tooltip());
    pointer(fulfillment, 'pointerdown', 'touch');
    assert.equal(tooltip(), null);
    helps[0].focus();
    helps[0].click();
    assert.match(tooltip()!.textContent!, /clientes reconhecem o produto/);
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(tooltip(), null);
    assert.equal(document.activeElement, helps[0]);
    assert.equal(writes, 0);
    click('cancelCatalogEdit');
    assert.equal(
      Boolean((document.getElementById('pazoConfirmDialog') as HTMLDialogElement | null)?.open),
      false,
    );
    click('createProduct');

    const price = input('price');
    const currency = form.querySelector<HTMLSelectElement>('[name="currency"]')!;
    assert.equal(price.inputMode, 'decimal');
    assert.equal(currency.value, 'BRL');
    assert.deepEqual(
      Array.from(currency.options, (option) => option.value),
      ['BRL', 'USD', 'EUR'],
    );
    assert.equal(
      price.dispatchEvent(new window.InputEvent('beforeinput', { data: 'e', cancelable: true })),
      false,
    );
    price.value = '129,90';
    price.dispatchEvent(new window.Event('input', { bubbles: true }));
    price.value = '129,90abc';
    price.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(price.value, '129,90');
    currency.value = 'EUR';
    input('name').value = 'Álbum impresso';
    input('note').value = 'Álbum de fotos';
    input('fulfillment').value = 'Retirada na loja';
    input('checkout_url').value = 'https://example.test/album';
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 1);
    assert.equal(submitted.kind, 'physical');
    assert.equal(submitted.price, '129,90');
    assert.equal(submitted.currency, 'EUR');
    assert.equal(submitted.checkout_url, 'https://example.test/album');
    assert.equal(submitted.revision, 'primeira');
    assert.equal(submitted.checked, undefined);
    assert.equal(submitted.confirm_incomplete, undefined);
    assert.deepEqual(
      Array.from(
        field('catalogTable').querySelectorAll('thead th:not([hidden])'),
        (heading) => heading.textContent,
      ),
      ['Nome', 'Preço', 'Tipo', 'Uso em regras'],
    );
    const cells = Array.from(field('catalogRows').querySelectorAll('tr > *'));
    assert.deepEqual(
      cells.map((cell) => cell.textContent),
      ['Álbum impresso', 'EUR 129,90', 'Físico', ''],
    );
    assert.ok(cells[3].querySelector('.fa-circle-check[aria-label="Pronto para regras"]'));
    assert.deepEqual(notifications.pop(), ['Produto salvo.', undefined]);
    const labelSelector = 'label[for="catalog-product-fulfillment"]';
    field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    assert.equal(form.querySelector(labelSelector)!.textContent, 'Entrega ou retirada');
    assert.equal(input('fulfillment').value, 'Retirada na loja');
    click('cancelCatalogEdit');
    const deleteButton =
      field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-delete]')!;
    assert.match(deleteButton.getAttribute('aria-label')!, /Excluir Álbum impresso/);
    deleteButton.click();
    const deleteDialog = field('pazoConfirmDialog') as HTMLDialogElement;
    assert.equal(deleteDialog.open, true);
    deleteDialog.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(field('catalogRows').textContent!.includes('Álbum impresso'));
    deleteButton.click();
    deleteDialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('catalogStatus').textContent, 'Nenhum produto cadastrado.');
    assert.deepEqual(notifications.pop(), ['Produto excluído.', undefined]);

    click('createProduct');
    input('name').value = 'Guia digital';
    const kind = form.querySelector<HTMLSelectElement>('[name="kind"]')!;
    const access = input('fulfillment');
    const accessLabel = form.querySelector(labelSelector)!;
    const accessHelp = accessLabel.nextElementSibling as HTMLButtonElement;
    access.value = 'Por e-mail';
    accessHelp.click();
    kind.value = 'digital';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(tooltip(), null);
    assert.equal(accessLabel.textContent, 'Como o cliente recebe o acesso');
    assert.equal(form.querySelectorAll('[name="fulfillment"]').length, 1);
    assert.equal(access.value, 'Por e-mail');
    accessHelp.click();
    assert.match(tooltip()!.textContent!, /confirmação do pagamento/);
    kind.value = 'physical';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(accessLabel.textContent, 'Entrega ou retirada');
    assert.equal(access.value, 'Por e-mail');
    kind.value = 'digital';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    const noCheckoutUrl = input('no_checkout_url');
    const checkoutUrl = input('checkout_url');
    const paymentInstructions = form.querySelector<HTMLTextAreaElement>(
      '[name="payment_instructions"]',
    )!;
    assert.equal(checkoutUrl.disabled, false);
    assert.equal(paymentInstructions.parentElement!.hidden, true);
    checkoutUrl.value = 'https://example.test/guia';
    noCheckoutUrl.click();
    assert.equal(checkoutUrl.disabled, true);
    assert.equal(paymentInstructions.disabled, false);
    assert.equal(paymentInstructions.parentElement!.hidden, false);
    assert.equal(
      paymentInstructions.parentElement!.textContent,
      'Como funciona o pagamento desse produto',
    );
    paymentInstructions.value = 'Pague por Pix após a confirmação.';
    noCheckoutUrl.click();
    assert.equal(checkoutUrl.disabled, false);
    assert.equal(checkoutUrl.value, 'https://example.test/guia');
    assert.equal(paymentInstructions.disabled, true);
    assert.equal(paymentInstructions.parentElement!.hidden, true);
    noCheckoutUrl.click();
    click('saveCatalogItem');
    const dialog = field('pazoConfirmDialog') as HTMLDialogElement;
    assert.equal(dialog.open, true);
    assert.match(dialog.textContent!, /Informações incompletas.*indisponível para uso em regras/s);
    assert.equal(writes, 1);
    dialog.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 1);
    assert.equal(input('name').value, 'Guia digital');
    click('saveCatalogItem');
    dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 2);
    assert.equal(submitted.confirm_incomplete, true);
    assert.equal(submitted.no_checkout_url, true);
    assert.equal(submitted.payment_instructions, 'Pague por Pix após a confirmação.');
    assert.equal(submitted.checkout_url, undefined);
    assert.match(
      field('catalogRows').textContent!,
      /Guia digital.*Digital.*Informações incompletas/s,
    );
    assert.ok(field('catalogRows').querySelector('.fa-triangle-exclamation.pazo-catalog-pending'));
    assert.deepEqual(notifications.pop(), ['Produto salvo.', undefined]);
    field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    assert.equal(form.querySelector(labelSelector)!.textContent, 'Como o cliente recebe o acesso');
    assert.equal(input('fulfillment').value, 'Por e-mail');
    assert.equal(input('no_checkout_url').checked, true);
    assert.equal(input('checkout_url').disabled, true);
    assert.equal(input('payment_instructions').value, 'Pague por Pix após a confirmação.');
  } finally {
    await window.happyDOM.close();
  }
});

test('Automatic status refresh handles transport failures without false save errors and recovers', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const toasts: string[] = [];
    window.showToast = (message: string) => toasts.push(message);
    window.console.warn = () => {};
    window.eval(fs.readFileSync('public/js/inbox/onboarding.js', 'utf8'));
    window.renderOnboarding = () => {};
    let billingCalls = 0;
    window.loadBilling = async () => {
      billingCalls++;
    };
    window.fetch = (async () => new window.Response('{}', { status: 500 })) as any;
    assert.equal(await window.loadOnboarding({ background: true }), false);
    assert.deepEqual(toasts, []);
    window.fetch = (async () =>
      new window.Response(JSON.stringify({ access: { can_read_history: false } }), {
        status: 200,
      })) as any;
    assert.equal(await window.loadOnboarding(), true);
    billingCalls = 0;
    const field = window.document.getElementById('wsEditName') as any;
    field.value = 'Alteração ainda não salva';
    window.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as any;
    assert.equal(await window.loadOnboarding({ background: true }), false);
    assert.deepEqual(toasts, []);
    assert.ok(
      window.document
        .getElementById('onboardingRefreshNotice')!
        .textContent.includes('temporariamente indisponível'),
    );
    assert.equal(field.value, 'Alteração ainda não salva');
    for (const status of [429, 503]) {
      window.fetch = (async () => new window.Response('{}', { status })) as any;
      await window.loadOnboarding({ background: true });
      assert.equal(toasts.length, 0);
    }
    window.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as any;
    await window.loadOnboarding();
    assert.equal(toasts.length, 1);
    assert.ok(toasts[0].includes('Verifique sua conexão'));
    assert.ok(!toasts[0].includes('Failed to fetch'));
    for (const status of [401, 403]) {
      window.fetch = (async () => new window.Response('{}', { status })) as any;
      await window.loadOnboarding({ background: true });
      assert.equal(toasts.length, status === 401 ? 2 : 3);
    }
    window.fetch = (async () =>
      new window.Response(JSON.stringify({ access: { can_read_history: false } }), {
        status: 200,
      })) as any;
    assert.equal(await window.loadOnboarding({ background: true }), true);
    assert.ok(
      window.document.getElementById('onboardingRefreshNotice')!.classList.contains('hidden'),
    );
    assert.equal(billingCalls, 0);
    let resolve!: (response: any) => void,
      calls = 0;
    window.fetch = (() => {
      calls++;
      return new Promise((r) => (resolve = r));
    }) as any;
    const pending = window.loadOnboarding({ background: true });
    assert.equal(await window.loadOnboarding({ background: true }), false);
    assert.equal(calls, 1);
    resolve(
      new window.Response(JSON.stringify({ access: { can_read_history: false } }), { status: 200 }),
    );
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
    const timed = window.loadOnboarding({ background: true });
    timers[0]();
    assert.equal(await timed, false);
    window.setTimeout = originalTimeout;
    assert.equal(toasts.length, 3);
  } finally {
    await window.happyDOM.close();
  }
});

test('Returning to email requires a new code before setting a password', async () => {
  const window = await dom(REGISTER_HTML, ['public/js/ui.js', 'public/js/auth-pages.js']);
  try {
    window.fetch = (async (url: string) =>
      new window.Response(
        JSON.stringify(
          url.endsWith('/verify')
            ? { success: true, verificationToken: 'token' }
            : { success: true },
        ),
        { status: 200 },
      )) as any;
    const field = (id: string) => window.document.getElementById(id) as any;
    field('email').value = 'pessoa@example.test';
    await window.nextQuizStep();
    field('verificationCode').value = '123456';
    await window.nextQuizStep();
    window.previousQuizStep();
    assert.equal(field('quizStepLabel').textContent, 'Etapa 2 de 3');
    window.previousQuizStep();
    assert.equal(field('quizStepLabel').textContent, 'Etapa 1 de 3');
    assert.equal(field('email').value, 'pessoa@example.test');
  } finally {
    await window.happyDOM.close();
  }
});

test('Account popover opens below the header button and contains the theme control', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    window.eval(fs.readFileSync('public/js/inbox/core.js', 'utf8'));
    const menu = window.document.getElementById('accountQuickMenu') as any,
      trigger = window.document.getElementById('accountMenuTrigger') as any;
    trigger.getBoundingClientRect = () => new window.DOMRect(window.innerWidth - 60, 6, 48, 36);
    window.toggleAccountMenu();
    assert.equal(menu.style.top, '50px');
    assert.equal(menu.style.right, '12px');
    assert.equal(menu.style.maxHeight, window.innerHeight - 58 + 'px');
    assert.ok(menu.querySelector('[data-account-action="toggle-theme"]'));
    assert.ok(
      !window.document.querySelector('.pazo-sidebar-footer [data-account-action="toggle-theme"]'),
    );
    window.document.documentElement.classList.remove('dark');
    window.updateAccountThemeLabel();
    assert.equal(window.document.getElementById('accountThemeLabel')!.textContent, 'Modo escuro');
    window.toggleTheme();
    window.updateAccountThemeLabel();
    assert.equal(window.document.getElementById('accountThemeLabel')!.textContent, 'Modo claro');
  } finally {
    await window.happyDOM.close();
  }
});

test('Plans and payment controls belong to their own page', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const home = window.document.getElementById('viewRules')!,
      plan = window.document.getElementById('viewPlan')!;
    for (const id of [
      'plano',
      'billingAvailability',
      'billingValidity',
      'checkout-free',
      'checkout-pro',
      'checkout-ultra',
      'billingPortal',
    ]) {
      assert.ok(plan.querySelector('#' + id));
      assert.equal(home.querySelector('#' + id), null);
    }
    assert.equal(
      window.document.querySelector('[data-nav-tab="regras"] span')!.textContent,
      'Regras',
    );
    assert.ok(window.document.querySelector('#accountQuickMenu [data-nav-tab="plan"]'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Plano pago esconde a própria contratação e o Free, e mantém o Ultra disponível', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  try {
    const data = {
      enabled: true,
      environment: 'sandbox',
      plan: 'pro',
      plans: PLANS,
      selected: true,
      has_subscription: true,
      status: 'active',
      auto_renew: true,
      renewal_canceled: false,
      can_open_portal: true,
      can_manage_payment_method: true,
      can_select_free: false,
      ends_at: '2026-12-02T16:30:00Z',
      pending: null as any,
    };
    window.eval(
      'var currentUser={canManageWorkspace:true,canManageBilling:true}; var showToast=()=>{};',
    );
    window.fetch = (async () => new Response(JSON.stringify(data))) as any;
    await window.loadBilling();
    const node = (id: string) => window.document.getElementById(id)!;
    assert.ok(node('checkout-pro').classList.contains('hidden'));
    assert.ok(node('checkout-free').classList.contains('hidden'));
    assert.equal(node('checkout-free').querySelector('button')!.disabled, true);
    assert.ok(!node('checkout-ultra').classList.contains('hidden'));
    const ultraActions = node('checkout-ultra').querySelectorAll('button');
    assert.equal(ultraActions.length, 1);
    assert.equal(ultraActions[0].getAttribute('data-plan-action'), 'checkout');
    assert.equal(ultraActions[0].disabled, false);
    assert.equal(node('planOffers').dataset.cycle, 'yearly');
    const ultraPrice = window.document.querySelector('[data-plan="ultra"] [data-yearly]')!;
    assert.equal(ultraPrice.textContent, '414,17');
    assert.doesNotMatch(node('planOffers').textContent, /1\.188|2\.388|em uma cobrança/);
    let frame: FrameRequestCallback;
    window.requestAnimationFrame = (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    };
    window.cancelAnimationFrame = () => {};
    window.setPlanCycle('monthly');
    await window.loadBilling();
    assert.equal(node('planOffers').dataset.cycle, 'monthly');
    frame!(0);
    frame!(160);
    assert.ok(Number(ultraPrice.textContent) > 414 && Number(ultraPrice.textContent) < 497);
    frame!(320);
    assert.equal(ultraPrice.textContent, '497');
    window.setPlanCycle('yearly');
    frame!(400);
    frame!(720);
    assert.equal(ultraPrice.textContent, '414,17');
    assert.ok(node('billingValidity').textContent.includes('13:30'));
    assert.equal(node('billingNextLabel').textContent, 'Próxima renovação do Pro');
    assert.equal(node('billingPortal').textContent, 'Gerenciar cobrança na Stripe');
    assert.equal(node('billingUpdatePaymentMethod').textContent, 'Alterar cartão');
    assert.equal(node('billingRenewalAction').textContent, 'Desativar renovação');
    data.pending = { plan: 'ultra', effective_at: data.ends_at, status: 'applied' };
    await window.loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Troca agendada para o Ultra');
    assert.ok(node('checkout-ultra').classList.contains('hidden'));
    assert.equal(node('plan-ultra-badge').textContent, 'Troca agendada');
    data.auto_renew = false;
    data.renewal_canceled = true;
    data.pending = null;
    await window.loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Renovação desativada');
    assert.match(node('billingNextDetails').textContent, /sem nova cobrança automática/);
    assert.equal(node('billingRenewalAction').textContent, 'Reativar renovação');
    assert.ok(!node('viewPlan').textContent.toLowerCase().includes('assinatura'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Checkout em card flutuante abre no próprio painel, monta Stripe Payment Element e confirma localmente', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  try {
    const requests: any[] = [];
    let billingState: any = {
      enabled: true,
      environment: 'sandbox',
      publishable_key: 'pk_test_mock',
      plans: PLANS,
      plan: 'free',
      selected: false,
      has_subscription: false,
      can_open_portal: false,
      can_manage_payment_method: false,
      can_select_free: true,
      ends_at: null,
      pending: null,
    };
    let mountedTarget = '',
      confirmedCalls = 0;
    window.eval(
      'var currentUser={canManageWorkspace:true,canManageBilling:true}; var showToast=()=>{};',
    );
    window.Stripe = (key: string) => ({
      initCheckoutElementsSdk: async ({ clientSecret }: any) => {
        assert.equal(key, 'pk_test_mock');
        assert.equal(clientSecret, 'cs_test_secret');
        return {
          createPaymentElement: () => ({
            mount: (selector: string) => {
              mountedTarget = selector;
            },
            destroy() {},
          }),
          loadActions: async () => ({
            actions: {
              confirm: async ({ redirect }: any) => {
                assert.equal(redirect, 'if_required');
                confirmedCalls++;
                return {};
              },
            },
          }),
        };
      },
    });
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/billing') return new Response(JSON.stringify(billingState));
      const body = JSON.parse(String(init?.body || '{}'));
      requests.push({ url, ...body });
      if (url === '/api/billing/preview')
        return new Response(
          JSON.stringify({
            plan: 'pro',
            offer_id: 'pro-v1',
            cycle: body.cycle,
            amount: PLANS.pro[body.cycle as 'monthly' | 'yearly'],
            scheduled: false,
          }),
        );
      if (url === '/api/billing/checkout')
        return new Response(
          JSON.stringify({
            sessionId: 'cs_test_123',
            clientSecret: 'cs_test_secret',
            publishableKey: 'pk_test_mock',
            environment: 'sandbox',
          }),
        );
      if (url === '/api/billing/confirm') {
        billingState = {
          ...billingState,
          plan: 'pro',
          billing_cycle: 'yearly',
          selected: true,
          has_subscription: true,
          ends_at: '2027-12-01T00:00:00Z',
        };
        return new Response(
          JSON.stringify({ confirmed: true, plan: 'pro', ends_at: '2027-12-01T00:00:00Z' }),
        );
      }
      throw new Error('Unexpected fetch ' + url);
    }) as any;

    await window.loadBilling();
    await window.openPazoCheckout('pro');
    const modal = window.document.getElementById('billingCheckoutModal')!;
    assert.ok(!modal.classList.contains('hidden'));
    assert.equal(mountedTarget, '#billingPaymentElement');
    assert.ok(
      !window.document.getElementById('billingPaymentElementWrap')!.classList.contains('hidden'),
    );
    assert.deepEqual(requests, [
      { url: '/api/billing/preview', plan: 'pro', cycle: 'yearly' },
      { url: '/api/billing/checkout', plan: 'pro', cycle: 'yearly', offer_id: 'pro-v1' },
    ]);

    await window.submitBillingCheckout();
    assert.equal(confirmedCalls, 1);
    assert.deepEqual(requests.at(-1), { url: '/api/billing/confirm', session_id: 'cs_test_123' });
    assert.ok(modal.classList.contains('hidden'));
    assert.equal(window.document.getElementById('billingCurrentPlan')!.textContent, 'Plano Pro');
  } finally {
    await window.happyDOM.close();
  }
});

test('Troca agendada e atualização de cartão funcionam via cards flutuantes sem sair do painel', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/billing.js']);
  try {
    const requests: any[] = [];
    let setupConfirmed = 0;
    const billingState = {
      enabled: true,
      environment: 'sandbox',
      publishable_key: 'pk_test_mock',
      plans: PLANS,
      plan: 'pro',
      billing_cycle: 'monthly',
      selected: true,
      has_subscription: true,
      status: 'active',
      auto_renew: true,
      can_open_portal: true,
      can_manage_payment_method: true,
      can_select_free: false,
      ends_at: '2026-12-30T12:00:00Z',
      pending: null,
    };
    window.eval(
      'var currentUser={canManageWorkspace:true,canManageBilling:true}; var showToast=()=>{};',
    );
    window.Stripe = () => ({
      elements: () => ({ create: () => ({ mount() {}, destroy() {} }) }),
      confirmSetup: async ({ redirect }: any) => {
        assert.equal(redirect, 'if_required');
        setupConfirmed++;
        return { setupIntent: { id: 'seti_test_1' } };
      },
    });
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url === '/api/billing') return new Response(JSON.stringify(billingState));
      const body = JSON.parse(String(init?.body || '{}'));
      requests.push({ url, ...body });
      if (url === '/api/billing/preview')
        return new Response(
          JSON.stringify({
            plan: 'ultra',
            offer_id: 'ultra-v1',
            cycle: 'yearly',
            amount: 497000,
            next_amount: 497000,
            scheduled: true,
            effective_at: billingState.ends_at,
            fingerprint: 'fp_test',
          }),
        );
      if (url === '/api/billing/checkout')
        return new Response(
          JSON.stringify({ success: true, scheduled: true, effective_at: billingState.ends_at }),
        );
      if (url === '/api/billing/payment-method')
        return new Response(
          JSON.stringify({
            setupIntentId: 'seti_test_1',
            clientSecret: 'seti_secret',
            publishableKey: 'pk_test_mock',
            environment: 'sandbox',
          }),
        );
      if (url === '/api/billing/payment-method/confirm')
        return new Response(JSON.stringify({ success: true }));
      throw new Error('Unexpected fetch ' + url);
    }) as any;

    await window.loadBilling();
    await window.openPazoCheckout('ultra');
    assert.ok(
      !window.document.getElementById('billingCheckoutModal')!.classList.contains('hidden'),
    );
    assert.ok(
      window.document.getElementById('billingPaymentElementWrap')!.classList.contains('hidden'),
    );
    await window.submitBillingCheckout();
    assert.deepEqual(requests.slice(0, 2), [
      { url: '/api/billing/preview', plan: 'ultra', cycle: 'yearly' },
      {
        url: '/api/billing/checkout',
        plan: 'ultra',
        cycle: 'yearly',
        offer_id: 'ultra-v1',
        fingerprint: 'fp_test',
      },
    ]);
    assert.ok(window.document.getElementById('billingCheckoutModal')!.classList.contains('hidden'));

    await window.openPaymentMethodModal();
    const pmModal = window.document.getElementById('billingPaymentMethodModal')!;
    assert.ok(!pmModal.classList.contains('hidden'));
    await window.submitPaymentMethodModal();
    assert.equal(setupConfirmed, 1);
    assert.deepEqual(requests.at(-1), {
      url: '/api/billing/payment-method/confirm',
      setup_intent_id: 'seti_test_1',
    });
    assert.ok(pmModal.classList.contains('hidden'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Limite no modal preserva a criação e oferece Plano apenas em negócio próprio', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js']);
  try {
    const own = { id: 'one', slug: 'ws_own', is_owner: true };
    const other = { id: 'two', slug: 'ws_other', is_owner: true };
    const invited = { id: 'member', slug: 'ws_member', is_owner: false };
    let workspaces = [other, own, invited];
    const sent: any[] = [];
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: own.slug };
    window.fetch = (async (_input: unknown, init?: RequestInit) => {
      if (init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        return new window.Response(
          JSON.stringify({
            code: 'WORKSPACE_LIMIT_REACHED',
            error: 'O plano Free permite até 1 workspace ativo.',
          }),
          { status: 403 },
        );
      }
      return new window.Response(JSON.stringify({ workspaces, userSlug: 'u_test' }));
    }) as any;
    window.openCreateWorkspaceModal();
    const name = window.document.getElementById('newWorkspaceName') as any;
    const link = window.document.getElementById('createWsPlanLink') as any;
    assert.equal(
      window.document.getElementById('newWorkspaceHealth'),
      null,
      'Checkbox de saúde removido do modal de workspace',
    );
    name.value = 'Segundo negócio';
    await window.handleCreateWorkspaceSubmit(null);
    assert.equal(name.value, 'Segundo negócio');
    assert.deepEqual(sent[0], {
      name: 'Segundo negócio',
      modules: { agenda: true, tracking: true, crm: true, followup: false, health: false },
    });
    assert.match(
      window.document.getElementById('createWsErrorText')!.textContent,
      /Free.*1 workspace ativo/,
    );
    assert.equal(link.getAttribute('href'), '/u_test/ws_own#plan');
    assert.equal(link.classList.contains('hidden'), false);

    window.__PAZO_CONTEXT__.workspaceSlug = invited.slug;
    await window.handleCreateWorkspaceSubmit(null);
    assert.equal(link.getAttribute('href'), '/u_test/ws_other#plan');
    workspaces = [invited];
    await window.handleCreateWorkspaceSubmit(null);
    assert.equal(link.classList.contains('hidden'), true);
    assert.equal(
      !window.document.querySelector<HTMLDialogElement>('#modalCreateWorkspace')!.open,
      false,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Cartão vincula qualquer funil sem alterar seleção da simulação', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/training.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    const requests: any[] = [];
    const settings = { rule_id: null as string | null, allow_catalog_actions: false };
    const instagramSettings = { ...settings };
    let hasFunnels = false;
    const funnels = [
      { id: 'vender', name: 'Venda', objective_type: 'sell_link', active: true },
      { id: 'suporte', name: 'Suporte', objective_type: 'support_triage', active: true },
      { id: 'inativo', name: 'Desativado', objective_type: 'schedule_service', active: false },
    ];
    window.currentUser = { tenantId: 'test', canManageWorkspace: true };
    const whatsapp = { can_simulate: true, rule: funnels[0] };
    window.currentAccess = { modules: { agenda: false }, channels: { whatsapp } };
    window.loadOnboarding = async () => {
      whatsapp.rule = funnels.find((funnel) => funnel.id === settings.rule_id)!;
      window.refreshAttendanceSimulation();
      return true;
    };
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        requests.push(patch);
        if ('rule_id' in patch) settings.rule_id = patch.rule_id;
        if ('allow_catalog_actions' in patch)
          settings.allow_catalog_actions = patch.allow_catalog_actions;
        return window.Response.json({ success: true, config: settings });
      }
      return window.Response.json(
        url === '/api/rules'
          ? { rules: hasFunnels ? funnels : [] }
          : { config: url.includes('/instagram/') ? instagramSettings : settings },
      );
    }) as any;
    const field = (id: string) => window.document.getElementById(id) as any;
    await window.loadRuleChannels();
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
    settings.rule_id = 'vender';
    instagramSettings.rule_id = 'vender';
    await window.loadRuleChannels();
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
    assert.deepEqual(requests, [{ allow_catalog_actions: true }]);
    assert.equal(field('channelRule').value, 'vender');
    assert.equal(field('allowCatalogActions-instagram').checked, false);
    assert.ok(field('channelRule').querySelector('option[value=inativo]'));
    window.refreshSimulationRules(funnels);
    field('simulationRuleSelect').value = 'vender';
    field('simulationRuleSelect').dispatchEvent(new window.Event('change'));
    assert.equal(field('simulationInput').disabled, false);
    field('channelRule').value = 'suporte';
    field('channelRule').dispatchEvent(new window.Event('change'));
    assert.match(field('ruleBindingHint').textContent, /Salve a seleção/);
    assert.match(field('whatsappSavedRule').textContent, /Em uso: Venda · Vender produto/);
    assert.match(field('instagramSavedRule').textContent, /Em uso: Venda · Vender produto/);
    assert.equal(window.hasPendingRule('whatsapp'), true);
    assert.equal(window.hasPendingRule('instagram'), false);
    assert.equal(field('simulationInput').disabled, false);
    assert.equal(field('simulationRule').textContent, 'Venda');
    field('ruleBindingForm').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(requests, [
      { allow_catalog_actions: true },
      { rule_id: 'suporte', previous_rule_id: 'vender' },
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
    'public/js/inbox/training.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    const state = { enabled: false, ready: false, connected: false, blockers: ['rule'] };
    window.currentAccess = { modules: {}, channels: { whatsapp: state, instagram: state } };
    window.loadOnboarding = async () => true;
    let savedName: string;
    window.showToast = () => {};
    window.fetch = (async (path: string, init?: RequestInit) => {
      const rule = {
        id: 'f1',
        name: 'Regra',
        objective_type: 'schedule_service',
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
      if (path === '/api/rules') return window.Response.json({ rules: [rule] });
      if (path === '/api/rules/f1') return window.Response.json({ rule });
      return window.Response.json({ config: { rule_id: 'f1' } });
    }) as any;
    for (const channel of ['whatsapp', 'instagram']) {
      window.selectNavigationTab('ativacao', { returnChannel: channel });
      await window.happyDOM.whenAsyncComplete();
      const suffix = channel === 'instagram' ? '-instagram' : '';
      window.document
        .querySelector<HTMLButtonElement>('#ruleBindingForm' + suffix + ' [data-edit-linked-rule]')!
        .click();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.location.hash, '#regras');
      assert.equal(window.document.getElementById('ruleEditor')!.hidden, false);
      assert.equal(window.document.getElementById('ruleObjectiveForm')!.hidden, true);
      assert.equal(window.document.getElementById('ruleEditorHeading')!.textContent, 'Regra');
      (window.document.getElementById('cancelRuleDetails') as HTMLButtonElement).click();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.location.hash, '#ativacao');
      assert.equal(window.document.getElementById(channel + 'RuleCard')!.hidden, false);
      assert.equal(window.document.activeElement?.id, 'channelRule' + suffix);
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
    assert.equal(window.location.hash, '#ativacao');
    assert.equal(window.document.activeElement?.id, 'channelRule-instagram');
  } finally {
    await window.happyDOM.close();
  }
});

test('Criação pelo catálogo abre em Funis e salva sem vínculo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/training.js',
    'public/js/inbox/rules.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'test' };
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: {} };
    window.loadOnboarding = async () => true;
    let rules: any[] = [];
    const writes: { path: string; method: string; body: any }[] = [];
    window.fetch = (async (path: string, init?: RequestInit) => {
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
      if (init?.method) {
        const body = JSON.parse(String(init.body));
        writes.push({ path, method: init.method, body });
        const rule = { ...body, id: 'novo', channels: [] };
        rules = [rule];
        return window.Response.json({ rule }, { status: 201 });
      }
      return window.Response.json(path === '/api/rules' ? { rules } : { config: {} });
    }) as any;

    const field = (id: string) => window.document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const setTimeout = window.setTimeout.bind(window);
    let dismissToast: () => void;
    window.setTimeout = ((task: () => void, delay: number) => {
      if (delay !== 3000) return setTimeout(task, delay);
      dismissToast = task;
      return 0;
    }) as typeof window.setTimeout;
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    const directory = field('ruleDirectory');
    assert.equal(directory.getAttribute('aria-labelledby'), 'ruleDirectoryHeading');
    assert.equal(directory.querySelector('h2')?.textContent, 'Regras cadastradas');
    assert.ok(directory.querySelector('header')?.contains(field('createRule')));
    assert.ok(directory.contains(field('ruleStatus')));
    assert.ok(directory.contains(field('ruleTable')));
    assert.equal(directory.nextElementSibling?.id, 'attendanceSimulation');
    assert.equal(field('ruleTable').hidden, true);
    assert.equal(field('ruleStatus').textContent, 'Nenhuma regra cadastrada.');
    click('createRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#regras');
    assert.equal(field('ruleStep').textContent, 'Passo 1 de 2');
    const objective = field('ruleObjectiveForm').querySelector(
      'input[value="schedule_service"]',
    ) as HTMLInputElement;
    objective.checked = true;
    click('continueRuleObjective');
    assert.equal(field('ruleStep').textContent, 'Passo 2 de 2');
    assert.equal(field('saveRule').textContent, 'Criar regra');
    const pricing = field('ruleServicePricing') as HTMLSelectElement;
    pricing.value = 'free';
    pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    field('ruleConfig').querySelector<HTMLInputElement>('[data-catalog-choice]')!.checked = true;
    const name = field('ruleDetailsForm').querySelector('[name="name"]') as HTMLInputElement;
    name.value = 'Avaliação gratuita';
    const behavior = field('ruleBehavior');
    assert.equal(behavior.hidden, true);
    click('ruleBehaviorTab');
    assert.equal(behavior.hidden, false);
    (behavior.querySelector('[name="tone"]') as HTMLSelectElement).value = 'clinico';
    (behavior.querySelector('[name="response_delay_seconds"]') as HTMLInputElement).value = '0';
    (behavior.querySelector('[name="emoji_style"]') as HTMLTextAreaElement).value =
      'Use poucos emojis.';
    assert.equal(
      (behavior.querySelector('[data-pricing-behavior-field]') as HTMLElement).hidden,
      true,
    );
    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#regras');
    assert.equal(field('ruleOverview').hidden, false);
    assert.equal(field('ruleStatus').hidden, true);
    assert.equal(field('toastMsg').textContent, 'Criação da regra concluída');
    assert.equal(field('toastNotification').classList.contains('opacity-0'), false);
    assert.ok(dismissToast);
    dismissToast();
    assert.equal(field('toastNotification').classList.contains('opacity-0'), true);
    assert.equal(field('ruleList').querySelector('button')!.textContent, 'Avaliação gratuita');
    assert.equal(
      field('simulationRuleSelect').querySelector('option[value="novo"]')!.textContent,
      'Avaliação gratuita',
    );
    assert.equal((field('channelRule') as HTMLSelectElement).value, '');
    assert.equal((field('channelRule-instagram') as HTMLSelectElement).value, '');

    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], {
      path: '/api/rules',
      method: 'POST',
      body: {
        name: 'Avaliação gratuita',
        objective_type: 'schedule_service',
        steps: { service_ids: ['avaliacao'], objections: [], faq_items: [] },
        behavior: {
          tone: 'clinico',
          response_delay_seconds: 0,
          emoji_style: 'Use poucos emojis.',
          unfilled_fallback: 'aguardar_especialista',
        },
      },
    });
  } finally {
    await window.happyDOM.close();
  }
});

test('Lista de funis mostra objetivos e canais e abre direto na edição', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const rule = {
      ...handoffRule,
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      behavior: {
        price_strategy: 'avaliacao',
        unfilled_fallback: 'contato_suporte',
        handoff_phone: '11912345678',
      },
      channels: [
        { channel: 'whatsapp', enabled: false, allow_catalog_actions: false },
        { channel: 'instagram', enabled: true, allow_catalog_actions: true },
      ],
    };
    const records = [
      { ...serviceRule, id: 'particular', name: 'Particular', channels: [] },
      rule,
      { ...triageRule, id: 'suporte', name: 'Ágil', channels: [] },
    ];
    const writes: any[] = [];
    const deletions: any[] = [];
    let refuseSave = true;
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: {} };
    window.loadOnboarding = async () => true;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        const body = JSON.parse(String(init.body));
        deletions.push(body);
        if (!body.confirmation) {
          return window.Response.json(
            {
              code: 'RULE_DELETE_CONFIRMATION',
              confirmation: 'delete-token',
              channels: rule.channels,
            },
            { status: 409 },
          );
        }
        records.splice(records.indexOf(rule), 1);
        return window.Response.json({ success: true });
      }
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (refuseSave)
          return window.Response.json(
            { error: 'A regra mudou. Atualize os dados.' },
            { status: 409 },
          );
        if (!body.confirmation) {
          return window.Response.json(
            {
              code: 'RULE_CONFIRMATION',
              confirmation: 'token',
              impact: [{ channel: 'instagram', pauses: true }],
            },
            { status: 409 },
          );
        }
        return window.Response.json({ rule: { ...rule, ...body } });
      }
      return window.Response.json(path === '/api/rules' ? { rules: records } : { rule });
    }) as any;
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    const rows = [...field('ruleList').querySelectorAll('tr')];
    assert.deepEqual(
      rows.map((row) => row.querySelector('button')!.textContent),
      ['Ágil', 'Implantes', 'Particular'],
    );
    assert.equal(rows[1].cells[1].textContent, 'Qualificar e encaminhar');
    assert.match(
      rows[1].cells[2].textContent!,
      /WhatsApp · IA desabilitada.*Instagram · IA habilitada.*ações fora da regra/,
    );
    assert.equal(rows[2].cells[2].textContent, 'Sem canal vinculado');
    assert.match(rows[1].cells[3].textContent!, /\d{2}\/\d{2}\/\d{4}/);
    assert.equal(field('ruleList').textContent!.includes('Excluir'), false);
    rows[1].querySelector('button')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditorHeading').textContent, 'Implantes');
    assert.equal(field('ruleObjectiveForm').hidden, true);
    assert.equal(field('ruleConfig').hidden, false);
    assert.equal(field('ruleBehavior').hidden, true);
    assert.equal(field('deleteRule').hidden, false);
    assert.equal(field('saveRule').textContent, 'Salvar alterações');
    click('ruleBehaviorTab');
    const pricingCard = field('ruleBehavior').querySelector<HTMLElement>(
      '[data-pricing-handoff-card]',
    )!;
    assert.equal(pricingCard.hidden, true);
    assert.equal(
      pricingCard.querySelector<HTMLInputElement>('[name="handoff_phone"]')!.disabled,
      true,
    );

    click('ruleConfigTab');
    field('ruleConfigTab').focus();
    field('ruleConfigTab').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    assert.equal(field('ruleReplies').hidden, false);
    assert.equal(document.activeElement, field('ruleRepliesTab'));
    field('ruleReplies').querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    const question = field('ruleReplies').querySelector<HTMLTextAreaElement>(
      '[data-playbook-field="question"]',
    )!;
    const answer = field('ruleReplies').querySelector<HTMLTextAreaElement>(
      '[data-playbook-field="answer"]',
    )!;
    question.value = 'Qual é o prazo?';
    question.dispatchEvent(new window.Event('input', { bubbles: true }));
    click('ruleConfigTab');
    click('saveRule');
    assert.equal(field('ruleReplies').hidden, false);
    assert.equal(document.activeElement, answer);
    assert.equal(writes.length, 0);
    assert.equal(question.value, 'Qual é o prazo?');
    answer.value = 'Dois dias.';
    answer.dispatchEvent(new window.Event('input', { bubbles: true }));
    click('cancelRuleDetails');
    assert.match(field('pazoConfirmDialog').textContent!, /Descartar alterações/);
    field('pazoConfirmDialog').dispatchEvent(new window.Event('cancel', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditor').hidden, false);

    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditor').hidden, false);
    assert.equal(field('ruleEditorError').textContent, 'A regra mudou. Atualize os dados.');
    assert.equal(answer.value, 'Dois dias.');
    refuseSave = false;
    const setTimeout = window.setTimeout.bind(window);
    let dismissToast: () => void;
    window.setTimeout = ((task: () => void, delay: number) => {
      if (delay !== 3000) return setTimeout(task, delay);
      dismissToast = task;
      return 0;
    }) as typeof window.setTimeout;
    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.match(field('pazoConfirmDialog').textContent!, /Instagram · A IA será pausada/);
    const confirm = [...field('pazoConfirmDialog').querySelectorAll('button')].find(
      (button) => button.textContent === 'Aplicar mudança',
    )!;
    confirm.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes.length, 3);
    assert.equal(writes[2].confirmation, 'token');
    assert.deepEqual(writes[2].steps.faq_items, [
      { question: 'Qual é o prazo?', answer: 'Dois dias.' },
    ]);
    assert.deepEqual(writes[2].behavior, rule.behavior);
    assert.equal(field('ruleOverview').hidden, false);
    assert.equal(field('ruleStatus').hidden, true);
    assert.equal(field('toastMsg').textContent, 'Edição da regra concluída');
    assert.equal(field('toastNotification').classList.contains('opacity-0'), false);
    dismissToast();
    assert.equal(field('toastNotification').classList.contains('opacity-0'), true);

    field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="implantes"]')!.click();
    await window.happyDOM.whenAsyncComplete();
    click('deleteRule');
    assert.match(field('pazoConfirmDialog').textContent!, /WhatsApp e Instagram/);
    assert.deepEqual(deletions, []);
    [...field('pazoConfirmDialog').querySelectorAll('button')]
      .find((button) => button.textContent === 'Excluir regra')!
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(deletions, [
      { updated_at: '1' },
      { updated_at: '1', confirmation: 'delete-token' },
    ]);
    assert.equal(field('ruleOverview').hidden, false);
    assert.equal(field('ruleList').querySelector('[data-rule-id="implantes"]'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Duplicar regra abre o editor pré-preenchido como nova regra', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const rule = {
      ...handoffRule,
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      steps: { ...handoffRule.steps, whatsapp_phone: '11912345678' },
      channels: [],
    };
    let created: any;
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: {} };
    window.loadOnboarding = async () => true;
    window.showToast = () => {};
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        created = JSON.parse(String(init.body));
        return window.Response.json({ rule: { ...created, id: 'copia' } }, { status: 201 });
      }
      if (path === '/api/rules/implantes') return window.Response.json({ rule });
      return window.Response.json({ rules: [rule] });
    }) as any;

    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    field('ruleList')
      .querySelector<HTMLButtonElement>('[data-duplicate-rule-id="implantes"]')!
      .click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('ruleEditorHeading').textContent, 'Configure a regra');
    assert.equal(field('ruleStep').textContent, 'Passo 2 de 2');
    assert.equal(field('ruleObjectiveForm').hidden, true);
    assert.equal(field('deleteRule').hidden, true);
    assert.equal(field('saveRule').textContent, 'Criar regra');
    assert.equal(
      field('ruleIdentity').querySelector<HTMLInputElement>('[name="name"]')!.value,
      'Cópia de Implantes',
    );
    field('ruleDetailsForm').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.equal(created.objective_type, 'qualify_handoff');
    assert.equal(created.name, 'Cópia de Implantes');
    assert.equal('updated_at' in created, false);
    assert.equal(created.steps.attendance_mode, 'chat');
    assert.equal(created.steps.whatsapp_phone, '11912345678');
    assert.deepEqual(created.steps.qualification_questions, ['Qual é sua meta?']);
  } finally {
    await window.happyDOM.close();
  }
});

test('Painel "O que a IA sabe" resume ofertas, políticas e o acesso fora da regra', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const rule = {
      ...handoffRule,
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      steps: { ...handoffRule.steps, whatsapp_phone: '11912345678' },
      behavior: { tone: 'acolhedor', unfilled_fallback: 'contato_suporte' },
      channels: [
        { channel: 'whatsapp', enabled: true, allow_catalog_actions: true },
        { channel: 'instagram', enabled: true, allow_catalog_actions: false },
      ],
    };
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: {} };
    window.loadOnboarding = async () => true;
    window.showToast = () => {};
    window.fetch = (async (path: string) =>
      window.Response.json(path === '/api/rules' ? { rules: [rule] } : { rule })) as any;
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="implantes"]')!.click();
    await window.happyDOM.whenAsyncComplete();
    (field('ruleKnowledgeTab') as HTMLButtonElement).click();
    const panel = field('ruleKnowledge');
    assert.equal(panel.hidden, false);
    assert.equal(field('ruleConfig').hidden, true);
    const text = panel.textContent!;
    assert.match(text, /Encaminhamento:/);
    assert.match(text, /11912345678/);
    assert.match(text, /Tom de voz: Acolhedor e gentil/);
    assert.match(text, /WhatsApp: pode vender e agendar itens do catálogo fora desta regra/);
    assert.match(text, /Instagram: só responde dúvidas/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Criação agrupa os campos essenciais de cada objetivo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: {} };
    let saved: any;
    window.showToast = () => {};
    window.loadOnboarding = async () => true;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/rules' && init?.method === 'POST') {
        saved = JSON.parse(String(init.body));
        return window.Response.json(
          { rule: { ...saved, id: 'suporte', channels: [] } },
          { status: 201 },
        );
      }
      return window.Response.json({ rules: [], items: [] });
    }) as any;
    const objectives = [
      [serviceRule.objective_type, ['#ruleServicePricing', '[data-catalog-picker]']],
      [
        handoffRule.objective_type,
        ['[name="attendance_mode"]', '[data-playbook-group="qualification_questions"]'],
      ],
      [salesRule.objective_type, ['[data-catalog-picker]']],
      [
        triageRule.objective_type,
        ['[data-playbook-group="faq_items"] [data-playbook-field="answer"]'],
      ],
    ] as const;
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    for (const [objective, fields] of objectives) {
      click('createRule');
      const option = field('ruleObjectiveForm').querySelector<HTMLInputElement>(
        `input[value="${objective}"]`,
      )!;
      option.checked = true;
      click('continueRuleObjective');
      for (const selector of fields)
        assert.ok(field('ruleConfig').querySelector(selector), selector);
      assert.equal(field('ruleRepliesTab').hidden, objective === 'support_triage');
      const behaviorCard = field('ruleBehavior').querySelector<HTMLElement>(
        '[data-pricing-handoff-card]',
      )!;
      assert.equal(behaviorCard.hidden, objective === handoffRule.objective_type);
      assert.equal(
        behaviorCard.querySelector('legend')!.textContent,
        objective === 'support_triage' ? 'Encaminhamento' : 'Preços e encaminhamento',
      );
      if (objective === 'schedule_service') {
        assert.equal(
          field('ruleConfig').querySelector(
            '[name="charge_timing"], [name="payment_methods"], [name="price"]',
          ),
          null,
        );
        assert.doesNotMatch(
          field('businessConfiguration').textContent!,
          /Formas de pagamento|Condições de Pagamento/,
        );
        field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!.value = 'Avaliação';
        const pricing = field('ruleServicePricing') as HTMLSelectElement;
        pricing.value = 'free';
        pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
        await window.happyDOM.whenAsyncComplete();
        assert.equal(
          field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!.value,
          'Avaliação',
        );
        assert.equal(field('ruleConfig').querySelector('[name="price"]'), null);
        assert.equal(field('ruleConfig').querySelector('[name="invite_text"]'), null);
        assert.match(field('ruleConfig').textContent!, /Nenhum serviço disponível/);
      }
      if (objective === 'support_triage') {
        const optionRow = option.closest('.pazo-rule-objective')!;
        assert.equal(optionRow.querySelector('strong')!.textContent, 'Prestar suporte geral');
        assert.equal(optionRow.querySelector('.pazo-description'), null);
        assert.match(
          optionRow.querySelector('[data-pazo-help-hover]')!.getAttribute('data-pazo-help')!,
          /Configurações e todo o catálogo de produtos e serviços/,
        );
        const config = field('ruleConfig');
        const faq = config.querySelector('[data-playbook-group="faq_items"]')!;
        assert.ok(faq.classList.contains('border'));
        faq.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
        const faqRows = faq.querySelectorAll('.pazo-rule-playbook-row');
        assert.equal(faqRows.length, 2);
        for (const [index, row] of Array.from(faqRows).entries()) {
          row.querySelector<HTMLTextAreaElement>('[data-playbook-field="question"]')!.value =
            `Pergunta ${index + 1}`;
          row.querySelector<HTMLTextAreaElement>('[data-playbook-field="answer"]')!.value =
            `Resposta ${index + 1}`;
        }
        const escalation = config.querySelector<HTMLTextAreaElement>('[name="escalation_rule"]')!;
        const handoff = escalation.closest('section')!;
        assert.ok(handoff.classList.contains('border'));
        assert.equal(handoff.querySelector('h3 [data-pazo-help-hover]'), null);
        assert.match(escalation.placeholder, /reembolso/);
        assert.doesNotMatch(handoff.textContent!, /Quando encaminhar para a equipe/);
        escalation.value = 'Quando o cliente pedir para falar com a equipe.';
        config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Suporte da loja';
        click('ruleBehaviorTab');
        assert.equal(
          behaviorCard.querySelector<HTMLElement>('[data-pricing-behavior-field]')!.hidden,
          true,
        );
        assert.equal(behaviorCard.querySelector('[name="price_strategy"]:not(:disabled)'), null);
        assert.ok(behaviorCard.querySelector('[name="unfilled_fallback"]:not(:disabled)'));
        click('saveRule');
        await window.happyDOM.whenAsyncComplete();
        assert.equal(saved.objective_type, 'support_triage');
        assert.equal(saved.steps.faq_items.length, 2);
        assert.equal(saved.steps.escalation_rule, escalation.value);
        assert.deepEqual(saved.behavior, { unfilled_fallback: 'aguardar_especialista' });
        continue;
      }
      click('cancelRuleDetails');
      [...field('pazoConfirmDialog').querySelectorAll('button')]
        .find((button) => button.textContent === 'Descartar')!
        .click();
      await window.happyDOM.whenAsyncComplete();
    }
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil de venda salva a ordem dos produtos, o estilo de preços e os vínculos do roteiro', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const config = field('ruleConfig');
    const pricing = () =>
      field('ruleBehavior').querySelector<HTMLSelectElement>(
        '[name="price_strategy"]:not(:disabled)',
      )!;
    const items = [
      { id: 'kit', name: 'Kit', kind: 'physical', price: '60', currency: 'BRL', eligible: true },
      { id: 'guia', name: 'Guia', kind: 'digital', price: '20', currency: 'BRL', eligible: true },
    ];
    let saved: any;
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: {} };
    window.loadOnboarding = async () => true;
    window.showToast = () => {};
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        saved = { ...JSON.parse(String(init.body)), id: 'venda', updated_at: '1', channels: [] };
        return window.Response.json({ rule: saved }, { status: 201 });
      }
      if (path === '/api/catalog') return window.Response.json({ items });
      if (path === '/api/rules/venda') return window.Response.json({ rule: saved });
      return window.Response.json({ rules: saved ? [saved] : [] });
    }) as any;

    window.selectNavigationTab('regras');
    await settle();
    click('createRule');
    const objective = field('ruleObjectiveForm').querySelector<HTMLInputElement>(
      'input[value="sell_link"]',
    )!;
    const objectiveRow = objective.closest('.pazo-rule-objective')!;
    assert.equal(objectiveRow.querySelector('strong')?.textContent, 'Vender produto');
    assert.equal(objectiveRow.querySelector('.pazo-description'), null);
    const help = objectiveRow.querySelector<HTMLButtonElement>(
      '[aria-label="Ajuda sobre vender produto"]',
    )!;
    help.click();
    const helpText = document.querySelector('[role="tooltip"]')?.textContent ?? '';
    assert.match(helpText, /compra de um ou mais produtos físicos ou digitais/);
    assert.match(helpText, /verificação automática, o sistema externo confirma o pagamento/);
    assert.match(helpText, /você ou sua equipe confirma o pagamento antes de liberar o produto/);
    help.click();
    objective.checked = true;
    click('continueRuleObjective');
    await settle();
    assert.equal(
      config.querySelector('[data-catalog-picker]')!.closest('section')!.querySelector('h3')!
        .textContent,
      'Quais produtos serão oferecidos?',
    );
    const order = () => config.querySelector<HTMLElement>('[data-catalog-order]')!;
    const preferredIds = () =>
      [...order().querySelectorAll<HTMLButtonElement>('[data-order-move="-1"]')].map(
        (button) => button.dataset.orderId,
      );
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="kit"]')!.click();
    assert.equal(order().hidden, true);
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="guia"]')!.click();
    assert.equal(order().hidden, false);
    assert.deepEqual(preferredIds(), ['kit', 'guia']);
    config
      .querySelector<HTMLButtonElement>('[data-order-id="guia"][data-order-move="-1"]')!
      .click();
    assert.deepEqual(preferredIds(), ['guia', 'kit']);
    config
      .querySelector('[data-catalog-choice][value="guia"]')!
      .closest('li')!
      .querySelector<HTMLTextAreaElement>('[data-catalog-guidance]')!.value =
      'Para quem quer começar.';
    config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Ofertas de novembro';

    click('ruleRepliesTab');
    const faq = field('ruleReplies').querySelector('[data-playbook-group="faq_items"]')!;
    const objections = field('ruleReplies').querySelector('[data-playbook-group="objections"]')!;
    const add = (group: Element) =>
      group.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    const target = (group: Element) =>
      group.querySelector<HTMLSelectElement>('[data-playbook-field="target_id"]')!;
    add(faq);
    add(objections);
    assert.deepEqual(
      [...target(faq).options].map((option) => option.value),
      ['', 'kit', 'guia'],
    );
    assert.equal(target(faq).selectedOptions[0].textContent, 'Geral / Todos');
    target(faq).value = 'guia';
    faq.querySelector<HTMLTextAreaElement>('[data-playbook-field="question"]')!.value =
      'Como recebo o guia?';
    faq.querySelector<HTMLTextAreaElement>('[data-playbook-field="answer"]')!.value =
      'O acesso chega por e-mail.';
    target(objections).value = 'kit';
    objections.querySelector<HTMLTextAreaElement>('[data-playbook-field="trigger"]')!.value =
      'Não sei se vou usar tudo.';
    objections.querySelector<HTMLTextAreaElement>('[data-playbook-field="response"]')!.value =
      'O kit pode ser usado por etapas.';
    add(faq);
    faq.querySelectorAll<HTMLSelectElement>('[data-playbook-field="target_id"]')[1].value = 'kit';

    click('ruleBehaviorTab');
    assert.deepEqual(
      [...pricing().options].map((option) => option.value),
      ['direto', 'valor_produto'],
    );
    assert.equal(pricing().value, 'direto');
    pricing().value = 'valor_produto';
    click('saveRule');
    await settle();
    assert.deepEqual(saved.steps.products, [
      { id: 'guia', guidance: 'Para quem quer começar.' },
      { id: 'kit' },
    ]);
    assert.deepEqual(saved.steps.faq_items, [
      { question: 'Como recebo o guia?', answer: 'O acesso chega por e-mail.', target_id: 'guia' },
    ]);
    assert.deepEqual(saved.steps.objections, [
      {
        trigger: 'Não sei se vou usar tudo.',
        response: 'O kit pode ser usado por etapas.',
        target_id: 'kit',
      },
    ]);
    assert.equal(saved.behavior.price_strategy, 'valor_produto');

    const reopen = async () => {
      field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="venda"]')!.click();
      await settle();
    };
    await reopen();
    assert.deepEqual(preferredIds(), ['guia', 'kit']);
    assert.equal(pricing().value, 'valor_produto');
    assert.equal(
      target(field('ruleReplies').querySelector('[data-playbook-group="faq_items"]')!).value,
      'guia',
    );
    assert.equal(
      target(field('ruleReplies').querySelector('[data-playbook-group="objections"]')!).value,
      'kit',
    );
    click('cancelRuleDetails');
    await settle();
    saved.behavior.price_strategy = 'avaliacao';
    await reopen();
    assert.equal(pricing().value, 'direto');
  } finally {
    await window.happyDOM.close();
  }
});

test('Transferência aparece na conversa e no painel lateral e some ao reativar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.currentAccess = { can_operate: true };
    window.pazoState.activeConversationId = 'chat';
    window.pazoState.conversations = [
      { id: 'chat', ai_paused: 1, handoff_reason: '<b>Motivo</b>' },
    ];
    window.pazoState.activeAiPaused = true;
    window.updateAiStatusUI();
    for (const id of ['chatHandoffNotice', 'sideHandoffNotice']) {
      const notice = window.document.getElementById(id)!;
      assert.equal(notice.classList.contains('hidden'), false);
      const reason = notice.querySelector('[data-handoff-reason]')!;
      assert.equal(reason.textContent, '<b>Motivo</b>');
      assert.equal(reason.children.length, 0);
    }
    window.pazoState.activeAiPaused = false;
    window.updateAiStatusUI();
    assert.ok(window.document.getElementById('chatHandoffNotice')!.classList.contains('hidden'));
    assert.ok(window.document.getElementById('sideHandoffNotice')!.classList.contains('hidden'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Chat atualiza os estados de respostas pendentes fora de foco sem mensagem nova', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.document.body.dataset.view = 'chat';
    window.currentAccess = { can_operate: true, can_read_history: true };
    window.pazoState.activeConversationId = null;
    window.pazoState.conversations = [
      {
        id: 'pending',
        contact_name: 'Contato 1',
        contact_wa_id: '5511999990000',
        ai_paused: 0,
        reply_scheduled_for: 100,
      },
      {
        id: 'idle',
        contact_name: 'Contato 2',
        contact_wa_id: '5511999990001',
        ai_paused: 0,
        reply_scheduled_for: null,
      },
    ];
    const label = (id: string) =>
      window.document.querySelector(`[data-chat-id="${id}"]`)!.textContent;
    window.renderConversationList();
    assert.match(label('pending'), /IA respondendo…/);
    assert.match(label('idle'), /IA ativa/);
    window.fetch = (async () =>
      window.Response.json({
        reply_states: [{ id: 'idle', ai_paused: 1, reply_scheduled_for: null }],
      })) as any;
    await window.checkSync();
    assert.match(label('pending'), /IA ativa/);
    assert.match(label('idle'), /IA Pausada/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Tráfego respeita a função e o módulo, mostra o Page ID e alerta para dois LeadSubmitted', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/tracking.js']);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'ws_test' };
    const nav = window.document.querySelector('[data-nav-tab="tracking"]')! as any;
    window.currentAccess = { modules: { tracking: true } };
    window.pazoState.currentUser = { canManageWorkspace: false };
    window.selectNavigationTab('tracking');
    assert.equal(window.document.body.dataset.view, 'chat');
    assert.equal(nav.hidden, true);

    window.pazoState.currentUser = { canManageWorkspace: true };
    window.fetch = (async () =>
      window.Response.json({
        meta_capi_enabled: true,
        meta_dataset_id: '150',
        meta_page_id: '400',
        meta_instagram_capi_enabled: false,
        meta_instagram_dataset_id: '500',
        has_meta_token: true,
        capi_events: {
          lead_on_ad_message: true,
          qualified_on_handoff: true,
          schedule_on_appointment: false,
          purchase_manual: true,
        },
        text_rules: [],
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
    window.selectNavigationTab('tracking');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'tracking');
    assert.equal(nav.hidden, false);
    assert.equal(
      window.document.getElementById('trackingMetaHeading')!.textContent,
      'Conversões para anúncios da Meta (CAPI)',
    );
    assert.equal(
      window.document.getElementById('trackingHooksHeading')!.textContent,
      'Webhooks (enviar eventos para outras ferramentas)',
    );
    const field = (name: string) =>
      window.document.querySelector('#trackingMetaForm [name="' + name + '"]') as any;
    assert.equal(field('meta_page_id').value, '400');
    assert.equal(field('meta_access_token').value, '');
    assert.equal(field('meta_instagram_dataset_id').value, '500');
    assert.equal(field('meta_instagram_capi_enabled').checked, false);
    assert.match(
      window.document.getElementById('trackingDeliveryList')!.textContent,
      /Instagram.*LeadSubmitted/,
    );
    const warning = window.document.getElementById('trackingDoubleCount')!;
    assert.equal(warning.hidden, true);
    field('schedule_on_appointment').checked = true;
    field('schedule_on_appointment').dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(warning.hidden, false);

    window.currentAccess.modules.tracking = false;
    window.syncWorkspaceGatingUI();
    assert.equal(window.document.body.dataset.view, 'chat');
    assert.equal(nav.hidden, true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Chat mostra o histórico da venda, reutiliza a chave em retry e passa o ID no agendamento', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.currentAccess = { modules: { agenda: true, tracking: true } };
    window.pazoState.activeConversationId = 'conversation-id';
    window.pazoState.activePhone = '5511999990000';
    window.pazoState.conversations = [
      { id: 'conversation-id', contact_name: 'Contato', contact_wa_id: '5511999990000' },
    ];
    let appointmentArgs: unknown[] = [];
    window.openAppointmentModal = (...args: unknown[]) => {
      appointmentArgs = args;
    };
    window.openAppointmentModalForCurrentPatient();
    assert.equal(appointmentArgs[3], 'conversation-id');

    const sent: { body: object; key: string | null }[] = [];
    window.fetch = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/conversion')) {
        sent.push({
          body: JSON.parse(String(init?.body)),
          key: new Headers(init?.headers).get('idempotency-key'),
        });
        if (sent.length === 1) throw new Error('Rede indisponível');
        return window.Response.json({ conversion: { id: 'sale-id' } }, { status: 201 });
      }
      const sold = sent.length > 1;
      return window.Response.json({
        messages: [],
        conversation: { ai_paused: 1 },
        attribution: {
          source: 'meta_ctwa',
          ad_headline: '<script>Anúncio</script>',
          has_ctwa_clid: true,
        },
        conversions: {
          count: sold ? 1 : 0,
          total_cents: sold ? 12500 : 0,
          recent: sold
            ? [
                {
                  value_cents: 12500,
                  created_at: '2026-11-19 15:00:00',
                  actor_name: 'Equipe',
                  notes: 'Venda pelo chat',
                },
              ]
            : [],
        },
      });
    }) as any;
    await window.loadActiveMessages();
    assert.equal(window.document.getElementById('chatTrackingCard')!.hidden, false);
    assert.match(
      window.document.getElementById('chatAttributionDetails')!.textContent,
      /<script>Anúncio<\/script>/,
    );
    assert.equal(window.document.querySelector('#chatAttributionDetails script'), null);
    window.document.getElementById('toggleChatConversion')!.click();
    await window.happyDOM.whenAsyncComplete();
    const form = window.document.getElementById('chatConversionForm') as any;
    form.querySelector('[name="value"]').value = '125.00';
    form.querySelector('[name="notes"]').value = 'Venda pelo chat';
    const submit = () =>
      form.dispatchEvent(
        new window.SubmitEvent('submit', {
          cancelable: true,
          submitter: form.querySelector('button'),
        }),
      );
    submit();
    await window.happyDOM.whenAsyncComplete();
    submit();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(sent.length, 2);
    assert.ok(sent[0].key);
    assert.deepEqual(sent[0], sent[1]);
    assert.match(window.document.getElementById('chatConversionTotal')!.textContent, /125,00/);
    assert.match(
      window.document.getElementById('chatConversionList')!.textContent,
      /Venda pelo chat/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil fica acessível a member e Follow-up depende de módulo e administração', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/crm.js',
    'public/js/inbox/followup.js',
  ]);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'ws_test' };
    window.currentAccess = { modules: { crm: true, followup: false } };
    window.pazoState.currentUser = { canManageWorkspace: false };
    const followupRequests: string[] = [];
    const settingsWrites: { modules: { followup: boolean } }[] = [];
    let onboardingLoads = 0;
    window.fetch = (async (raw: string, init?: RequestInit) => {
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
      if (raw === '/api/workspace/settings' && init?.method === 'PATCH') {
        settingsWrites.push(JSON.parse(String(init.body)));
        return window.Response.json({ success: true });
      }
      if (raw.startsWith('/api/workspace/followup/')) {
        followupRequests.push(raw);
        return window.Response.json(
          raw.endsWith('/jobs') ? { upcoming: [], recent: [] } : { steps: [], stages: [] },
        );
      }
      throw new Error('Requisição inesperada: ' + raw);
    }) as any;
    const nav = (tab: string) =>
      window.document.querySelector('[data-nav-tab="' + tab + '"]') as any;
    window.selectNavigationTab('crm');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'crm');
    assert.match(window.document.getElementById('crmBoard')!.textContent, /Novo/);
    assert.equal(nav('crm').hidden, false);
    assert.equal(nav('followup').hidden, true);
    assert.ok(window.document.getElementById('crmManageStages')!.classList.contains('hidden'));
    window.selectNavigationTab('followup');
    assert.equal(window.document.body.dataset.view, 'chat');
    window.pazoState.currentUser = { canManageWorkspace: true };
    window.loadOnboarding = async () => {
      onboardingLoads++;
      return true;
    };
    window.syncWorkspaceGatingUI();
    assert.equal(nav('followup').hidden, false);
    window.selectNavigationTab('followup');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'followup');
    const toggle = window.document.getElementById('followupModuleToggle') as HTMLInputElement;
    const content = window.document.getElementById('followupWorkspaceContent')!;
    assert.equal(toggle.checked, false);
    assert.equal(content.hidden, true);
    assert.deepEqual(followupRequests, []);

    toggle.checked = true;
    toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(settingsWrites[0], { modules: { followup: true } });
    assert.equal(window.currentAccess.modules.followup, true);
    assert.equal(toggle.checked, true);
    assert.equal(content.hidden, false);
    assert.deepEqual(followupRequests, [
      '/api/workspace/followup/config',
      '/api/workspace/followup/jobs',
    ]);

    toggle.checked = false;
    toggle.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(settingsWrites[1], { modules: { followup: false } });
    assert.equal(window.currentAccess.modules.followup, false);
    assert.equal(content.hidden, true);
    assert.equal(onboardingLoads, 2);
    assert.equal(followupRequests.length, 2);
  } finally {
    await window.happyDOM.close();
  }
});

test('Follow-up mostra unidades naturais e salva o tempo convertido em minutos', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/crm.js',
    'public/js/inbox/followup.js',
  ]);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'ws_test' };
    window.currentAccess = { modules: { crm: true, followup: true } };
    window.pazoState.currentUser = { canManageWorkspace: true };
    const saved: { steps: { delay_minutes: number }[] }[] = [];
    const steps = [120, 1440].map((delay_minutes) => ({
      enabled: true,
      delay_minutes,
      message_mode: 'fixed',
      message_body: 'Mensagem de teste',
      template_name: null,
      template_language: null,
      template_params: [],
      active_hours_start: '09:00',
      active_hours_end: '18:00',
      active_days: [1, 2, 3, 4, 5],
      allowed_stage_ids: [],
    }));
    window.fetch = (async (raw: string, init?: RequestInit) => {
      if (raw.endsWith('/jobs')) return window.Response.json({ upcoming: [], recent: [] });
      if (raw.endsWith('/config') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        saved.push(body);
        return window.Response.json({ steps: body.steps, stages: [] });
      }
      if (raw.endsWith('/config')) return window.Response.json({ steps, stages: [] });
      throw new Error('Requisição inesperada: ' + raw);
    }) as any;

    window.selectNavigationTab('followup');
    await window.happyDOM.whenAsyncComplete();

    const sections = [...window.document.querySelectorAll<HTMLElement>('#followupSteps > section')];
    assert.equal(sections.length, 2);
    const delayInput = (section: HTMLElement) =>
      section.querySelector<HTMLInputElement>('input[type="number"]')!;
    const unitSelect = (section: HTMLElement) =>
      [...section.querySelectorAll('label')]
        .find((label) => label.textContent?.startsWith('Unidade'))!
        .querySelector<HTMLSelectElement>('select')!;

    assert.equal(delayInput(sections[0]).value, '2');
    assert.equal(unitSelect(sections[0]).value, 'hours');
    assert.equal(delayInput(sections[1]).value, '1');
    assert.equal(unitSelect(sections[1]).value, 'days');
    assert.deepEqual(
      [...unitSelect(sections[0]).options].map((option) => option.textContent),
      ['minutos', 'horas', 'dias'],
    );

    const firstUnit = unitSelect(sections[0]);
    firstUnit.value = 'minutes';
    firstUnit.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(delayInput(sections[0]).max, '43200');
    delayInput(sections[0]).value = '75';
    delayInput(sections[0]).dispatchEvent(new window.Event('input', { bubbles: true }));
    delayInput(sections[1]).value = '2';
    delayInput(sections[1]).dispatchEvent(new window.Event('input', { bubbles: true }));
    window.document.getElementById('followupConfigForm')!.dispatchEvent(
      new window.SubmitEvent('submit', {
        cancelable: true,
        submitter: window.document.querySelector<HTMLButtonElement>(
          '#followupConfigForm button[type="submit"]',
        )!,
      }),
    );
    await window.happyDOM.whenAsyncComplete();

    assert.deepEqual(
      saved[0].steps.map((step) => step.delay_minutes),
      [75, 2880],
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Negócio de destino carrega o canal solicitado e aplica as permissões dele', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'estudio'), []);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'estudio' };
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
          access: { can_read_history: true, modules: { agenda: false, followup: true } },
        });
      }
      if (url === '/api/workspaces') return window.Response.json({ workspaces: [] });
      if (url.endsWith('/conversations')) return window.Response.json({ conversations: [] });
      throw new Error('Requisição inesperada: ' + url);
    }) as any;
    window.eval(fs.readFileSync('public/js/inbox/core.js', 'utf8'));
    window.eval(fs.readFileSync('public/js/inbox/chat.js', 'utf8'));

    const doc = window.document;
    for (const tab of ['agenda', 'followup']) {
      window.history.replaceState(null, '', '/u_test/estudio#' + tab);
      await window.init();
      assert.equal(doc.body.dataset.view, 'chat');
      assert.equal(window.location.hash, '#conversas');
      assert.equal(
        doc.querySelector<HTMLButtonElement>('[data-nav-tab="' + tab + '"]')!.hidden,
        true,
      );
    }
    await window.happyDOM.whenAsyncComplete();
    assert.ok(requests.includes('/api/channels/whatsapp/conversations'));

    assert.equal(doc.querySelector('[data-nav-tab="reports"]'), null);
    for (const [canManage, section] of [
      [false, 'conversas'],
      [true, 'regras'],
    ] as const) {
      canManageWorkspace = canManage;
      window.history.replaceState(null, '', '/u_test/estudio?origem=atalho#reports');
      await window.init();
      assert.equal(
        window.location.pathname + window.location.search + window.location.hash,
        '/u_test/estudio?origem=atalho#' + section,
      );
    }

    window.history.replaceState(null, '', '/u_test/estudio#conversas/instagram');
    await window.init();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.body.dataset.view, 'chat');
    assert.equal(doc.body.dataset.channel, 'instagram');
    assert.ok(requests.includes('/api/channels/instagram/conversations'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Visão geral abre na conta e preserva permissões de teto', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: '' };
    window.history.replaceState(null, '', '/u_test/dashboard');
    window.eval(fs.readFileSync('public/js/inbox/overview.js', 'utf8'));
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
      assert.equal(url, '/api/overview?period=30d');
      return window.Response.json({
        totals: {
          leads: 4,
          paid: 2,
          organic: 1,
          appointments: 3,
          confirmed: 2,
          sales: 1,
          revenue_cents: 24000,
        },
        pool: null,
        workspaces: [
          {
            slug: 'ws_client',
            name: 'Cliente A',
            owns: false,
            whatsapp: 'disconnected',
            ai_paused: false,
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
        alerts: [{ slug: 'ws_client', kind: 'disconnected' }],
      });
    }) as any;
    await window.init();
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    assert.equal(doc.body.dataset.view, 'overview');
    doc.getElementById('connectionStatusTrigger')!.click();
    assert.equal(doc.getElementById('connectionStatusNeutral')!.hidden, false);
    assert.equal(doc.getElementById('connectionStatusChannels')!.hidden, true);
    assert.match(
      doc.getElementById('connectionStatusMessage')!.textContent,
      /Selecione um workspace/,
    );
    doc.body.click();
    assert.equal(doc.getElementById('connectionStatusPopover')!.hidden, true);
    assert.equal(doc.title, 'Visão geral | Pazo');
    assert.equal(doc.querySelector('h1')?.textContent, 'Visão geral');
    assert.equal(
      doc.querySelector('[aria-current=page]')?.getAttribute('data-nav-tab'),
      'overview',
    );
    assert.equal(window.location.hash, '');
    assert.match(doc.getElementById('overviewAlerts')!.textContent, /Cliente A.*Desconectado/s);
    assert.equal(doc.querySelector('[data-overview-quota]'), null);
    assert.equal(
      doc.querySelector('#overviewRows th a')?.getAttribute('href'),
      '/u_test/ws_client#regras',
    );
    assert.equal(doc.querySelector('#overviewRows a[href$="#reports"]'), null);
    assert.doesNotMatch(doc.getElementById('overviewRows')!.textContent!, /Verificar WhatsApp/);
    assert.equal(doc.getElementById('viewReports'), null);
    assert.equal(requests.filter((url) => url.startsWith('/api/overview')).length, 1);
  } finally {
    await window.happyDOM.close();
  }
});

test('Conversas alterna entre canais pelo seletor e descarta polling do canal anterior', async () => {
  const window = await dom(INBOX_HTML, [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/chat.js',
  ]);
  try {
    window.currentAccess = {
      can_read_history: true,
      can_operate: true,
      modules: { agenda: true },
      channels: { whatsapp: { can_operate: true }, instagram: { can_operate: true } },
    };
    window.applyCommercialLocks = () => {};
    window.isCrucialTrainingComplete = () => true;
    const requests: string[] = [];
    let completeOldPoll!: (response: unknown) => void;
    window.fetch = (async (url: string, init?: RequestInit) => {
      requests.push(url);
      if (url.includes('/whatsapp/conversations/sync'))
        return new Promise((resolve) => {
          completeOldPoll = resolve;
        });
      if (url.includes('/instagram/conversations/sync')) {
        return window.Response.json({
          active_can_send: false,
          active_ai_paused: false,
          active_returning_customer: true,
        });
      }
      if (url.endsWith('/whatsapp/conversations')) {
        return window.Response.json({
          conversations: [
            {
              id: 'wa-convo',
              external_contact_id: '5511999990000',
              contact_name: 'Nome WhatsApp',
              ai_paused: 0,
            },
          ],
        });
      }
      if (url.endsWith('/wa-convo/messages')) {
        return window.Response.json({ conversation: { ai_paused: 0 }, messages: [] });
      }
      if (url.endsWith('/instagram/conversations')) {
        return window.Response.json({
          conversations: [
            {
              id: 'ig-convo',
              external_contact_id: '900',
              contact_name: 'Nome Instagram',
              contact_username: 'pazo.ig',
              ai_paused: 0,
              can_send: 1,
              returning_customer: 1,
            },
          ],
        });
      }
      if (url.endsWith('/ig-convo/messages')) {
        return window.Response.json({
          conversation: { ai_paused: 0, returning_customer: 1 },
          messages: [
            {
              id: 8,
              channel: 'instagram',
              direction: 'in',
              body: 'Minha foto',
              created_at: '2026-11-19 15:00:00',
              media_type: 'image',
              media_key: 'private',
              attachments: [{ position: 1, media_type: 'audio' }],
            },
          ],
        });
      }
      if (url.endsWith('/ig-convo/send')) {
        assert.equal(init?.method, 'POST');
        assert.equal(JSON.parse(String(init?.body)).text, 'Olá pelo Insta');
        return window.Response.json({ success: true, ai_paused: true, sent_parts: 1 });
      }
      throw new Error('Unexpected request: ' + url);
    }) as any;
    const doc = window.document;
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    const conversations = doc.querySelector<HTMLButtonElement>('[data-nav-tab="conversas"]')!;
    const selector = doc.querySelector<HTMLSelectElement>('#conversationChannel')!;
    conversations.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.querySelector('h1')?.textContent, 'Conversas');
    assert.equal(window.location.hash, '#conversas');
    assert.equal(selector.value, 'whatsapp');
    assert.equal(window.pazoState.activeConversationId, 'wa-convo');
    doc.querySelector<HTMLInputElement>('#searchInput')!.value = 'Nome WhatsApp';

    const poll = window.checkSync();
    assert.ok(completeOldPoll);
    const chooseChannel = (label: string) => {
      trigger(window, 'conversationChannel').click();
      [...doc.querySelectorAll<HTMLButtonElement>('[role="option"]')]
        .find((option) => option.firstElementChild?.textContent === label)!
        .click();
    };
    chooseChannel('Instagram');
    assert.equal(window.location.hash, '#conversas/instagram');
    assert.equal(doc.querySelector('[aria-current="page"]'), conversations);
    assert.equal(doc.querySelector<HTMLInputElement>('#searchInput')!.value, '');
    assert.equal(doc.activeElement, trigger(window, 'conversationChannel'));
    await window.happyDOM.whenAsyncComplete();
    completeOldPoll(
      window.Response.json({ has_new_global: true, latest_id: 999, active_ai_paused: true }),
    );
    await poll;
    assert.equal(window.pazoState.activeChannel, 'instagram');
    assert.equal(window.pazoState.activeConversationId, 'ig-convo');
    assert.notEqual(window.pazoState.highestKnownMsgId, 999);
    assert.equal(window.document.getElementById('activeContactPhone')!.innerText, '@pazo.ig');
    assert.equal(window.document.getElementById('chatAttachButton')!.hidden, false);
    assert.ok(window.document.querySelector('#messagesArea audio[src*="attachment=1"]'));
    assert.equal(doc.getElementById('chatReturningCustomer'), null);
    assert.equal(window.pazoState.activeAiPaused, false);

    const input = window.document.getElementById('messageInput') as any;
    input.value = 'Olá pelo Insta';
    await window.handleSendMessage(new window.Event('submit', { cancelable: true }));
    assert.ok(requests.includes('/api/channels/instagram/conversations/ig-convo/send'));
    await window.checkSync();
    assert.equal(input.disabled, true);

    chooseChannel('WhatsApp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#conversas');
    assert.equal(window.pazoState.activeChannel, 'whatsapp');
    assert.equal(window.pazoState.activeConversationId, 'wa-convo');
    assert.equal(doc.getElementById('chatAttachButton')!.hidden, true);

    for (const hash of ['#instagram-conversas', '#whatsapp-conversas']) {
      window.history.replaceState(null, '', hash);
      window.dispatchEvent(new window.HashChangeEvent('hashchange'));
      await window.happyDOM.whenAsyncComplete();
      const instagram = hash.startsWith('#instagram');
      assert.equal(window.location.hash, instagram ? '#conversas/instagram' : '#conversas');
      assert.equal(selector.value, instagram ? 'instagram' : 'whatsapp');
      assert.equal(doc.querySelector('[aria-current="page"]'), conversations);
    }
  } finally {
    await window.happyDOM.close();
  }
});

test('Links antigos de Parâmetros exibem erro e preservam o endereço', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), ['public/js/inbox/core.js']);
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
    window.loadRulesView = () => {
      loadedFunnels++;
    };
    for (const canManageWorkspace of [true, false]) {
      window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace };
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
          [...doc.querySelectorAll('main:not(.hidden)')].map((view) => view.id),
          ['viewUnavailable'],
        );
        assert.equal(doc.querySelector('[aria-current="page"]'), null);
      }
    }
    assert.equal(loadedFunnels, 0);
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.selectNavigationTab('regras');
    assert.deepEqual(
      [...doc.querySelectorAll('main:not(.hidden)')].map((view) => view.id),
      ['viewRules'],
    );
    assert.equal(loadedFunnels, 1);
  } finally {
    await window.happyDOM.close();
  }
});

test('Cartão salva o vínculo do Instagram sem recarregar os dados editados do negócio', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/training.js']);
  try {
    window.currentAccess = { modules: { agenda: false } };
    window.loadOnboarding = async () => true;
    const calls: string[] = [];
    window.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(url);
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        assert.equal(url, '/api/channels/instagram/config');
        assert.deepEqual(patch, { rule_id: 'ig', previous_rule_id: null });
        return window.Response.json({ config: patch });
      }
      if (url === '/api/business/config')
        return window.Response.json({ config: { clinic_name: 'Negócio' } });
      if (url === '/api/rules')
        return window.Response.json({
          rules: [{ id: 'ig', name: 'Instagram', objective_type: 'sell_link', active: true }],
        });
      return window.Response.json({ config: {} });
    }) as any;
    await window.loadClinicConfig();
    const field = (id: string) => window.document.getElementById(id) as any;
    field('wsEditName').value = 'Edição em andamento';
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.selectNavigationTab('ativacao');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#ativacao');
    assert.equal(window.document.getElementById('studioChannel'), null);
    assert.equal(field('wsEditName').value, 'Edição em andamento');
    field('channelRule-instagram').value = 'ig';
    field('channelRule-instagram').dispatchEvent(new window.Event('change'));
    field('ruleBindingForm-instagram').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls.filter((url) => url === '/api/business/config').length, 1);
    assert.equal(calls.filter((url) => url === '/api/channels/instagram/config').length, 2);
  } finally {
    await window.happyDOM.close();
  }
});

test('Visão geral agrega negócios e mantém filtros, alertas e teto', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: '' };
    window.history.replaceState(null, '', '/u_test/dashboard');
    window.eval(fs.readFileSync('public/js/inbox/overview.js', 'utf8'));
    const requests: string[] = [];
    const totals = {
      leads: 5,
      paid: 1,
      organic: 0,
      appointments: 0,
      confirmed: 0,
      sales: 0,
      revenue_cents: 0,
    };
    let onlyMember = false;
    window.fetch = (async (url: string) => {
      requests.push(url);
      if (onlyMember) {
        if (url === '/api/workspaces')
          return window.Response.json({
            workspaces: [{ slug: 'ws_c', name: 'Negócio C', role: 'member' }],
          });
        assert.equal(url, '/api/overview?period=7d');
        return window.Response.json({
          totals: { ...totals, leads: 0, paid: 0 },
          pool: null,
          alerts: [],
          workspaces: [],
        });
      }
      if (url === '/api/workspaces')
        return window.Response.json({
          workspaces: [
            { slug: 'ws_a', name: 'Negócio A', role: 'admin' },
            { slug: 'ws_b', name: 'Negócio B', role: 'owner' },
            { slug: 'ws_c', name: 'Negócio C', role: 'member' },
          ],
        });
      assert.match(url, /^\/api\/overview\?period=(30d|7d)$/);
      return window.Response.json({
        totals,
        pool: { used: 2, limit: 10, allocated: 10 },
        alerts: [{ slug: 'ws_a', kind: 'error', channel: 'instagram' }],
        workspaces: [
          {
            slug: 'ws_a',
            name: 'Negócio A',
            owns: false,
            whatsapp: 'connected',
            instagram: 'error',
            metrics: totals,
            quota: { limit: null, used: 2, state: 'ok' },
          },
          {
            slug: 'ws_b',
            name: 'Negócio B',
            owns: true,
            whatsapp: 'disconnected',
            instagram: 'unconfigured',
            metrics: totals,
            quota: { limit: 10, used: 0, state: 'ok' },
          },
        ],
      });
    }) as any;
    await window.loadSidebarWorkspaces();
    window.selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    const rowLinks = () =>
      [...doc.querySelectorAll('#overviewRows th a')].map((link) => link.getAttribute('href'));
    assert.deepEqual(rowLinks(), ['/u_test/ws_a#regras', '/u_test/ws_b#regras']);
    assert.match(doc.getElementById('overviewRows')!.textContent, /Instagram · Falha na conexão/);
    assert.doesNotMatch(doc.getElementById('overviewRows')!.textContent!, /Verificar WhatsApp/);
    assert.equal(
      doc.querySelector('#overviewAlerts a')?.getAttribute('href'),
      '/u_test/ws_a#instagram-conexao',
    );
    assert.equal(
      doc.querySelector('#overviewRows [data-overview-quota]')?.getAttribute('data-overview-quota'),
      'ws_b',
    );
    assert.equal(doc.getElementById('overviewPoolPanel')!.hidden, false);
    assert.equal(doc.getElementById('agencyBrandPanel'), null);
    assert.match(doc.getElementById('sidebarWorkspacesList')!.textContent, /Negócio C/);

    const search = doc.getElementById('overviewSearch') as any;
    search.value = 'negócio b';
    search.dispatchEvent(new window.Event('input'));
    assert.deepEqual(rowLinks(), ['/u_test/ws_b#regras']);
    search.value = '';
    const status = doc.getElementById('overviewFilter') as any;
    status.value = 'alerts';
    status.dispatchEvent(new window.Event('change'));
    assert.deepEqual(rowLinks(), ['/u_test/ws_a#regras']);
    const period = doc.getElementById('overviewPeriod') as any;
    period.value = '7d';
    period.dispatchEvent(new window.Event('change'));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(
      requests.filter((url) => url.startsWith('/api/overview')),
      ['/api/overview?period=30d', '/api/overview?period=7d'],
    );
    assert.equal(window.location.href, 'https://unit.invalid/u_test/dashboard');

    onlyMember = true;
    await window.loadSidebarWorkspaces();
    await window.loadOverviewView();
    assert.equal(doc.getElementById('overviewEmptyState')!.hidden, true);
    assert.match(
      doc.getElementById('overviewStatus')!.textContent,
      /Você ainda não gerencia nenhum workspace/,
    );
    assert.deepEqual(rowLinks(), []);
    assert.match(doc.getElementById('sidebarWorkspacesList')!.textContent, /Negócio C/);
  } finally {
    await window.happyDOM.close();
  }
});

test('linhas de status de conexão abrem somente a página e o endpoint do canal clicado', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/settings.js']);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'ws_a' };
    window.pazoState.currentUser = { tenantId: 'ws_a', canManageWorkspace: true };
    window.currentAccess = {
      channels: { whatsapp: { connected: false }, instagram: { connected: true } },
    };
    window.syncWorkspaceGatingUI();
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
            username: 'conta',
            display_name: 'Conta',
          },
        });
      assert.equal(path, '/api/clinic/whatsapp/status');
      return window.Response.json({ whatsapp: { configured: false }, canManageWorkspace: true });
    }) as any;
    clickChannel('instagram');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#instagram-conexao');
    assert.ok(
      !window.document.getElementById('viewInstagramSettings')!.classList.contains('hidden'),
    );
    assert.ok(window.document.getElementById('viewSettings')!.classList.contains('hidden'));
    assert.deepEqual(requests, ['/api/channels/instagram/status']);
    clickChannel('whatsapp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#whatsapp-conexao');
    assert.ok(
      window.document.getElementById('viewInstagramSettings')!.classList.contains('hidden'),
    );
    assert.ok(!window.document.getElementById('viewSettings')!.classList.contains('hidden'));
    assert.deepEqual(requests, ['/api/channels/instagram/status', '/api/clinic/whatsapp/status']);

    const view = doc.getElementById('viewSettings')!;
    assert.equal(view.querySelectorAll('section.pazo-card').length, 1);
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
      window.Response.json({ whatsapp: baseWa, canManageWorkspace: true })) as any;
    await window.loadClinicSettingsView();
    assert.equal(statusEl.textContent, 'Conectado · +55 11 98765-4321 · Negócio A');
    assert.equal(connectBtn.hidden, true);
    assert.equal(disconnectBtn.hidden, false);

    window.fetch = (async () =>
      window.Response.json({
        whatsapp: { ...baseWa, health_status: 'error' },
        canManageWorkspace: true,
      })) as any;
    await window.loadClinicSettingsView();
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

test('Cadastro aberto dentro da regra retorna à configuração preenchida', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    let items: any[] = [];
    let saved: any;
    const professionals = [{ id: 1, name: 'Ana', all_services: true }];
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.showToast = () => {};
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/catalog') {
        if (init?.method === 'POST') {
          saved = JSON.parse(String(init.body));
          const item = {
            ...saved,
            id: 'consulta',
            eligible: true,
            pending: [],
            professional_ids: [1],
          };
          items = [item];
          return window.Response.json({ items, item, professionals, revision: 'dois' });
        }
        return window.Response.json({ items, professionals, revision: 'um' });
      }
      return window.Response.json({ rules: [] });
    }) as any;
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    click('createRule');
    field('ruleObjectiveForm').querySelector<HTMLInputElement>(
      'input[value="schedule_service"]',
    )!.checked = true;
    click('continueRuleObjective');
    const name = field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!;
    name.value = 'Agendamento inicial';
    await window.happyDOM.whenAsyncComplete();
    field('ruleConfig').querySelector<HTMLButtonElement>('[data-catalog-new]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#catalogo/servicos');
    const form = field('catalogForm');
    assert.equal(form.querySelector<HTMLSelectElement>('[name="pricing"]')!.value, 'paid');
    form.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Consulta inicial';
    form.querySelector<HTMLInputElement>('[name="duration"]')!.value = '30';
    form.querySelector<HTMLSelectElement>('[name="modality"]')!.value = 'presencial';
    form.querySelector<HTMLInputElement>('[name="price"]')!.value = '160,50';
    form.querySelector<HTMLSelectElement>('[name="currency"]')!.value = 'USD';
    const pricing = form.querySelector<HTMLSelectElement>('[name="pricing"]')!;
    const advance = form.querySelector<HTMLSelectElement>('[name="advance_payment"]')!;
    const methods = form.querySelectorAll<HTMLInputElement>('[name="payment_methods"]');
    const details = form.querySelector<HTMLTextAreaElement>('[name="payment_instructions"]')!;
    const change = (select: HTMLSelectElement, value: string) => {
      select.value = value;
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    assert.equal(advance.value, 'no');
    assert.equal(details.disabled, true);
    change(advance, 'yes');
    for (const method of methods) method.checked = ['Pix', 'Boleto'].includes(method.value);
    details.value = 'Sinal de 30% antes do atendimento.';
    change(pricing, 'free');
    assert.equal(advance.disabled, true);
    assert.equal(details.disabled, true);
    change(pricing, 'paid');
    assert.equal(advance.disabled, false);
    assert.equal(details.disabled, false);
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(saved.professional_ids, [1]);
    assert.equal(saved.price, '160,50');
    assert.equal(saved.currency, 'USD');
    assert.equal(saved.advance_payment, true);
    assert.deepEqual(saved.payment_methods, ['Pix', 'Boleto']);
    assert.equal(saved.payment_instructions, 'Sinal de 30% antes do atendimento.');
    assert.equal(window.location.hash, '#regras');
    assert.equal(name.value, 'Agendamento inicial');
    assert.match(field('ruleConfig').textContent!, /Consulta inicial/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Serviços cadastra um profissional, seleciona o vínculo e preserva o formulário', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/professionals.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const personnel = [{ id: 1, name: 'Ana', all_services: true }];
    let saveBody: any;
    let newProfessional: any;
    const notifications: Array<[string, string?]> = [];
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.showToast = (message: string, color?: string) => {
      notifications.push([message, color]);
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/professionals' && init?.method === 'POST') {
        newProfessional = JSON.parse(String(init.body));
        personnel.push({
          id: 2,
          name: newProfessional.name,
          all_services: newProfessional.catalogScope.mode === 'all',
        });
        return window.Response.json({ success: true, id: 2 });
      }
      assert.equal(path, '/api/catalog');
      const revision = 'equipe-' + personnel.length;
      if (init?.method === 'POST') {
        saveBody = JSON.parse(String(init.body));
        const item = { ...saveBody, id: 'consulta', eligible: false, pending: ['Duração'] };
        return window.Response.json({
          items: [item],
          item,
          professionals: personnel,
          revision,
          agenda: true,
        });
      }
      return window.Response.json({ items: [], professionals: personnel, revision, agenda: true });
    }) as any;

    window.selectNavigationTab('catalogo/servicos');
    await window.happyDOM.whenAsyncComplete();
    click('createService');
    const service = field('catalogForm');
    const name = service.querySelector<HTMLInputElement>('[name="name"]')!;
    const initial = service.querySelector<HTMLInputElement>('[name="professional"][value="1"]')!;
    name.value = 'Consulta inicial';
    service.querySelector<HTMLInputElement>('[name="duration"]')!.value = '30';
    service.querySelector<HTMLSelectElement>('[name="modality"]')!.value = 'presencial';
    initial.checked = false;
    assert.equal(service.querySelector('[name="active"]'), null);
    click('catalogCreateProfessional');
    field('professionalsModal').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(field('professionalsModal').classList.contains('hidden'), true);
    assert.equal(name.value, 'Consulta inicial');
    assert.equal(initial.checked, false);
    click('catalogCreateProfessional');
    assert.equal(field('professionalsModal').classList.contains('hidden'), false);
    assert.equal(document.activeElement?.id, 'profName');
    (field('profName') as HTMLInputElement).value = 'Marina';
    await window.handleSaveProfessional(new window.Event('submit', { cancelable: true }));
    assert.equal(newProfessional.name, 'Marina');
    assert.deepEqual(newProfessional.catalogScope, { mode: 'only', ids: [] });
    assert.equal(newProfessional.breakStart, null);
    assert.equal(newProfessional.breakEnd, null);
    assert.equal('specialty' in newProfessional, false);
    assert.equal(field('professionalsModal').classList.contains('hidden'), true);
    assert.equal(name.value, 'Consulta inicial');
    assert.deepEqual(
      [...service.querySelectorAll<HTMLInputElement>('[name="professional"]:checked')].map(
        (node) => node.value,
      ),
      ['2'],
    );
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(saveBody.professional_ids, [2]);
    assert.equal(saveBody.revision, 'equipe-2');
    assert.equal(saveBody.checked, undefined);
    assert.deepEqual(notifications.pop(), [
      'Serviço salvo. Complete o cadastro para adicioná-lo a uma regra.',
      'amber',
    ]);
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda leva à página Profissionais e o formulário permite remover a pausa para almoço', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/professionals.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const input = (id: string) => field(id) as HTMLInputElement;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const form = field('professionalForm') as HTMLFormElement;
    const modal = field('professionalsModal');
    const list = field('professionalsList');
    const team: Array<Record<string, any>> = [];
    let created: Record<string, any> | undefined;
    let edited: Record<string, any> | undefined;
    let failLoad = false;
    let failSave = true;

    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.loadAppointments = async () => {};
    window.loadAgendaBlocks = async () => {};
    window.showToast = () => {};
    window.loadOnboarding = async () => {};
    window.renderCalendar = () => {};
    window.renderAppointmentsTable = () => {};
    window.fetch = (async (path: string, init?: RequestInit) => {
      assert.match(path, /^\/api\/professionals/);
      if (init?.method === 'DELETE') {
        team.pop();
        return window.Response.json({ success: true });
      }
      if (init?.method === 'POST' || init?.method === 'PATCH') {
        if (failSave)
          return window.Response.json({ error: 'Não foi possível salvar.' }, { status: 500 });
        const body = JSON.parse(String(init.body));
        if (init.method === 'POST') {
          created = body;
          team.push({
            id: 1,
            active: 1,
            name: body.name,
            working_days: '[1,2,3,4,5]',
            start_hour: '08:00',
            end_hour: '18:00',
            break_start: body.breakStart,
            break_end: body.breakEnd,
            procedures_json: JSON.stringify(body.procedures),
            catalog_scope_json: JSON.stringify(body.catalogScope),
          });
        } else {
          edited = body;
          if ('active' in body) team[0].active = Number(body.active);
          if ('breakStart' in body) team[0].break_start = body.breakStart;
          if ('breakEnd' in body) team[0].break_end = body.breakEnd;
          if ('catalogScope' in body) {
            team[0].catalog_scope_json = JSON.stringify(body.catalogScope);
            team[0].procedures_json = JSON.stringify(body.procedures);
          }
        }
        return window.Response.json({ success: true, id: 1 });
      }
      if (failLoad) return window.Response.json({}, { status: 503 });
      return window.Response.json({ professionals: team });
    }) as any;

    window.selectNavigationTab('agenda');
    await settle();
    failLoad = true;
    assert.equal(field('agendaProfessionalsLink').getAttribute('href'), '#agenda/profissionais');
    click('agendaProfessionalsLink');
    await settle();
    assert.equal(window.location.hash, '#agenda/profissionais');
    assert.equal(
      document.querySelector('[data-nav-tab="agenda"]')?.getAttribute('aria-current'),
      'page',
    );
    assert.equal(field('viewProfessionals').classList.contains('hidden'), false);
    assert.equal(modal.classList.contains('hidden'), true);
    assert.equal(
      field('professionalsStatus').textContent,
      'Não foi possível carregar os profissionais.',
    );

    failLoad = false;
    field('retryProfessionals').querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    assert.equal(field('professionalsStatus').textContent, 'Nenhum profissional cadastrado.');

    click('createProfessional');
    assert.equal(document.activeElement?.id, 'profName');
    assert.equal(form.querySelector('label[for="profName"]')?.textContent, 'Nome *');
    assert.equal(field('profServicesLabel').textContent, 'Serviços');
    assert.match(field('profProceduresCheckboxes').textContent!, /Não há serviços cadastrados/);
    assert.doesNotMatch(form.textContent!, /Incluir automaticamente novos serviços/);
    const help = form.querySelector('[data-pazo-help-hover]')!;
    help.dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.match(
      document.querySelector('[role="tooltip"]')?.textContent ?? '',
      /Marque apenas os serviços que este profissional realiza/,
    );
    help.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(document.querySelector('[role="tooltip"]'), null);
    assert.equal(modal.classList.contains('hidden'), false);
    assert.equal(document.getElementById('profSpecialty'), null);
    assert.equal(input('profHasBreak').checked, false);
    assert.equal(field('profBreakFields').hidden, true);
    input('profName').value = 'Marina';
    input('profHasBreak').click();
    assert.equal(field('profBreakFields').hidden, false);
    assert.equal(input('profBreakStart').value, '');
    form.requestSubmit();
    assert.ok(form.querySelector('.pazo-field-error'));
    input('profBreakStart').value = '12:00';
    input('profBreakEnd').value = '13:00';
    form.requestSubmit();
    await settle();
    assert.match(form.textContent!, /Não foi possível salvar/);
    assert.equal(input('profName').value, 'Marina');
    assert.equal(input('profBreakStart').value, '12:00');

    failSave = false;
    form.requestSubmit();
    await settle();
    assert.equal(created?.breakStart, '12:00');
    assert.equal(created?.breakEnd, '13:00');
    assert.match(list.textContent!, /Marina/);
    assert.match(list.textContent!, /Almoço 12:00–13:00/);

    click('editProfessional-1');
    assert.equal(input('profHasBreak').checked, true);
    assert.equal(input('profBreakEnd').value, '13:00');
    modal.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(document.activeElement?.id, 'editProfessional-1');

    click('editProfessional-1');
    input('profHasBreak').click();
    form.requestSubmit();
    await settle();
    assert.equal(team[0].break_start, null);
    assert.equal(team[0].break_end, null);
    assert.equal(edited?.catalogScope, undefined);
    assert.doesNotMatch(list.textContent!, /Almoço/);

    window.pazoState.currentConfig = { procedure_items: [{ id: 'consulta', name: 'Consulta' }] };
    click('editProfessional-1');
    const service = form.querySelector<HTMLInputElement>('input[data-service-id="consulta"]')!;
    assert.equal(service.checked, false);
    assert.doesNotMatch(
      field('profProceduresCheckboxes').textContent!,
      /Não há serviços cadastrados/,
    );
    service.click();
    form.requestSubmit();
    await settle();
    assert.deepEqual(edited?.catalogScope, { mode: 'only', ids: ['consulta'] });

    const rowAction = (text: string) =>
      [...list.querySelectorAll('button')].find((button) => button.textContent === text)!.click();
    rowAction('Pausar');
    await settle();
    assert.match(list.textContent!, /Pausado/);
    rowAction('Reativar');
    await settle();
    assert.match(list.textContent!, /Ativo/);
    rowAction('Excluir');
    document.querySelector<HTMLButtonElement>('#pazoConfirmDialog [data-confirm-accept]')!.click();
    await settle();
    assert.equal(field('professionalsStatus').textContent, 'Nenhum profissional cadastrado.');

    field('viewProfessionals').querySelector('a')!.click();
    await settle();
    assert.equal(document.body.dataset.view, 'agenda');
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: false };
    window.selectNavigationTab('agenda/profissionais');
    assert.equal(document.body.dataset.view, 'agenda');
    assert.equal(field('agendaProfessionalsLink').classList.contains('hidden'), true);
    window.pazoState.currentUser.canManageWorkspace = true;
    window.currentAccess.modules.agenda = false;
    window.selectNavigationTab('agenda/profissionais');
    assert.equal(document.body.dataset.view, 'chat');
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda abre no dia de Brasília e só muda de ano na meia-noite local', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js']);
  try {
    let instant = '2027-01-01T01:30:00Z';
    window.getNowBrasilia = () => new window.Date(instant);
    window.eval(fs.readFileSync('public/js/inbox/agenda.js', 'utf8'));
    const title = window.document.getElementById('calendarMonthTitle')!;
    assert.equal(window.calSelectedDate, '2026-12-31');
    window.renderCalendar();
    assert.equal(title.textContent, 'Dezembro de 2026');
    assert.match(
      window.document.querySelector('[data-cal-date="2026-12-31"]')!.textContent,
      /Hoje/,
    );
    window.calNavigateMonth(-1);
    assert.equal(title.textContent, 'Novembro de 2026');
    instant = '2027-01-01T03:00:00Z';
    window.calGoToToday();
    assert.equal(title.textContent, 'Janeiro de 2027');
    assert.match(
      window.document.querySelector('[data-cal-date="2027-01-01"]')!.textContent,
      /Hoje/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda filtra somente o card diário e atualiza sem perder o dia ou o profissional', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
  ]);
  try {
    const { document } = window;
    const select = document.getElementById(
      'dailyProfessionalFilter',
    ) as unknown as HTMLSelectElement;
    const day = document.getElementById('dailyScheduleList')!;
    const table = document.getElementById('appointmentTableBody')!;
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.loadAgendaBlocks = async () => {};
    window.loadOnboarding = async () => {};
    window.applyCommercialLocks = () => {};
    const team: Array<{ id: number; name: string; active: number }> = [];
    const appointment = (id: number, professionalId: number, patient: string, date: string) => ({
      id,
      professional_id: professionalId,
      patient_name: patient,
      procedure: 'Consulta',
      status: 'agendado',
      scheduled_at: date + ' 10:00',
      duration: '30 min',
    });
    const bookings = [
      appointment(1, 1, 'Joana', '2030-01-02'),
      appointment(2, 2, 'José', '2030-01-02'),
    ];
    window.fetch = (async (path: string) =>
      window.Response.json(
        path === '/api/professionals' ? { professionals: team } : { appointments: bookings },
      )) as any;

    window.selectNavigationTab('agenda');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(select.value, '');
    assert.equal(select.options[1].textContent, 'Sem profissionais cadastrados');
    assert.equal(select.options[1].disabled, true);
    trigger(window, 'dailyProfessionalFilter').click();
    assert.ok(document.querySelector('.pazo-option-divider'));
    window.pazoUI.close();
    assert.equal(document.getElementById('agendaRefreshIcon'), null);

    team.push({ id: 1, name: 'Ana', active: 1 }, { id: 2, name: 'Gil', active: 1 });
    await window.loadProfessionals();
    window.calSelectDay('2030-01-02');
    assert.match(day.textContent!, /Joana/);
    assert.match(day.textContent!, /José/);
    select.value = '1';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(day.textContent!, /Joana/);
    assert.doesNotMatch(day.textContent!, /José/);
    assert.match(table.textContent!, /José/);

    window.calSelectDay('2030-01-03');
    bookings.push(appointment(3, 1, 'Pedido da IA', '2030-01-03'));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new window.Event('visibilitychange'));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(select.value, '1');
    assert.match(day.textContent!, /Pedido da IA/);
    assert.doesNotMatch(day.textContent!, /Joana/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil de reunião salva o serviço, os closers selecionados e a estratégia de horário', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const field = (id: string) => window.document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const config = field('ruleConfig');
    let items: Record<string, unknown>[] = [];
    const writes: any[] = [];
    let professionals: { id: number; name: string; all_services: boolean }[] = [];
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/rules' && init?.method === 'POST') {
        const data = JSON.parse(String(init.body));
        writes.push(data);
        return window.Response.json({ rule: { ...data, id: 'criado', channels: [] } });
      }
      return window.Response.json(
        path === '/api/catalog'
          ? { items, professionals, revision: 'catálogo', agenda: true }
          : { rules: [] },
      );
    }) as any;

    window.selectNavigationTab('regras');
    await settle();
    click('createRule');
    const objective = field('ruleObjectiveForm').querySelector<HTMLInputElement>(
      'input[value="qualify_handoff"]',
    )!;
    const objectiveRow = objective.closest('.pazo-rule-objective')!;
    assert.equal(objectiveRow.querySelector('.pazo-description'), null);
    assert.match(
      objectiveRow.querySelector('[data-pazo-help-hover]')!.getAttribute('data-pazo-help')!,
      /Se o lead for qualificado/,
    );
    objective.checked = true;
    click('continueRuleObjective');
    const mode = config.querySelector<HTMLSelectElement>('[name="attendance_mode"]')!;
    const setMode = (value: string) => {
      mode.value = value;
      mode.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    assert.deepEqual(
      [...mode.options].map((option) => option.value),
      ['', 'chat', 'local_agenda_with_room_link'],
    );
    assert.equal(config.querySelector('[name="handoff_rules"]'), null);
    assert.equal(mode.closest('section')?.querySelector('h3 [data-pazo-help-hover]'), null);
    const questions = config.querySelector('[data-playbook-group="qualification_questions"]')!;
    assert.equal(
      questions.className,
      field('ruleReplies').querySelector('[data-playbook-group="faq_items"]')!.className,
    );
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 0);
    questions.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    const question = questions.querySelector<HTMLTextAreaElement>(
      '[data-playbook-field="question"]',
    )!;
    question.value = 'Qual é sua meta?';
    questions.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 2);
    questions.querySelectorAll<HTMLButtonElement>('[data-playbook-remove]')[1].click();
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 1);
    const phone = config.querySelector<HTMLInputElement>('input[name="whatsapp_phone"]')!;
    const room = config.querySelector<HTMLInputElement>('input[name="room_link"]')!;
    const schedule = config.querySelector<HTMLElement>('[data-meeting-schedule]')!;
    assert.equal(phone.disabled, true);
    assert.equal(room.disabled, true);
    setMode('chat');
    assert.equal(schedule.hidden, true);
    assert.equal(phone.required, true);
    assert.equal(phone.disabled, false);
    assert.equal(room.disabled, true);
    phone.value = '(11) 99999-0000';
    phone.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(phone.value, '11999990000');
    setMode('local_agenda_with_room_link');
    assert.equal(schedule.hidden, false);
    assert.equal(phone.disabled, true);
    assert.equal(room.disabled, false);
    assert.ok(room.closest('[data-room-link]')?.querySelector('label + [data-pazo-help-hover]'));
    await settle();
    const closers = config.querySelector<HTMLDetailsElement>('[data-meeting-closers]')!;
    closers.querySelector('summary')!.click();
    assert.match(
      closers.querySelector('[data-closer-options]')!.textContent!,
      /Não há profissionais disponíveis/,
    );
    assert.equal(config.querySelector('[data-create-meeting-service]'), null);
    assert.equal(config.querySelector('a[href="#agenda"]'), null);
    assert.equal(config.querySelector('[name="outside_hours_instruction"]'), null);
    assert.equal(config.querySelector('[name="duration"]'), null);
    config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Meu funil';

    professionals = [
      { id: 1, name: 'Ana', all_services: true },
      { id: 2, name: 'Gil', all_services: true },
      { id: 3, name: 'Lia', all_services: false },
    ];
    items = [
      {
        id: 'estrategia',
        kind: 'service',
        name: 'Estratégia',
        duration: '45 min',
        pricing: 'free',
        eligible: true,
        pending: [],
        professional_ids: [1, 2],
      },
    ];
    config.querySelector<HTMLButtonElement>('[data-refresh-professionals]')!.click();
    await settle();
    assert.equal(config.querySelector<HTMLInputElement>('[name="name"]')!.value, 'Meu funil');
    const service = config.querySelector<HTMLSelectElement>('[name="service_id"]')!;
    assert.equal(service.options[1].textContent, 'Estratégia · 45 min');
    service.value = 'estrategia';
    service.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.ok(
      config.querySelector('label[for="ruleMeetingService"] + [aria-label="Ajuda sobre serviço"]'),
    );
    assert.ok(
      closers
        .closest('[data-meeting-closers-field]')
        ?.querySelector('[aria-label="Ajuda sobre responsável pela reunião"]'),
    );
    const choices = [...closers.querySelectorAll<HTMLInputElement>('[name="professional_ids"]')];
    assert.deepEqual(
      choices.map((choice) => choice.value),
      ['1', '2'],
    );
    assert.match(closers.querySelector('summary')!.textContent!, /Selecione quem faz a reunião/);
    for (const choice of choices) choice.click();
    assert.match(closers.querySelector('summary')!.textContent!, /Ana, Gil/);
    const policy = schedule.querySelector<HTMLSelectElement>('select')!;
    assert.deepEqual(
      [...policy.options].map((option) => option.value),
      ['', 'customer_preference', 'earliest_available'],
    );
    policy.value = 'earliest_available';
    room.value = 'https://meet.google.com/abc-defg-hij';
    questions.querySelector<HTMLButtonElement>('[data-playbook-remove]')!.click();
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 0);
    click('saveRule');
    assert.equal(writes.length, 0);
    assert.match(
      field('ruleEditorError').textContent!,
      /Informe de 1 a 10 perguntas de qualificação/,
    );
    questions.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
    questions.querySelector<HTMLTextAreaElement>('[data-playbook-field="question"]')!.value =
      'Qual é sua meta?';
    click('saveRule');
    await settle();
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].steps.qualification_questions, ['Qual é sua meta?']);
    assert.equal(writes[0].steps.whatsapp_phone, undefined);
    assert.equal(writes[0].steps.room_link, room.value);
    assert.equal(writes[0].steps.professional_id, undefined);
    assert.deepEqual(writes[0].steps.professional_ids, [1, 2]);
    assert.equal(writes[0].steps.scheduling_policy, 'earliest_available');
    assert.deepEqual(writes[0].behavior, {});
  } finally {
    await window.happyDOM.close();
  }
});

test('Agendar serviço permite selecionar serviços pagos e gratuitos juntos (Os dois) e restaura a condição ao editar', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const settle = () => window.happyDOM.whenAsyncComplete();
    const items = [
      {
        id: 'limpeza',
        name: 'Limpeza',
        kind: 'service',
        pricing: 'paid',
        price: '120',
        currency: 'BRL',
        duration: '30 min',
        eligible: true,
      },
      {
        id: 'avaliacao',
        name: 'Avaliação',
        kind: 'service',
        pricing: 'free',
        duration: '20 min',
        eligible: true,
      },
    ];
    let saved: any;
    window.pazoState.currentUser = { tenantId: 'test', canManageWorkspace: true };
    window.currentAccess = { modules: { agenda: true } };
    window.loadOnboarding = async () => true;
    window.showToast = () => {};
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        saved = { ...JSON.parse(String(init.body)), id: 'misto', updated_at: '1', channels: [] };
        return window.Response.json({ rule: saved }, { status: 201 });
      }
      if (path === '/api/catalog') return window.Response.json({ items });
      if (path === '/api/rules/misto') return window.Response.json({ rule: saved });
      return window.Response.json({ rules: saved ? [saved] : [] });
    }) as any;

    window.selectNavigationTab('regras');
    await settle();
    click('createRule');
    field('ruleObjectiveForm').querySelector<HTMLInputElement>(
      'input[value="schedule_service"]',
    )!.checked = true;
    click('continueRuleObjective');
    await settle();
    const pricing = field('ruleServicePricing') as HTMLSelectElement;
    pricing.value = 'both';
    pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    await settle();
    const config = field('ruleConfig');
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="limpeza"]')!.click();
    config.querySelector<HTMLInputElement>('[data-catalog-choice][value="avaliacao"]')!.click();
    config.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Serviços gerais';
    click('ruleBehaviorTab');
    assert.equal(
      (field('ruleBehavior').querySelector('[data-pricing-behavior-field]') as HTMLElement).hidden,
      false,
    );
    click('saveRule');
    await settle();
    assert.equal(saved.objective_type, 'schedule_service');
    assert.deepEqual(saved.steps.service_ids, ['limpeza', 'avaliacao']);

    field('ruleList').querySelector<HTMLButtonElement>('[data-rule-id="misto"]')!.click();
    await settle();
    assert.equal((field('ruleServicePricing') as HTMLSelectElement).value, 'both');
    const checked = [
      ...field('ruleConfig').querySelectorAll<HTMLInputElement>('[data-catalog-choice]:checked'),
    ].map((el) => el.value);
    assert.deepEqual(checked, ['limpeza', 'avaliacao']);
  } finally {
    await window.happyDOM.close();
  }
});

test('paleta adaptável acompanha o canal em Ativação e no Simulador mantendo outras páginas neutras', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'ws_a'), [
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    window.__PAZO_CONTEXT__ = { userSlug: 'u_test', workspaceSlug: 'ws_a' };
    window.pazoState.currentUser = { tenantId: 'ws_a', canManageWorkspace: true };
    window.loadRuleChannels = async () => {};
    window.loadOnboarding = async () => true;
    window.loadRulesView = async () => {};
    const doc = window.document;

    window.selectNavigationTab('ativacao');
    assert.equal(doc.body.dataset.channel, 'whatsapp');

    doc.getElementById('instagramAttendanceTab')!.click();
    assert.equal(doc.body.dataset.channel, 'instagram');

    window.selectNavigationTab('regras');
    assert.equal(doc.body.dataset.channel, undefined);

    const simChannel = doc.getElementById('simulationChannel') as HTMLSelectElement;
    simChannel.value = 'instagram';
    simChannel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('attendanceSimulation')!.dataset.channelTheme, 'instagram');
    assert.equal(doc.body.dataset.channel, undefined);

    simChannel.value = 'whatsapp';
    simChannel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('attendanceSimulation')!.dataset.channelTheme, 'whatsapp');
  } finally {
    await window.happyDOM.close();
  }
});

test('Landing alterna prévia entre WhatsApp e Instagram e sincroniza tema claro e escuro', async () => {
  const window = await dom(LANDING_HTML, ['public/js/theme-init.js', 'public/js/landing.js']);
  try {
    const doc = window.document;
    const stage = doc.getElementById('heroStage')!;
    assert.equal(stage.getAttribute('data-channel-theme'), 'whatsapp');
    assert.equal(doc.getElementById('previewPanelWhatsapp')!.hidden, false);
    assert.equal(doc.getElementById('previewPanelInstagram')!.hidden, true);

    doc.getElementById('previewTabInstagram')!.click();
    assert.equal(stage.getAttribute('data-channel-theme'), 'instagram');
    assert.equal(doc.getElementById('previewPanelWhatsapp')!.hidden, true);
    assert.equal(doc.getElementById('previewPanelInstagram')!.hidden, false);

    assert.equal(doc.documentElement.classList.contains('dark'), false);
    doc.getElementById('publicThemeToggle')!.click();
    assert.equal(doc.documentElement.classList.contains('dark'), true);
    assert.equal(window.localStorage.getItem('pazo_theme'), 'dark');
  } finally {
    await window.happyDOM.close();
  }
});

test('escapeHtml é única, segura contra null/undefined/números e não duplica regex nos bundles do painel', async () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(0), '0');
  assert.equal(escapeHtml(42), '42');
  assert.equal(
    escapeHtml(`<a href="x" title='y'>&</a>`),
    '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;',
  );

  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    assert.equal(typeof window.escapeHtml, 'function');
    assert.equal(window.escapeHtml, window.pazoData.escapeHtml);
    assert.equal(window.escapeHtml!(null), '');
    assert.equal(window.escapeHtml!(undefined), '');
    assert.equal(window.escapeHtml!(0), '0');
    assert.equal(
      window.escapeHtml!(`<script>'&"</script>`),
      '&lt;script&gt;&#39;&amp;&quot;&lt;/script&gt;',
    );
  } finally {
    await window.happyDOM.close();
  }

  const bundles = fs.readdirSync('public/js/inbox').filter((name) => name.endsWith('.js'));
  const bundlesWithEscapeRegex = bundles.filter((name) =>
    fs.readFileSync(`public/js/inbox/${name}`, 'utf8').includes('[&<>"\']'),
  );
  assert.deepEqual(bundlesWithEscapeRegex, ['data.js']);
  for (const name of bundles) {
    assert.doesNotMatch(
      fs.readFileSync(`public/js/inbox/${name}`, 'utf8'),
      /\bescapeHtml2\b/,
      name,
    );
  }
});

test('Proteção contra zoom iOS Safari cobre inputs, textareas, selects, popover search e dispositivos touch, e /admin carrega fonte variável', () => {
  const css = fs.readFileSync('public/css/pazo.css', 'utf8');
  assert.match(
    css,
    /@media \(max-width: 860px\), \(hover: none\) and \(pointer: coarse\) \{[\s\S]*?\.pazo-dashboard select:not\(\.pazo-native-control\)[\s\S]*?\.pazo-public select:not\(\.pazo-native-control\)[\s\S]*?\.pazo-popover-search[\s\S]*?font-size: 16px;/,
  );
  assert.ok(ADMIN_HTML.includes('Plus+Jakarta+Sans:wght@400..800'));
});

test('Adaptação de canal mantém o shell do dashboard neutro e preserva contornos e item ativo do menu', () => {
  const css = fs.readFileSync('public/css/pazo.css', 'utf8');
  assert.match(
    css,
    /:where\(body\[data-channel\]\) :where\([\s\S]*?\.pazo-sidebar,[\s\S]*?\.pazo-dashboard-page-header,[\s\S]*?\.pazo-account-menu,[\s\S]*?\.pazo-support-panel,[\s\S]*?\.pazo-support-launcher,[\s\S]*?#modalCreateWorkspace,[\s\S]*?--pazo-panel:var\(--pazo-neutral-panel\)/,
  );
  assert.match(
    css,
    /body\[data-channel\] \.pazo-sidebar \{ border-right-color:var\(--pazo-channel-line\); \}/,
  );
  assert.match(
    css,
    /body\[data-channel\] \.pazo-sidebar \.pazo-nav-item\[aria-current=page\] \{[\s\S]*?color:var\(--pazo-channel-accent\);[\s\S]*?background:var\(--pazo-channel-accent-soft\);/,
  );
  assert.match(
    css,
    /body\[data-channel\] \.pazo-dashboard-page-header \{ border-bottom-color:var\(--pazo-channel-line\); \}/,
  );
  assert.match(
    css,
    /body\[data-channel\] \.pazo-support-chat \{ border-top-color:var\(--pazo-channel-line\); \}/,
  );
  assert.match(
    css,
    /body\[data-channel\] \.pazo-support-chat \{ border-left-color:var\(--pazo-channel-line\); \}/,
  );
});

test('workspaceSettingsMissing avalia pendências essenciais em solo, equipe, endereço físico e saúde sem travar por campos opcionais', () => {
  // Workspace novo sem respostas no card Dados
  const emptyMissing = workspaceSettingsMissing({ clinic_name: '' }, { health: false });
  assert.ok(emptyMissing.includes('Estrutura (trabalho sozinho ou equipe)'));
  assert.ok(emptyMissing.includes('Formato de atendimento'));
  assert.ok(emptyMissing.includes('Endereço físico'));

  // Solo pessoal + online sem endereço + 24h completo (mesmo sem campos opcionais)
  assert.deepEqual(
    workspaceSettingsMissing(
      {
        clinic_name: 'Ana Silva',
        team_structure: 'solo',
        solo_identity_mode: 'personal',
        solo_profile_name: 'Ana Silva',
        service_mode: 'online',
        has_physical_address: false,
        hours_mode: 'always',
      },
      { health: false },
    ),
    [],
  );

  // Solo marca + agendado + endereço físico + saúde exige marca, horários, endereço e CRO/CRM (sem exigir doctor_name oculto)
  const soloHealthIncomplete = workspaceSettingsMissing(
    {
      clinic_name: '',
      team_structure: 'solo',
      solo_identity_mode: 'brand',
      solo_profile_name: 'Dra. Ana',
      service_mode: 'in_person',
      has_physical_address: true,
      hours_mode: 'scheduled',
    },
    { health: true },
  );
  assert.ok(soloHealthIncomplete.includes('Nome do negócio / marca'));
  assert.ok(soloHealthIncomplete.includes('Seus horários de atendimento'));
  assert.ok(soloHealthIncomplete.includes('Endereço completo'));
  assert.ok(soloHealthIncomplete.includes('Registro profissional (CRO/CRM)'));
  assert.ok(!soloHealthIncomplete.includes('Responsável técnico'));

  assert.deepEqual(
    workspaceSettingsMissing(
      {
        clinic_name: 'Estúdio Ana',
        team_structure: 'solo',
        solo_identity_mode: 'brand',
        solo_profile_name: 'Dra. Ana',
        service_mode: 'in_person',
        has_physical_address: true,
        hours_mode: 'scheduled',
        hours: 'Segunda a Sexta das 09h às 18h',
        address: 'Rua das Flores, 100',
        doctor_cro: 'CRO-SP 12345',
      },
      { health: true },
    ),
    [],
  );

  // Equipe + saúde exige Responsável técnico e CRO/CRM (sem exigir horários globais nem campos opcionais)
  const teamHealthIncomplete = workspaceSettingsMissing(
    {
      clinic_name: 'Clínica Vida',
      team_structure: 'team',
      service_mode: 'hybrid',
      has_physical_address: true,
      address: 'Av. Brasil, 200',
    },
    { health: true },
  );
  assert.deepEqual(teamHealthIncomplete, [
    'Responsável técnico',
    'Registro profissional (CRO/CRM)',
  ]);

  assert.deepEqual(
    workspaceSettingsMissing(
      {
        clinic_name: 'Clínica Vida',
        team_structure: 'team',
        service_mode: 'hybrid',
        has_physical_address: true,
        address: 'Av. Brasil, 200',
        doctor_name: 'Dr. Roberto',
        doctor_cro: 'CRM-SP 98765',
      },
      { health: true },
    ),
    [],
  );
});

test('Comunicação adaptativa (solo, equipe e neutro) atualiza ajudas de funis, catálogo, atendimento e aviso amarelo em Configurações', async () => {
  assert.match(
    ruleObjectiveSummary('schedule_service', 'solo'),
    /atendimento agendado com você.*sua Agenda Pazo.*diretamente com você/s,
  );
  assert.doesNotMatch(
    ruleObjectiveSummary('schedule_service', 'solo'),
    /sua equipe|profissional que realiza/,
  );
  assert.match(
    ruleObjectiveSummary('schedule_service', 'team'),
    /com sua equipe.*profissional que realiza/s,
  );
  assert.match(ruleObjectiveSummary('schedule_service', null), /você ou sua equipe/);
  assert.match(ruleObjectiveSummary('qualify_handoff', 'solo'), /reunião com você\./);
  assert.match(ruleObjectiveSummary('sell_link', 'solo'), /você confirma o pagamento/);
  assert.match(
    ruleObjectiveSummary('support_triage', 'solo'),
    /suas Configurações e todo o seu catálogo/,
  );

  const okJson = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  window.__PAZO_CONTEXT__ = { workspaceSlug: 'ws-adapt', userSlug: 'ana' };
  window.currentUser = { canManageWorkspace: true, canManageBilling: true };
  window.currentAccess = {
    can_prepare: true,
    can_read_history: true,
    can_operate: false,
    team_structure: 'solo',
    settings_missing: ['Endereço completo', 'Registro profissional (CRO/CRM)'],
    modules: { agenda: true, crm: true, tracking: true, followup: false, health: true },
    readiness: { training: false, agenda: true, whatsapp: false },
    channels: {
      whatsapp: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        requires_agenda: true,
        rule: { id: 'f1', name: 'Qualificar', objective_type: 'qualify_handoff', updated_at: '' },
        readiness: { training: false, agenda: true, whatsapp: false },
        blockers: [],
      },
      instagram: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        requires_agenda: false,
        readiness: { training: false, agenda: true, whatsapp: false },
        blockers: [],
      },
    },
  };
  window.fetch = (async (url: string) => {
    if (url === '/api/catalog') {
      return okJson({
        agenda: true,
        team_structure: 'solo',
        service_mode: 'online',
        revision: 'r1',
        professionals: [{ id: 1, name: 'Ana', all_services: true }],
        items: [
          {
            id: 's1',
            kind: 'service',
            modality: 'online',
            name: 'Sessão',
            duration: '50 min',
            pricing: 'paid',
            price: 'R$ 150',
            note: 'Online',
            eligible: true,
            pending: [],
            professional_ids: [1],
          },
        ],
      });
    }
    if (url === '/api/rules') return okJson({ rules: [] });
    if (url === '/api/onboarding') return okJson({ access: window.currentAccess });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    window.syncWorkspaceGatingUI();

    // Aviso amarelo no menu lateral listando o que falta
    const warnIcon = doc.getElementById('workspaceSettingsWarningIcon')!;
    const settingsBtn = doc.getElementById('workspaceSettingsIconBtn')!;
    assert.equal(warnIcon.hidden, false);
    assert.match(settingsBtn.title, /Endereço completo.*Registro profissional \(CRO\/CRM\)/);

    // Sem pendências, aviso some (sem checkmark)
    window.currentAccess.settings_missing = [];
    window.syncSettingsWarningBadge!();
    assert.equal(warnIcon.hidden, true);
    assert.equal(settingsBtn.title, 'Configurações');

    // Ajudas ? de objetivos de funil e Ativação adaptam para Solo
    const scheduleHelp = doc
      .querySelector('[data-rule-objective-help="schedule_service"]')!
      .getAttribute('data-pazo-help')!;
    assert.match(scheduleHelp, /atendimento agendado com você/);
    assert.doesNotMatch(scheduleHelp, /sua equipe/);
    const allowCatalogHelp = doc
      .querySelector('[data-allow-catalog-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(allowCatalogHelp, /encaminha para você\./);
    assert.doesNotMatch(allowCatalogHelp, /sua equipe/);
    assert.match(
      doc.querySelector('[data-fallback-option="wait"]')!.textContent!,
      /aguardar o seu retorno/,
    );
    assert.equal(
      doc.getElementById('chatCrucialLockTitle')!.textContent,
      'A IA precisa conhecer o seu trabalho',
    );

    // Ajuda de condição de pagamento no Catálogo de Serviços adapta para Solo
    window.selectNavigationTab('catalogo/servicos');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createService') as HTMLButtonElement).click();
    const pricingHelpBtn = doc.querySelector('[aria-label="Ajuda sobre condição de pagamento"]');
    assert.match(
      pricingHelpBtn?.getAttribute('data-pazo-help') || '',
      /você pode apresentar um serviço pago/,
    );
    assert.doesNotMatch(pricingHelpBtn?.getAttribute('data-pazo-help') || '', /sua equipe/);

    // Editor da regra adapta ajudas internas para Solo
    window.selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createRule') as HTMLButtonElement).click();
    (doc.querySelector('input[name="objective"][value="qualify_handoff"]') as any).checked = true;
    (doc.getElementById('continueRuleObjective') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    const roomHelp = doc
      .querySelector('[data-room-link] [data-pazo-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(roomHelp, /só envia este link.*confirmada na agenda/);
    assert.doesNotMatch(roomHelp, /closers/);

    // Trocar para Equipe adapta todos os textos imediatamente
    window.currentAccess.team_structure = 'team';
    window.syncWorkspaceGatingUI();
    assert.match(
      doc
        .querySelector('[data-rule-objective-help="schedule_service"]')!
        .getAttribute('data-pazo-help')!,
      /com sua equipe/,
    );
    assert.match(
      doc.querySelector('[data-allow-catalog-help]')!.getAttribute('data-pazo-help')!,
      /encaminha para a sua equipe\./,
    );
    assert.match(
      doc.querySelector('[data-fallback-option="wait"]')!.textContent!,
      /aguardar um especialista/,
    );

    // CSS mantém indicador amarelo visível mesmo no menu recolhido
    const css = fs.readFileSync('public/css/pazo.css', 'utf8');
    assert.match(css, /\.pazo-nav-warning-icon\{[^}]*color:#d97706/);
    assert.match(
      css,
      /\.pazo-sidebar-collapsed[\s\S]*?\.pazo-nav-warning-icon\{position:absolute;/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Toasts seguem verde = concluído, amarelo = aviso e vermelho = erro, e salvar Configurações sempre usa toast verde', async () => {
  const okJson = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/training.js',
  ]);
  window.__PAZO_CONTEXT__ = { workspaceSlug: 'ws-toast', userSlug: 'ana' };
  window.currentUser = { canManageWorkspace: true, canManageBilling: true };
  window.currentAccess = {
    can_prepare: true,
    can_read_history: true,
    can_operate: false,
    team_structure: 'solo',
    settings_missing: ['Endereço completo'],
    modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
    readiness: { training: false, agenda: false, whatsapp: false },
    channels: {
      whatsapp: {
        ready: false,
        enabled: false,
        requires_catalog: true,
        readiness: { training: false, agenda: false, whatsapp: false },
        blockers: ['bookable_offer'],
      },
      instagram: {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: false, agenda: false, whatsapp: false },
        blockers: [],
      },
    },
  };
  window.renderConversationList = () => {};
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/business/config' && init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body || '{}'));
      return okJson({ success: true, config: { clinic_name: 'Ana', ...patch } });
    }
    if (url === '/api/workspace' && init?.method === 'PATCH') return okJson({ success: true });
    if (url === '/api/onboarding') return okJson({ access: window.currentAccess });
    if (url === '/api/workspaces') return okJson({ workspaces: [] });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    const toast = doc.getElementById('toastNotification')!;
    const icon = doc.getElementById('toastIcon')!;

    // Verde = concluído
    window.showToast!('Operação concluída', 'emerald');
    assert.equal(toast.dataset.toastTone, 'success');
    assert.match(icon.className, /fa-circle-check/);
    assert.match(icon.className, /is-success/);

    // Amarelo = aviso
    window.showToast!('Revise os horários', 'amber');
    assert.equal(toast.dataset.toastTone, 'warning');
    assert.match(icon.className, /fa-triangle-exclamation/);
    assert.match(icon.className, /is-warning/);

    // Vermelho = erro
    window.showToast!('Falha na operação', 'rose');
    assert.equal(toast.dataset.toastTone, 'error');
    assert.match(icon.className, /fa-circle-exclamation/);
    assert.match(icon.className, /is-error/);

    // Salvar Configurações com sucesso dispara toast verde mesmo sem serviços cadastrados no Catálogo
    (doc.getElementById('wsEditName') as HTMLInputElement).value = 'Workspace Ana';
    (doc.querySelector('input[name="wsTeamStructure"][value="solo"]') as any).checked = true;
    (doc.querySelector('input[name="wsHealthMode"][value="no"]') as any).checked = true;
    (doc.querySelector('input[name="wsServiceMode"][value="online"]') as any).checked = true;
    (doc.querySelector('input[name="wsHasPhysicalAddress"][value="no"]') as any).checked = true;
    (doc.querySelector('input[name="wsHoursMode"][value="always"]') as any).checked = true;
    (doc.getElementById('cfgSoloName') as HTMLInputElement).value = 'Ana Silva';
    window.syncBusinessSettingsFlow();
    await window.saveBusinessConfig();
    assert.equal(toast.dataset.toastTone, 'success');
    assert.match(icon.className, /fa-circle-check/);
    assert.match(icon.className, /is-success/);
    assert.equal(doc.getElementById('toastMsg')!.textContent, 'Configurações salvas.');

    const css = fs.readFileSync('public/css/pazo.css', 'utf8');
    assert.match(css, /\.pazo-toast-icon\.is-success\{color:#34d399\}/);
    assert.match(css, /\.pazo-toast-icon\.is-warning\{color:#fbbf24\}/);
    assert.match(css, /\.pazo-toast-icon\.is-error\{color:#f87171\}/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Todos os data-pazo-help em INBOX_HTML têm texto completo sem truncamento por aspas e removem ajudas redundantes', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const doc = window.document;
    const helps = Array.from(doc.querySelectorAll('[data-pazo-help]'));
    assert.ok(helps.length > 0);
    for (const el of helps) {
      const text = (el.getAttribute('data-pazo-help') || '').trim();
      assert.ok(
        text.length >= 30,
        `Tooltip muito curto/truncado em ${el.getAttribute('aria-label')}: ${JSON.stringify(text)}`,
      );
    }
    assert.equal(doc.querySelector('#agendaBlocksSection [data-pazo-help]'), null);
    assert.match(
      doc.querySelector('#agendaBlocksSection .pazo-field-hint')?.textContent ?? '',
      /almoço.*Horário de Brasília/,
    );
  } finally {
    await window.happyDOM.close();
  }
});

test('Template html`` auto-escapa payloads XSS, preserva TrustedHtml composto e safeJsonForScript protege tag script', async () => {
  const xssName = '"><img src=x onerror=alert(1)><script>evil()</script>';
  const badge = safeHtml`<span class="badge">${xssName}</span>`;
  const rendered = safeHtml`<div data-user="${xssName}">${badge}${[safeHtml`<b>ok</b>`, '<svg onload=1>']}</div>`;

  const window = await dom('<!DOCTYPE html><div id="root"></div>', []);
  try {
    const root = window.document.getElementById('root')!;
    renderHtml(root, rendered);
    assert.equal(root.querySelector('img'), null);
    assert.equal(root.querySelector('script'), null);
    assert.equal(root.querySelector('svg'), null);
    assert.equal(root.querySelector('.badge')?.textContent, xssName);
    assert.equal(root.querySelector('b')?.textContent, 'ok');
    assert.equal(root.querySelector('[data-user]')?.getAttribute('data-user'), xssName);
    assert.ok(root.textContent?.includes('<svg onload=1>'));

    renderHtml(root, rawHtml('<em data-trusted="1">seguro</em>'));
    assert.equal(root.querySelector('em')?.getAttribute('data-trusted'), '1');
  } finally {
    await window.happyDOM.close();
  }

  const serialized = safeJsonForScript({
    userName: '</script><script>alert(1)</script>&\u2028\u2029',
  });
  assert.ok(!serialized.includes('</script>'));
  assert.ok(!serialized.includes('<'));
  assert.ok(!serialized.includes('>'));
  assert.ok(!serialized.includes('&'));
  assert.deepEqual(JSON.parse(serialized), {
    userName: '</script><script>alert(1)</script>&\u2028\u2029',
  });
});

test('Guarda estática Fase 6: zero .innerHTML fora de html.ts, zero script JS inline e zero atributos on*= em src/', () => {
  const walkTs = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walkTs(full) : entry.name.endsWith('.ts') ? [full] : [];
    });

  const clientFiles = walkTs('src/client');
  for (const file of clientFiles) {
    if (path.normalize(file) === path.normalize('src/client/html.ts')) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      /\.innerHTML\b|\binsertAdjacentHTML\b/,
      `Uso direto de .innerHTML/insertAdjacentHTML proibido em ${file}: use renderHtml/appendHtml + html\`\``,
    );
  }

  const allSrcFiles = walkTs('src');
  const inlineHandlerRe =
    /\bon(click|change|input|submit|keydown|keyup|keypress|focus|blur|error|load|mousedown|mouseup|mouseover)=/i;
  for (const file of allSrcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      inlineHandlerRe,
      `Handler inline on*= proibido (CSP estrita) em ${file}`,
    );
    for (const match of content.matchAll(/<script\b([^>]*)>/gi)) {
      const attrs = match[1] || '';
      const allowed = /\bsrc=/.test(attrs) || /type=["']application\/json["']/.test(attrs);
      assert.ok(
        allowed,
        `Tag <script> inline JS proibida (CSP estrita) em ${file}: <script${attrs}>`,
      );
    }
  }
});

test('CSP estrita remove unsafe-inline de script-src e public/_headers protege assets estáticos', () => {
  const csp = SECURITY_HEADERS['Content-Security-Policy'];
  assert.equal(csp, CONTENT_SECURITY_POLICY);
  const scriptDirective = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('script-src '));
  assert.ok(scriptDirective, 'Diretiva script-src deve existir na CSP');
  assert.ok(scriptDirective.includes("'self'"));
  assert.ok(!scriptDirective.includes("'unsafe-inline'"));
  assert.ok(!scriptDirective.includes("'unsafe-eval'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("base-uri 'self'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(SECURITY_HEADERS['Permissions-Policy']?.includes('microphone=(self)'));

  const headersFile = fs.readFileSync('public/_headers', 'utf8');
  for (const prefix of ['/js/*', '/css/*', '/brand/*']) {
    assert.ok(headersFile.includes(prefix), `public/_headers deve configurar ${prefix}`);
  }
  assert.ok(headersFile.includes('X-Content-Type-Options: nosniff'));
});
