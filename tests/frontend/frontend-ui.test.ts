import { teamInviteHtml } from '../../src/views/team-auth';
import { groupSupportHistory } from '../../src/client/support/support-history';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Window } from 'happy-dom';
import { assetPath } from '../../src/views/assets';
import { INBOX_HTML, inboxHtml } from '../../src/views/inbox';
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
import { html as safeHtml, raw as rawHtml, renderHtml } from '../../src/client/ui/html';
import { workspaceSettingsMissing } from '../../src/account/business-rules-contract';
import { ruleObjectiveSummary } from '../../src/rules/contract';
import { PLANS } from '../../src/billing/plans';
import { handoffRule, serviceRule, triageRule } from '../helpers/rule-fixtures';
import { loadScripts, panelModule } from '../helpers/panel-scripts';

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
  loadScripts(window, scripts);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await window.happyDOM.whenAsyncComplete();
  return window;
}
const source = 'public/js/ui.js';
function trigger(window: Window, id: string) {
  return window.document.querySelector(`[data-for="${id}"] .pz-control-trigger`) as any;
}

/**
 * Coleta os avisos da tela como [mensagem, tom], lendo a própria caixa de aviso do painel.
 * O tom segue as cores de `showToast`: 'amber' (aviso), 'rose' (erro) e undefined (concluído).
 * Os avisos chegam no microtask seguinte, como qualquer MutationObserver.
 */
function watchToasts(window: Window, onToast?: (message: string, tone?: string) => void) {
  const toasts: Array<[string, string | undefined]> = [];
  const box = window.document.getElementById('toastNotification')!;
  const message = window.document.getElementById('toastMsg')!;
  const tones: Record<string, string | undefined> = { warning: 'amber', error: 'rose' };
  new window.MutationObserver((records) => {
    for (const record of records)
      for (const node of record.addedNodes) {
        const toast: [string, string | undefined] = [
          node.textContent ?? '',
          tones[box.dataset.toastTone ?? ''],
        ];
        toasts.push(toast);
        onToast?.(...toast);
      }
  }).observe(message, { childList: true });
  return toasts;
}

/**
 * Acesso do negócio no formato de /api/onboarding, com os dois canais, para as respostas falsas.
 * As telas importam `loadOnboarding` e desenham a Ativação a cada atualização.
 */
function workspaceAccess(overrides: Record<string, unknown> = {}) {
  const channel = {
    enabled: false,
    ready: false,
    can_operate: false,
    connected: false,
    requires_catalog: false,
    requires_agenda: false,
    account_label: '',
    blockers: [],
  };
  // O servidor sempre manda o modelo; nos testes ele vem da vertical pedida.
  const presets: Record<string, string> = {
    agenda: 'agenda_services',
    consultive: 'consultive_leads',
    store: 'link_sales',
    orders: 'orders_menu',
  };
  const vertical = typeof overrides.vertical === 'string' ? overrides.vertical : undefined;
  return {
    can_prepare: true,
    can_read_history: false,
    channels: { whatsapp: { ...channel }, instagram: { ...channel } },
    modules: {},
    ...(vertical && presets[vertical] ? { preset_id: presets[vertical] } : {}),
    ...overrides,
  };
}

test('Os fluxos do Pazo não usam pop-ups nativos de confirmação, alerta ou validação', () => {
  const forbidden = /(?:^|[^\w.$])(?:window\.)?(?:confirm|alert|prompt)\s*\(|\breportValidity\s*\(/;
  for (const directory of ['src/client', 'src/views', 'src/routes']) {
    for (const file of fs
      .readdirSync(directory, { recursive: true })
      .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))) {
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
    <label class="pz-field">Data<input id="day" type="date" required></label>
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
    assert.equal(document.querySelector('.pz-field-error'), null);
    assert.equal(form.noValidate, true);
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(validSubmissions, 0);
    assert.equal(document.activeElement, email);
    assert.deepEqual(
      [...form.querySelectorAll('.pz-field-error')].map((node) => node.textContent),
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
    assert.equal(form.querySelector('.pz-field-error'), null);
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
    const cancel = panelModule(window, 'ui/confirmation-ui').runConfirmedAction(options, send);
    const dialog = document.getElementById('pazoConfirmDialog')!;
    assert.equal(document.activeElement?.textContent, 'Cancelar');
    dialog.dispatchEvent(new window.Event('cancel', { cancelable: true }));
    await cancel;
    await window.happyDOM.whenAsyncComplete();
    assert.equal(requests, 0);
    assert.equal(document.activeElement, opener);
    const confirm = panelModule(window, 'ui/confirmation-ui').runConfirmedAction(options, send);
    dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await panelModule(window, 'ui/confirmation-ui').runConfirmedAction(options, send);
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
    const items = window.document.querySelectorAll('.pz-option') as any;
    assert.equal(items.length, 3);
    assert.equal(items[2].disabled, true);
    items[1].click();
    assert.equal(select.value, 'b');
    assert.equal(changes, 1);
    assert.equal(trigger(window, 'choice').textContent, 'Bia');
    assert.equal(window.document.querySelector('.pz-popover'), null);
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
    panelModule(window, 'ui/ui').refresh();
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
    const search = window.document.querySelector('.pz-popover-search') as any;
    search.value = 'servico 8';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(window.document.querySelectorAll('.pz-option').length, 1);
    assert.equal((window.document.getElementById('choice') as any).value, '0');
    (window.document.querySelector('.pz-option') as any).click();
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
    assert.equal(window.document.querySelector('.pz-popover'), null);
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
    const exact = window.document.querySelector('.pz-time-exact') as any;
    exact.value = '25:00';
    const apply = [...window.document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Usar horário',
    ) as any;
    apply.click();
    assert.equal((window.document.getElementById('hour') as any).value, '09:07');
    assert.ok(window.document.querySelector('.pz-error')!.textContent);
    exact.value = '14:37';
    apply.click();
    assert.equal((window.document.getElementById('hour') as any).value, '14:37');
  } finally {
    await window.happyDOM.close();
  }
});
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
        return Response.json({ instagram: { configured: false, status: 'disconnected' } });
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
      /Conectado com Coexistência/,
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
        return window.Response.json({ instagram: { configured: false, status: 'disconnected' } });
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

test('business fields, attendance base, offers and WhatsApp instructions live in their respective pages', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const business = window.document.getElementById('viewWorkspaceSettings')!;
    const offers = window.document.getElementById('viewOffers')!;
    const funnels = window.document.getElementById('viewAttendance')!;
    // A página nasce só com o ponto de montagem; o formulário é desenhado pelo Preact.
    assert.ok(business.querySelector('#businessSettingsRoot'));
    assert.equal(business.querySelector('form'), null);
    assert.ok(offers.querySelector('#catalogRoot'));
    assert.equal(business.querySelector('#generalServicesList'), null);
    assert.equal(business.querySelector('#addBusinessOffer'), null);
    assert.equal(business.querySelector('#cfgInitEvalDuration'), null);
    assert.ok(funnels.querySelector('#ruleEditorRoot'));
    // A Ativação também nasce só com o ponto de montagem; os cartões são conferidos em
    // activation-screen.test.ts.
    assert.ok(window.document.getElementById('activationRoot'));
    assert.equal(window.document.getElementById('channelRule'), null);
    assert.equal(business.querySelector('[data-playbook-list]'), null);
    assert.ok(funnels.querySelector('#ruleDirectory[aria-labelledby="ruleDirectoryHeading"]'));
    assert.equal(business.querySelector('#cfgTone'), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Configurações usam Pessoas e Catálogo e salvam os detalhes num só pedido', async () => {
  const saved: any[] = [];
  const okJson = (payload: unknown) =>
    ({ ok: true, status: 200, json: async () => payload }) as any;
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/business.js',
    'public/js/inbox/settings.js',
  ]);
  const toasts: string[] = [];
  watchToasts(window, (message) => toasts.push(message));
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/business/config' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body || '{}'));
      saved.push(body);
      return okJson({
        success: true,
        config: {
          business_name: 'Consultoria Nova',
          team_structure: 'solo',
          offerings: ['online_services'],
          address: 'Rua guardada, 10',
          ...body,
        },
      });
    }
    if (url === '/api/business/config')
      return okJson({
        config: {
          business_name: 'Consultoria Nova',
          team_structure: 'solo',
          offerings: ['online_services'],
          address: 'Rua guardada, 10',
        },
      });
    if (url === '/api/workspace/settings')
      return okJson({
        workspace: {
          id: 'ws-1',
          slug: 'ws-1',
          name: 'Consultoria Nova',
          active_professionals_count: 1,
          modules: { agenda: true, crm: true, tracking: true, followup: false, health: false },
        },
      });
    if (url === '/api/onboarding') {
      const channel = {
        ready: false,
        enabled: false,
        requires_catalog: false,
        readiness: { training: true },
        blockers: [],
      };
      return okJson({
        access: {
          can_prepare: true,
          can_read_history: true,
          can_operate: false,
          modules: { agenda: true, crm: true, tracking: true, followup: false, health: true },
          readiness: { training: true },
          channels: { whatsapp: channel, instagram: channel },
        },
      });
    }
    if (url === '/api/workspaces') return okJson({ workspaces: [] });
    return okJson({});
  }) as any;
  try {
    await panelModule(window, 'business/business-page').loadBusinessConfig();
    await panelModule(window, 'business/settings-page').loadWorkspaceSettingsView();
    const doc = window.document;
    const root = doc.getElementById('businessSettingsRoot')!;
    const byId = (id: string) => doc.getElementById(id) as any;
    const choose = (name: string, value: string) => {
      const input = root.querySelector(`input[name="${name}"][value="${value}"]`) as any;
      assert.ok(input, `${name}=${value}`);
      input.click();
    };
    const type = (id: string, value: string) => {
      byId(id).value = value;
      byId(id).dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const status = () => byId('businessSaveStatus').textContent;

    assert.equal(byId('wsEditName').value, 'Consultoria Nova');
    for (const id of ['wsStepTeam', 'wsStepOfferings', 'wsStepInPerson', 'wsStepDelivery'])
      assert.equal(byId(id), null, id);
    assert.ok(byId('cfgSoloName'));
    assert.ok(byId('cfgOnlineServiceDetails'));
    assert.equal(byId('cfgAddress').value, 'Rua guardada, 10');

    // Saúde vem do ramo: a tela não pergunta mais, e negócio sem ramo não tem seções do ramo.
    assert.equal(byId('wsStepHealth'), null);
    assert.equal(root.querySelector('[data-niche-section]'), null);

    // Horários definidos mostram a grade e o almoço só aparece quando marcado.
    choose('wsHoursMode', 'scheduled');
    assert.equal(root.querySelectorAll('[data-training-day]').length, 7);
    assert.equal(byId('soloBreakFields'), null);
    byId('cfgSoloBreakEnabled').click();
    assert.ok(byId('soloBreakFields'));
    byId('cfgSoloBreakEnabled').click();
    choose('wsHoursMode', 'always');
    assert.ok(byId('wsHoursAlwaysWarning'));
    assert.equal(root.querySelectorAll('[data-training-day]').length, 0);

    // Salvar sem o essencial aponta o que falta e não envia nada.
    await panelModule(window, 'business/business-page').saveBusinessConfig();
    assert.equal(saved.length, 0);
    assert.match(status(), /falta informar seu nome/);

    choose('wsSoloIdentityMode', 'brand');
    type('wsEditName', 'Workspace Principal');
    type('cfgSoloName', 'Dra. Clara');
    type('cfgBusinessName', 'Estúdio Clara');
    type('cfgBusinessDescription', 'Psicoterapia online para adultos.');
    type('cfgOnlineServiceDetails', 'Atendimento para todo o Brasil via Google Meet.');
    assert.match(status(), /Há alterações ainda não salvas/);
    root
      .querySelector('form')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    for (let tick = 0; tick < 50 && !toasts.includes('Tudo pronto por aqui.'); tick++)
      await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(saved.length, 1);
    const payload = saved[0];
    assert.equal(payload.workspace_name, 'Workspace Principal');
    assert.equal(Object.hasOwn(payload, 'health'), false);
    assert.equal(payload.business_name, 'Estúdio Clara');
    assert.equal(payload.business_description, 'Psicoterapia online para adultos.');
    assert.equal(payload.solo_identity_mode, 'brand');
    assert.equal(payload.hours_mode, 'always');
    assert.equal(payload.solo_profile_name, 'Dra. Clara');
    assert.equal(payload.online_service_details, 'Atendimento para todo o Brasil via Google Meet.');
    assert.equal(payload.address, 'Rua guardada, 10');
    for (const hidden of [
      'offerings',
      'team_structure',
      'schedule_days',
      'in_person_location',
      'product_delivery',
    ])
      assert.equal(Object.hasOwn(payload, hidden), false, `não sobrescreve ${hidden} escondido`);
    assert.deepEqual(toasts, ['Tudo pronto por aqui.']);
    assert.match(status(), /Tudo certo por aqui/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda individual simplifica os formulários e mantém aberta a gestão de pessoas', async () => {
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
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    workspaceSlug: 'solo-ws',
    userSlug: 'ana',
  });
  panelModule(window, 'core/state').currentUser.value = {
    canManageWorkspace: true,
    canManageBilling: true,
  };
  panelModule(window, 'core/state').currentAccess.value = {
    preset_id: 'agenda_services',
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
        offerings: ['online_services'],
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
            price: '200',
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
    if (url.startsWith('/api/appointments?')) return okJson({ appointments: [] });
    if (url === '/api/rules') return okJson({ rules: [] });
    if (url === '/api/onboarding')
      return okJson({ access: panelModule(window, 'core/state').currentAccess.value });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();

    for (const id of [
      'dailyProfessionalFilterWrap',
      'blockProfessionalField',
      'appProfessionalField',
      'detProfessionalField',
    ]) {
      assert.equal(doc.getElementById(id)!.hidden, true, `${id} deve ficar oculto no modo solo`);
    }

    assert.equal(doc.getElementById('agendaProfessionalsLink')!.hidden, false);
    panelModule(window, 'core/router').selectNavigationTab('agenda/profissionais');
    assert.equal(doc.body.dataset.view, 'pessoas');

    // Catálogo de serviços não mostra seletor de profissionais nem botão cadastrar profissional,
    // e traz Modalidade obrigatória com 3 opções e pré-selecionada para online
    panelModule(window, 'core/router').selectNavigationTab('servicos');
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
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createRule') as HTMLButtonElement).click();
    (doc.querySelector('input[name="objective"][value="qualification"]') as any).checked = true;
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
test('Agenda pede ao servidor o período visível e busca de novo ao trocar de mês', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
  ]);
  const requested: string[] = [];
  panelModule(window, 'core/state').currentUser.value = { canManageWorkspace: false };
  window.fetch = (async (url: string) => {
    if (url.startsWith('/api/appointments?')) requested.push(url);
    return { ok: true, status: 200, json: async () => ({ appointments: [] }) } as any;
  }) as any;
  try {
    const clock = panelModule(window, 'core/clock');
    const [year, month] = clock.getBrasiliaDateKey(clock.getNowBrasilia()).split('-').map(Number);
    const start = (offset: number) => {
      const date = new Date(Date.UTC(year, month - 1 + offset, 1));
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
    };
    const agenda = panelModule(window, 'agenda/agenda-page');
    await agenda.loadAppointments();
    assert.equal(requested.at(-1), `/api/appointments?from=${start(0)}&to=${start(1)}`);

    const doc = window.document;
    (doc.querySelector('button[aria-label="Próximo mês"]') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    // O dia selecionado continua no mês atual, então o período cobre os dois meses.
    assert.equal(requested.at(-1), `/api/appointments?from=${start(0)}&to=${start(2)}`);
  } finally {
    await window.happyDOM.close();
  }
});

test('Modal de novo agendamento consulta o servidor e avisa conflito em mês fora do calendário', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/onboarding.js',
    'public/js/inbox/professionals.js',
    'public/js/inbox/agenda.js',
  ]);
  const conflictQueries: string[] = [];
  const state = panelModule(window, 'core/state');
  state.currentUser.value = { canManageWorkspace: true, tenantId: 't1' };
  state.currentConfig.value = { team_structure: 'team' };
  state.appointments.value = [];
  window.fetch = (async (url: string) => {
    if (url === '/api/professionals') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          professionals: [
            {
              id: 1,
              name: 'Dra. Marina',
              active: 1,
              working_days: '[1,2,3,4,5]',
              start_hour: '08:00',
              end_hour: '18:00',
            },
          ],
          services: [{ id: 'srv-1', name: 'Consulta', duration: '30 min', professionalIds: [1] }],
        }),
      } as any;
    }
    if (url.startsWith('/api/appointments/conflict?')) {
      conflictQueries.push(url);
      const params = new URL(url, 'https://pazo.test').searchParams;
      if (params.get('date') === '2030-11-12' && params.get('time') === '10:00') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            conflict: true,
            contactName: 'Carlos',
            startStr: '10:00',
            endStr: '10:30',
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ conflict: false }) } as any;
    }
    return { ok: true, status: 200, json: async () => ({ appointments: [] }) } as any;
  }) as any;
  try {
    await panelModule(window, 'agenda/professionals-page').loadProfessionals();
    const agenda = panelModule(window, 'agenda/agenda-page');
    // Abre o modal num mês futuro que não está carregado em `appointments` (lista local vazia).
    agenda.openAppointmentModal('srv-1', '2030-11-12', '10:00');
    const doc = window.document;
    const profSelect = doc.getElementById('appProfessional') as HTMLSelectElement;
    profSelect.value = '1';
    profSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();

    assert.equal(conflictQueries.length, 1);
    assert.match(
      conflictQueries[0],
      /date=2030-11-12&time=10%3A00&serviceId=srv-1&professionalId=1/,
    );
    assert.match(
      doc.getElementById('appTimeSlotFeedback')!.textContent!,
      /Horário indisponível.*Carlos.*10:00 às 10:30/,
    );
    assert.equal(
      (doc.getElementById('btnSaveAppointmentModal') as HTMLButtonElement).disabled,
      true,
    );

    const hourSelect = doc.getElementById('appHourSelect') as HTMLSelectElement;
    hourSelect.value = '11';
    hourSelect.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();

    assert.equal(conflictQueries.length, 2);
    assert.match(doc.getElementById('appTimeSlotFeedback')!.textContent!, /Disponível/);
    assert.equal(
      (doc.getElementById('btnSaveAppointmentModal') as HTMLButtonElement).disabled,
      false,
    );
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
  assert.ok(LANDING_HTML.includes('Planos por quantidade de negócios'));
  assert.ok(
    LANDING_HTML.includes(
      'O plano Free oferece <strong>até 50 respostas automáticas com IA por mês</strong> no WhatsApp e Instagram.',
    ),
  );
  assert.ok(LANDING_HTML.includes('Crie um negócio gratuitamente'));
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
              queue_name: 'pz-inbox-dlq',
              channel: 'instagram',
              job_kind: 'reply',
              created_at: Date.UTC(2026, 10, 28, 22),
            },
          ],
        }),
      );
    };
    loadScripts(window, ['admin']);
    window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    await window.happyDOM.whenAsyncComplete();

    assert.deepEqual(requests, ['/api/admin/overview']);
    assert.match(window.document.getElementById('stats')?.textContent ?? '', /24 h: 2/);
    assert.match(window.document.getElementById('stats')?.textContent ?? '', /7 dias: 7/);
    const occurrence = window.document.querySelector('#adminDeadLetters li');
    assert.match(
      occurrence?.textContent ?? '',
      /19:00 · Instagram · Resposta automática · pz-inbox-dlq/,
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
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls.length, 0);
    field('email').value = 'mariana@example.test';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls[0].url, '/api/auth/register/code');
    assert.equal(field('quizStepLabel').textContent, 'Etapa 2 de 3');
    field('verificationCode').value = '123456';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls[1].url, '/api/auth/register/verify');
    assert.equal(field('quizStepLabel').textContent, 'Etapa 3 de 3');
    field('password').value = 'curta';
    window.document
      .getElementById('registerQuiz')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(calls.length, 2);
    field('password').value = 'senha-segura';
    window.document
      .getElementById('registerQuiz')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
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
    window.document
      .getElementById('loginForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(
      window.document.getElementById('errorMessage')!.textContent,
      'Credenciais inválidas.',
    );
    assert.equal((window.document.getElementById('submitBtn') as any).disabled, false);
    window.document.getElementById('togglePassword')!.click();
    await window.happyDOM.whenAsyncComplete();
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
    window.document.getElementById('forgotPasswordBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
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

    window.document
      .getElementById('forgotForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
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
    window.document
      .getElementById('resetForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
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

    window.document
      .getElementById('resetForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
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
test('Portal mostra o convite, confirma a senha atual e mantém o vínculo com a equipe', async () => {
  const team = {
    id: 'time',
    slug: 'time',
    name: 'Equipe Teste',
    owner_user_id: 1,
    created_at: '',
    updated_at: '',
  };
  const window = await dom(teamInviteHtml(team, 'convite-teste'), []);
  try {
    let accepted: unknown;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/team/invite/convite-teste') {
        return window.Response.json({
          valid: true,
          hasExistingAccount: true,
          inviterName: 'Ana',
          invite: { email: 'membro@example.test', role: 'member' },
        });
      }
      assert.equal(path, '/api/team/invite/convite-teste/accept');
      assert.equal(new window.Headers(init?.headers).get('X-Requested-With'), 'Pazo');
      accepted = JSON.parse(String(init?.body));
      return window.Response.json({ error: 'Senha incorreta.' }, { status: 401 });
    }) as any;
    loadScripts(window, ['ui', 'auth-pages']);
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    assert.equal(doc.getElementById('inviteTitle')!.textContent, 'Convite para Equipe Teste');
    assert.match(doc.getElementById('inviteSummaryBox')!.textContent!, /Ana.*Atendente/);
    assert.equal(doc.getElementById('inviteNameWrap')!.classList.contains('hidden'), true);
    const password = doc.querySelector<HTMLInputElement>('#invitePassword')!;
    password.value = 'senha-de-teste';
    doc
      .querySelector<HTMLFormElement>('#inviteAcceptForm')!
      .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(accepted, { password: 'senha-de-teste' });
    assert.equal(doc.getElementById('inviteErrorMsg')!.textContent, 'Senha incorreta.');
  } finally {
    await window.happyDOM.close();
  }
});

test('O painel abre a foto e baixa o mesmo anexo pela janela', async () => {
  const window = await dom(inboxHtml(undefined, 'ana', 'loja'), []);
  try {
    const dialog = window.document.querySelector<HTMLDialogElement>('#imageLightboxModal')!;
    assert.equal(dialog.open, false);
    panelModule(window, 'chat/messages').openImageLightbox(15, 2);
    assert.equal(dialog.open, true);
    assert.equal(
      dialog.querySelector('#lightboxImg')?.getAttribute('src'),
      '/api/media?msg_id=15&w=loja&attachment=2',
    );
    assert.equal(
      dialog.querySelector('#lightboxDownloadBtn')?.getAttribute('href'),
      '/api/media?msg_id=15&w=loja&attachment=2&download=1',
    );
    assert.equal(window.document.activeElement?.getAttribute('aria-label'), 'Fechar imagem');
    dialog.querySelector<HTMLButtonElement>('[data-close-image-lightbox]')?.click();
    assert.equal(dialog.open, false);
    assert.equal(dialog.querySelector('img'), null);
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
    loadScripts(window, ['inbox/support']);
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
      screen: 'overview',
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
    assert.ok(window.document.body.classList.contains('pz-support-open'));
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
    loadScripts(window, ['inbox/support']);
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
    body: {
      channel: string;
      requestId: string;
      message: string;
      history: unknown[];
    };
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { channels };
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([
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
    panelModule(window, 'simulation/simulation-hooks').refreshSimulationRules([
      { id: 'wa', name: 'WhatsApp', updated_at: '2' },
      { id: 'ig', name: 'Instagram', updated_at: '1' },
    ]);
    assert.doesNotMatch(field('simulationMessages').textContent, /Áudio recebido|Resposta IG/);
  } finally {
    await window.happyDOM.close();
  }
});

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

test('Suporte restaura a abertura em outra página e respeita o estado atualizado ao voltar', async () => {
  const key = 'pazo_support_open:u_test';
  const html = inboxHtml(undefined, 'u_test', 'loja');
  assert.ok(html.includes(assetPath('js/inbox/dashboard.js')));
  const window = await dom(html, []);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'loja',
    });
    window.sessionStorage.setItem(key, '1');
    window.sessionStorage.setItem(
      'pazo_support_selection:u_test',
      JSON.stringify({ threadId: 'existing', history: true }),
    );
    loadScripts(window, ['inbox/boot-body']);
    assert.ok(window.document.body.classList.contains('pz-support-open'));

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
    loadScripts(window, ['inbox/core', 'inbox/support']);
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
    assert.ok(!window.document.body.classList.contains('pz-support-open'));
    assert.ok(panel.hasAttribute('inert'));
  } finally {
    await window.happyDOM.close();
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

test('T01: Seletor troca de negócio para a entrada segura do papel sem carregar lastNavHash', async () => {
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
    window.history.replaceState(null, '', '/u_test/dashboard');
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();
    await panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    const empty = doc.getElementById('overviewEmptyState')!;
    assert.equal(empty.querySelector('h3')!.textContent, 'Com o que você trabalha?');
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
        vertical: 'agenda',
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
        vertical: 'agenda',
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
        vertical: 'agenda',
        name: 'Revisão',
        duration: '25 min',
        pricing: 'paid',
        price: '75',
        currency: 'USD',
        category: 'Consultoria',
        eligible: false,
        pending: ['Profissionais'],
        professional_ids: [],
      },
    ];
    const professionals = [{ id: 1, name: 'Ana' }];
    let submitted: any;
    let writes = 0;
    const notifications: Array<[string, string?]> = [];
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess({
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    watchToasts(window, (message, color) => notifications.push([message, color]));
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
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
          vertical: submitted.page === 'services' ? 'agenda' : 'store',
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
    panelModule(window, 'core/router').selectNavigationTab('servicos');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(
      Array.from(
        field('catalogTable').querySelectorAll('thead th'),
        (heading) => heading.textContent,
      ),
      ['Nome', 'Duração', 'Preço', 'No atendimento'],
    );
    const serviceRows = field('catalogRows').querySelectorAll('tr');
    assert.deepEqual(
      Array.from(serviceRows[0].children, (cell) => cell.textContent?.trim()),
      ['Avaliação', '35 min', 'Gratuito', ''],
    );
    assert.ok(serviceRows[0].querySelector('[aria-label="Pronto para o atendimento"]'));
    assert.match(serviceRows[1].textContent!, /€ 125,50/);
    assert.ok(serviceRows[1].querySelector('[aria-label="Fora do atendimento"]'));
    assert.ok(serviceRows[2].querySelector('[data-catalog-usage="pending"]'));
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
    assert.match(serviceConfirmation.textContent!, /Excluir serviço\?.*“Revisão” sai da lista/s);
    serviceConfirmation.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(field('catalogRows').textContent!.includes('Revisão'));
    removeService.click();
    serviceConfirmation.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(!field('catalogRows').textContent!.includes('Revisão'));
    assert.deepEqual(notifications.pop(), ['Tirei “Revisão” da lista.', undefined]);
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
    panelModule(window, 'core/router').selectNavigationTab('produtos');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#produtos');
    assert.equal(
      field('catalogStatus').textContent,
      'Nada cadastrado ainda. A IA só oferece o que estiver aqui.',
    );
    click('createProduct');
    const form = field('catalogForm');
    const input = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    assert.equal(form.querySelector('[name="duration"]'), null);
    assert.equal(form.querySelector('[name="active"]'), null);
    assert.equal(form.querySelector('[name="category"]'), null);
    const helps = Array.from(form.querySelectorAll<HTMLButtonElement>('[data-pazo-help-hover]'));
    assert.deepEqual(
      helps.map((help) => help.previousElementSibling?.textContent),
      ['Nome', 'Descrição', 'Este produto tem uma condição de entrega diferente'],
    );
    for (const help of helps) assert.equal(help.type, 'button');
    // Produto físico segue a entrega das Configurações: o campo próprio fica escondido e fora do envio.
    const fulfillment = input('fulfillment');
    const customDelivery = field('catalog-product-custom-delivery') as HTMLInputElement;
    assert.equal(customDelivery.checked, false);
    assert.equal(fulfillment.disabled, true);
    assert.ok(fulfillment.closest('[hidden]'));
    const fulfillmentHelp = helps[2];
    const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
    const pointer = (target: EventTarget, type: string, pointerType = 'mouse') =>
      target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerType }));

    window.innerWidth = 288;
    pointer(fulfillmentHelp, 'pointerover');
    assert.match(tooltip()!.textContent!, /só retirada, prazo maior ou frete próprio/);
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
    pointer(input('name'), 'pointerdown', 'touch');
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
    const pricing = window.document.querySelector<HTMLSelectElement>('select[name="pricing"]')!;
    pricing.value = 'paid';
    pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    input('name').value = 'Álbum impresso';
    input('note').value = 'Álbum de fotos';
    // O formulário é recriado a cada abertura: a caixa é buscada de novo.
    field('catalog-product-custom-delivery').click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(input('fulfillment').disabled, false);
    assert.equal(input('fulfillment').closest('[hidden]'), null);
    input('fulfillment').value = 'Retirada na loja';
    input('checkout_url').value = 'https://example.test/album';
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 1);
    assert.equal(submitted.page, 'products');
    assert.equal(submitted.kind, 'physical');
    assert.equal(submitted.pricing, 'paid');
    assert.equal(submitted.price, '129,90');
    assert.equal(submitted.currency, 'EUR');
    assert.equal(submitted.checkout_url, 'https://example.test/album');
    assert.equal(submitted.fulfillment, 'Retirada na loja');
    assert.equal(submitted.revision, 'primeira');
    assert.equal(submitted.checked, undefined);
    assert.equal(submitted.confirm_incomplete, undefined);
    assert.deepEqual(
      Array.from(
        field('catalogTable').querySelectorAll('thead th:not([hidden])'),
        (heading) => heading.textContent,
      ),
      ['Nome', 'Preço', 'Tipo', 'No atendimento'],
    );
    const cells = Array.from(field('catalogRows').querySelectorAll('tr > *'));
    assert.deepEqual(
      cells.map((cell) => cell.textContent),
      ['Álbum impresso', '€ 129,90', 'Físico', ''],
    );
    assert.ok(
      cells[3].querySelector(
        '[data-catalog-usage="ready"][aria-label="Pronto para o atendimento"]',
      ),
    );
    assert.deepEqual(notifications.pop(), ['Salvei “Álbum impresso”.', undefined]);
    const labelSelector = 'label[for="catalog-product-fulfillment"]';
    field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    assert.equal(
      form.querySelector(labelSelector)!.textContent,
      'Condição de entrega deste produto',
    );
    assert.equal(field('catalog-product-custom-delivery').checked, true);
    assert.equal(input('fulfillment').value, 'Retirada na loja');
    assert.equal(input('fulfillment').disabled, false);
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
    assert.equal(
      field('catalogStatus').textContent,
      'Nada cadastrado ainda. A IA só oferece o que estiver aqui.',
    );
    assert.deepEqual(notifications.pop(), ['Tirei “Álbum impresso” da lista.', undefined]);

    click('createProduct');
    input('name').value = 'Guia digital';
    const kind = form.querySelector<HTMLSelectElement>('[name="kind"]')!;
    const access = input('fulfillment');
    const accessLabel = form.querySelector(labelSelector)!;
    kind.value = 'digital';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    // Digital sempre pede como o acesso chega; a opção de entrega diferente é só do físico.
    assert.equal(field('catalog-product-custom-delivery'), null);
    assert.equal(accessLabel.textContent, 'Como o cliente recebe o acesso');
    assert.equal(access.disabled, false);
    assert.equal(form.querySelectorAll('[name="fulfillment"]').length, 1);
    access.value = 'Por e-mail';
    const accessHelp = accessLabel.nextElementSibling as HTMLButtonElement;
    accessHelp.click();
    assert.match(tooltip()!.textContent!, /confirmação do pagamento/);
    kind.value = 'physical';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(tooltip(), null);
    assert.equal(accessLabel.textContent, 'Condição de entrega deste produto');
    assert.equal(access.disabled, true);
    assert.equal(access.value, 'Por e-mail');
    kind.value = 'digital';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(access.disabled, false);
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
    assert.match(dialog.textContent!, /Informações incompletas.*só vai oferecer depois/s);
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
    assert.ok(field('catalogRows').querySelector('[data-catalog-usage="pending"]'));
    assert.deepEqual(notifications.pop(), ['Salvei “Guia digital”.', undefined]);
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
    assert.ok(
      window.document.getElementById('onboardingRefreshNotice')!.classList.contains('hidden'),
    );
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

test('T35 · Atualização automática remove os dados da aba quando o portal revoga acesso', async () => {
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
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    field('verificationCode').value = '123456';
    window.document.getElementById('quizNextBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    window.document.getElementById('quizBackBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('quizStepLabel').textContent, 'Etapa 2 de 3');
    window.document.getElementById('quizBackBtn')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(field('quizStepLabel').textContent, 'Etapa 1 de 3');
    assert.equal(field('email').value, 'pessoa@example.test');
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

test('Plans and payment controls belong to their own page', async () => {
  const window = await dom(INBOX_HTML, ['inbox/core', 'inbox/billing']);
  try {
    panelModule(window, 'core/state').currentUser.value = { canManageBilling: true };
    window.fetch = (async () =>
      new Response(JSON.stringify({ enabled: false, plan: 'free', plans: PLANS }))) as any;
    await panelModule(window, 'billing/billing-overview').loadBilling();
    const home = window.document.getElementById('viewAttendance')!,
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
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
    // O Plano é do titular: basta ele ter um negócio próprio na conta.
    panelModule(window, 'core/workspaces').availableWorkspaces.value = [
      { id: 'a', slug: 'ws_own', name: 'Negócio', is_owner: true },
    ];
    window.fetch = (async () => new Response(JSON.stringify(data))) as any;
    await panelModule(window, 'billing/billing-overview').loadBilling();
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
    panelModule(window, 'billing/billing-overview').setPlanCycle('monthly');
    await panelModule(window, 'billing/billing-overview').loadBilling();
    assert.equal(node('planOffers').dataset.cycle, 'monthly');
    frame!(0);
    frame!(160);
    assert.ok(Number(ultraPrice.textContent) > 414 && Number(ultraPrice.textContent) < 497);
    frame!(320);
    assert.equal(ultraPrice.textContent, '497');
    panelModule(window, 'billing/billing-overview').setPlanCycle('yearly');
    frame!(400);
    frame!(720);
    assert.equal(ultraPrice.textContent, '414,17');
    assert.ok(node('billingValidity').textContent.includes('13:30'));
    assert.equal(node('billingNextLabel').textContent, 'Próxima renovação do Pro');
    assert.equal(node('billingPortal').textContent, 'Gerenciar cobrança na Stripe');
    assert.equal(node('billingUpdatePaymentMethod').textContent, 'Alterar cartão');
    assert.equal(node('billingRenewalAction').textContent, 'Desativar renovação');
    data.pending = { plan: 'ultra', effective_at: data.ends_at, status: 'applied' };
    await panelModule(window, 'billing/billing-overview').loadBilling();
    assert.equal(node('billingNextLabel').textContent, 'Troca agendada para o Ultra');
    assert.ok(node('checkout-ultra').classList.contains('hidden'));
    assert.equal(node('plan-ultra-badge').textContent, 'Troca agendada');
    data.auto_renew = false;
    data.renewal_canceled = true;
    data.pending = null;
    await panelModule(window, 'billing/billing-overview').loadBilling();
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
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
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

    await panelModule(window, 'billing/billing-overview').loadBilling();
    await panelModule(window, 'billing/checkout').openPazoCheckout('pro');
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

    await panelModule(window, 'billing/checkout').submitBillingCheckout();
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
    panelModule(window, 'core/state').currentUser.value = {
      canManageWorkspace: true,
      canManageBilling: true,
    };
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

    await panelModule(window, 'billing/billing-overview').loadBilling();
    await panelModule(window, 'billing/checkout').openPazoCheckout('ultra');
    assert.ok(
      !window.document.getElementById('billingCheckoutModal')!.classList.contains('hidden'),
    );
    assert.ok(
      window.document.getElementById('billingPaymentElementWrap')!.classList.contains('hidden'),
    );
    await panelModule(window, 'billing/checkout').submitBillingCheckout();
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

    await panelModule(window, 'billing/payment-method').openPaymentMethodModal();
    const pmModal = window.document.getElementById('billingPaymentMethodModal')!;
    assert.ok(!pmModal.classList.contains('hidden'));
    await panelModule(window, 'billing/payment-method').submitPaymentMethodModal();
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

test('Criação pelo ramo: passo a passo, envio único e aviso de limite com o Plano', async () => {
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
            error: 'O plano Free permite até 1 negócio ativo.',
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
    flow.changeCreationText('name', 'Studio Bela');
    // Nada vai ao servidor antes do último passo: o envio é único com requestId.
    assert.equal(sent.length, 0);
    await flow.continueBusinessCreation();
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, '/api/workspaces');
    assert.equal(sent[0]!.body.niche, 'salon');
    assert.equal(sent[0]!.body.name, 'Studio Bela');
    assert.deepEqual(sent[0]!.body.answers, {});
    assert.match(sent[0]!.body.requestId, /^[0-9a-f-]{36}$/i);
    assert.match(
      window.document.getElementById('businessCreationError')!.textContent!,
      /Free.*1 negócio ativo/,
    );
    const plan = window.document.querySelector('#businessCreationError a')!;
    assert.equal(plan.getAttribute('href'), '/u_test/dashboard#plan');
    assert.equal(window.document.querySelector<HTMLDialogElement>('#businessCreation')!.open, true);

    // Voltar conserva o nome digitado e permite trocar o ramo.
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
      panelModule(window, 'core/router').selectNavigationTab('ativacao', {
        returnChannel: channel,
      });
      await window.happyDOM.whenAsyncComplete();
      const suffix = channel === 'instagram' ? '-instagram' : '';
      window.document
        .querySelector<HTMLButtonElement>('#ruleBindingForm' + suffix + ' [data-edit-linked-rule]')!
        .click();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.location.hash, '#atendimento');
      assert.equal(window.document.getElementById('ruleEditor')!.hidden, false);
      assert.equal(window.document.getElementById('ruleObjectiveForm')!.hidden, true);
      assert.equal(window.document.getElementById('ruleEditorHeading')!.textContent, 'Regra');
      (window.document.getElementById('cancelRuleDetails') as HTMLButtonElement).click();
      await window.happyDOM.whenAsyncComplete();
      assert.equal(window.location.hash, '#atendimento');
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
    assert.equal(window.location.hash, '#atendimento');
    assert.equal(window.document.activeElement, trigger(window, 'channelRule-instagram'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Criação pelo catálogo abre em Funis e salva sem vínculo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/business.js',
    'public/js/inbox/rules.js',
    'public/js/inbox/simulation.js',
  ]);
  try {
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'test',
    });
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess();
    panelModule(window, 'core/state').currentAccess.value = workspace;
    let rules: any[] = [];
    const writes: { path: string; method: string; body: any }[] = [];
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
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
        const rule = { ...body, id: 'novo', kind: 'booking', channels: [] };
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
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    const directory = field('ruleDirectory');
    assert.equal(directory.getAttribute('aria-labelledby'), 'ruleDirectoryHeading');
    assert.equal(directory.querySelector('h2')?.textContent, 'Regras');
    assert.ok(directory.querySelector('header')?.contains(field('createRule')));
    assert.ok(directory.contains(field('ruleStatus')));
    assert.ok(directory.contains(field('ruleList')));
    assert.ok(directory.classList.contains('font-pz'));
    assert.equal(directory.nextElementSibling?.id, 'attendanceSimulation');
    assert.equal(field('ruleList').hidden, true);
    assert.equal(
      field('ruleStatus').textContent,
      'Nenhuma regra ainda. Crie a primeira para dizer à IA o que fazer nas conversas (agendar, vender, qualificar ou dar suporte). Dá para testar no simulador antes de usar com clientes.',
    );
    click('createRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#atendimento');
    assert.equal(field('ruleStep').textContent, 'Passo 1 de 2');
    const objective = field('ruleObjectiveForm').querySelector(
      'input[value="booking"]',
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
    (behavior.querySelector('[name="tone"]') as HTMLSelectElement).value = 'tecnico';
    (behavior.querySelector('[name="response_delay_seconds"]') as HTMLInputElement).value = '0';
    (behavior.querySelector('[name="emoji_style"]') as HTMLTextAreaElement).value =
      'Use poucos emojis.';
    assert.equal(
      (behavior.querySelector('[data-pricing-behavior-field]') as HTMLElement).hidden,
      true,
    );
    click('saveRule');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#atendimento');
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
        steps: { service_ids: ['avaliacao'], objections: [], faq_items: [] },
        behavior: {
          tone: 'tecnico',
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
      kind: 'qualification',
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
      { ...serviceRule, kind: 'booking', id: 'particular', name: 'Particular', channels: [] },
      rule,
      { ...triageRule, kind: 'support', id: 'suporte', name: 'Ágil', channels: [] },
    ];
    const writes: any[] = [];
    const deletions: any[] = [];
    let refuseSave = true;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess();
    panelModule(window, 'core/state').currentAccess.value = workspace;
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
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
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    const cards = [...field('ruleList').querySelectorAll<HTMLElement>('[data-rule-card]')];
    assert.deepEqual(
      cards.map((card) => card.querySelector('[data-rule-id]')!.textContent),
      ['Ágil', 'Implantes', 'Particular'],
    );
    assert.ok(cards[1].textContent!.startsWith('Qualificar e encaminhar'));
    const channelLines = [...cards[1].querySelectorAll<HTMLElement>('[data-rule-channel]')];
    assert.deepEqual(
      channelLines.map((line) => line.textContent),
      ['WhatsAppIA desligada', 'InstagramIA ligadaVende fora da regra'],
    );
    assert.equal(cards[1].querySelector('svg')!.getAttribute('aria-hidden'), 'true');
    assert.equal(cards[2].querySelector('[data-rule-channel]'), null);
    assert.ok(cards[2].textContent!.includes('Sem canal vinculado'));
    assert.match(
      cards[1].querySelector('[data-rule-updated]')!.textContent!,
      /^Editada em \d{2}\/\d{2}\/\d{4}/,
    );
    assert.equal(field('ruleList').textContent!.includes('Excluir'), false);
    cards[1].querySelector<HTMLButtonElement>('[data-rule-id]')!.click();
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
      kind: 'qualification',
      id: 'implantes',
      name: 'Implantes',
      updated_at: '1',
      steps: { ...handoffRule.steps, whatsapp_phone: '11912345678' },
      channels: [],
    };
    let created: any;
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        created = JSON.parse(String(init.body));
        return window.Response.json({ rule: { ...created, id: 'copia' } }, { status: 201 });
      }
      if (path === '/api/rules/implantes') return window.Response.json({ rule });
      return window.Response.json({ rules: [rule] });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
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
    assert.ok(Array.isArray(created.steps.qualification_questions));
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
      kind: 'qualification',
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    window.fetch = (async (path: string) =>
      window.Response.json(path === '/api/rules' ? { rules: [rule] } : { rule })) as any;
    panelModule(window, 'core/router').selectNavigationTab('regras');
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    let saved: any;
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
      ['booking', ['#ruleServicePricing', '[data-catalog-picker]']],
      [
        'qualification',
        ['[name="attendance_mode"]', '[data-playbook-group="qualification_questions"]'],
      ],
      ['sales', ['[data-catalog-picker]']],
      ['support', ['[data-playbook-group="faq_items"] [data-playbook-field="answer"]']],
    ] as const;
    panelModule(window, 'core/router').selectNavigationTab('regras');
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
      assert.equal(field('ruleRepliesTab').hidden, objective === 'support');
      const behaviorCard = field('ruleBehavior').querySelector<HTMLElement>(
        '[data-pricing-handoff-card]',
      )!;
      assert.equal(behaviorCard.hidden, objective === 'qualification');
      assert.equal(
        behaviorCard.querySelector('legend')!.textContent,
        objective === 'support' ? 'Encaminhamento' : 'Preços e encaminhamento',
      );
      if (objective === 'booking') {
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
        assert.match(field('ruleConfig').textContent!, /Nenhum serviço desse tipo no catálogo/);
      }
      if (objective === 'support') {
        const optionRow = option.closest('.pz-rule-objective')!;
        assert.equal(optionRow.querySelector('strong')!.textContent, 'Prestar suporte geral');
        assert.equal(optionRow.querySelector('.pz-description'), null);
        assert.match(
          optionRow.querySelector('[data-pazo-help-hover]')!.getAttribute('data-pazo-help')!,
          /com base nas Configurações e no Catálogo do negócio/,
        );
        const config = field('ruleConfig');
        const faq = config.querySelector('[data-playbook-group="faq_items"]')!;
        assert.ok(faq.classList.contains('border'));
        faq.querySelector<HTMLButtonElement>('[data-playbook-add]')!.click();
        const faqRows = faq.querySelectorAll('.pz-rule-playbook-row');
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
        assert.ok(Array.isArray(saved.steps.faq_items));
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = { modules: {} };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        saved = {
          ...JSON.parse(String(init.body)),
          id: 'venda',
          kind: 'sales',
          updated_at: '1',
          channels: [],
        };
        return window.Response.json({ rule: saved }, { status: 201 });
      }
      if (path === '/api/catalog') return window.Response.json({ items });
      if (path === '/api/rules/venda') return window.Response.json({ rule: saved });
      return window.Response.json({ rules: saved ? [saved] : [] });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await settle();
    click('createRule');
    const objective =
      field('ruleObjectiveForm').querySelector<HTMLInputElement>('input[value="sales"]')!;
    const objectiveRow = objective.closest('.pz-rule-objective')!;
    assert.equal(objectiveRow.querySelector('strong')?.textContent, 'Vender produto');
    assert.equal(objectiveRow.querySelector('.pz-description'), null);
    const help = objectiveRow.querySelector<HTMLButtonElement>(
      '[aria-label="Ajuda sobre vender produto"]',
    )!;
    help.click();
    const helpText = document.querySelector('[role="tooltip"]')?.textContent ?? '';
    assert.match(helpText, /envia o link ou as instruções de pagamento/);
    assert.match(helpText, /verificação automática, a própria plataforma confirma o pagamento/);
    assert.match(helpText, /você ou sua equipe confirma o pagamento antes de liberar o produto/);
    assert.match(helpText, /Ideal para: cursos, infoprodutos, produtos físicos\./);
    assert.match(helpText, /Você vai precisar: produtos no Catálogo/);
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

test('IA sem ativação mostra um só aviso com o caminho, e não no topo da conversa', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      ...panelModule(window, 'core/state').currentUser.value,
      canManageWorkspace: true,
    };
    (window as any).isCrucialTrainingComplete = () => true;
    panelModule(window, 'core/state').currentAccess.value = { can_operate: false };
    panelModule(window, 'core/state').activeConversationId.value = 'chat';
    panelModule(window, 'core/state').conversations.value = [
      { id: 'chat', ai_paused: 0, can_send: 1 },
    ];
    const doc = window.document;
    const notice = doc.getElementById('chatActivationNotice')!;
    assert.equal(notice.hidden, false);
    assert.match(
      notice.textContent!,
      /A IA ainda não responde neste canal.*Faltam etapas em Atendimento/s,
    );
    assert.equal(doc.getElementById('chatActivationAction')!.dataset.chatNav, 'atendimento');
    assert.equal(doc.getElementById('activeAiBadge')!.className, 'hidden');
    assert.equal(
      doc.getElementById('sideAiStatusText')!.textContent,
      'IA ainda não ativada neste canal',
    );
    assert.equal(doc.getElementById('brasiliaTimeWidget'), null);
    assert.doesNotMatch(doc.body.textContent!, /indisponível neste canal/);

    panelModule(window, 'core/state').currentAccess.value = { can_operate: true };
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    assert.equal(notice.hidden, true);
  } finally {
    await window.happyDOM.close();
  }
});

test('Transferência aparece uma vez, na conversa, e some ao reativar', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    panelModule(window, 'core/state').currentAccess.value = { can_operate: true };
    panelModule(window, 'core/state').activeConversationId.value = 'chat';
    panelModule(window, 'core/state').conversations.value = [
      { id: 'chat', ai_paused: 1, handoff_reason: '<b>Motivo</b>' },
    ];
    panelModule(window, 'core/state').activeAiPaused.value = true;
    const notice = window.document.getElementById('chatHandoffNotice')!;
    assert.equal(notice.classList.contains('hidden'), false);
    assert.match(notice.textContent!, /Precisa de atendimento humano/);
    const reason = notice.querySelector('[data-handoff-reason]')!;
    assert.equal(reason.textContent, '<b>Motivo</b>');
    assert.equal(reason.children.length, 0);
    assert.equal(window.document.getElementById('sideHandoffNotice'), null);
    assert.equal(
      window.document.getElementById('activeAiBadge')!.textContent,
      'Precisa de atendimento humano',
    );
    panelModule(window, 'core/state').conversations.value = [
      { id: 'chat', ai_paused: 1, handoff_reason: null },
    ];
    assert.equal(window.document.getElementById('activeAiBadge')!.textContent, 'IA pausada');
    panelModule(window, 'core/state').activeAiPaused.value = false;
    assert.ok(notice.classList.contains('hidden'));
  } finally {
    await window.happyDOM.close();
  }
});

test('Chat atualiza os estados de respostas pendentes fora de foco sem mensagem nova', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    window.document.body.dataset.view = 'chat';
    panelModule(window, 'core/state').currentAccess.value = {
      can_operate: true,
      can_read_history: true,
    };
    panelModule(window, 'core/state').activeConversationId.value = null;
    panelModule(window, 'core/state').conversations.value = [
      {
        id: 'pending',
        contact_name: 'Contato 1',
        external_contact_id: '5511999990000',
        ai_paused: 0,
        reply_scheduled_for: 100,
      },
      {
        id: 'idle',
        contact_name: 'Contato 2',
        external_contact_id: '5511999990001',
        ai_paused: 0,
        reply_scheduled_for: null,
      },
    ];
    const label = (id: string) =>
      window.document.querySelector(`[data-chat-id="${id}"]`)!.textContent;
    assert.match(label('pending'), /IA respondendo…/);
    assert.match(label('idle'), /IA ativa/);
    window.fetch = (async () =>
      window.Response.json({
        reply_states: [{ id: 'idle', ai_paused: 1, reply_scheduled_for: null }],
      })) as any;
    await panelModule(window, 'core/polling').checkSync();
    assert.match(label('pending'), /IA ativa/);
    assert.match(label('idle'), /IA pausada/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Tráfego respeita a função e o módulo, mostra cada canal e alerta para contar duas vezes', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/tracking.js']);
  try {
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
    assert.equal(window.document.body.dataset.view, 'chat');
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
    assert.equal(window.document.body.dataset.view, 'chat');
    assert.equal(nav(), null);
  } finally {
    await window.happyDOM.close();
  }
});

test('Conversa mostra a origem do contato só para leitura, sem venda, agendamento nem apagar histórico', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js', 'public/js/inbox/chat.js']);
  try {
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      can_read_history: true,
      modules: { agenda: true, tracking: true },
    };
    window.fetch = (async (url: string) => {
      if (url.endsWith('/conversations'))
        return window.Response.json({
          conversations: [
            {
              id: 'conversation-id',
              contact_name: 'Contato',
              external_contact_id: '5511999990000',
            },
          ],
        });
      return window.Response.json({
        messages: [],
        conversation: { ai_paused: 1 },
        attribution: {
          source: 'meta_ctwa',
          ad_headline: '<script>Anúncio</script>',
          has_ctwa_clid: true,
        },
        conversions: { count: 0, total_cents: 0, recent: [] },
      });
    }) as any;
    await panelModule(window, 'core/router').selectNavigationTab('conversas', {
      conversationId: 'conversation-id',
    });
    await window.happyDOM.whenAsyncComplete();
    const doc = window.document;
    assert.equal(doc.getElementById('chatTrackingCard')!.hidden, false);
    assert.match(
      doc.getElementById('chatAttributionDetails')!.textContent!,
      /<script>Anúncio<\/script>/,
    );
    assert.equal(doc.querySelector('#chatAttributionDetails script'), null);
    for (const id of [
      'toggleChatConversion',
      'chatConversionForm',
      'btnScheduleThisPatient',
      'btnClearChat',
      'sideProcedureDetected',
    ])
      assert.equal(doc.getElementById(id), null, id);
  } finally {
    await window.happyDOM.close();
  }
});

test('Funil fica acessível a member e administradores podem ativar e desativar o Follow-up', async () => {
  const window = await dom(INBOX_HTML, [
    'public/js/inbox/core.js',
    'public/js/inbox/crm.js',
    'public/js/inbox/followup.js',
  ]);
  try {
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
    assert.ok(window.document.getElementById('crmManageStages')!.classList.contains('hidden'));
    panelModule(window, 'core/router').selectNavigationTab('followup');
    assert.equal(window.document.body.dataset.view, 'chat');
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

test('Meus negócios abre na conta e preserva permissões de teto', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.history.replaceState(null, '', '/u_test/dashboard');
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
    assert.equal(
      doc.querySelector('#accountBarNav [aria-current=page]')?.getAttribute('data-nav-tab'),
      'overview',
    );
    assert.equal(window.location.hash, '');
    const card = doc.querySelector('[data-business-card="ws_client"]')!;
    assert.match(
      card.querySelector('[data-business-channel="whatsapp"]')!.textContent!,
      /Desconectado/,
    );
    // Teto de respostas só para o titular do negócio.
    assert.equal(doc.querySelector('[data-overview-quota]'), null);
    assert.equal(card.querySelector('h3 a')?.getAttribute('href'), '/u_test/ws_client');
    assert.equal(doc.querySelector('#businessCards a[href$="#reports"]'), null);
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
    window.history.replaceState(null, '', '/u_test/dashboard');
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

    doc.querySelector<HTMLButtonElement>('#businessCards [data-overview-quota="ws_own"]')!.click();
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

    doc.querySelector<HTMLButtonElement>('#businessCards [data-overview-quota="ws_own"]')!.click();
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

test('Conversas alterna entre canais pelo seletor e descarta polling do canal anterior', async () => {
  const window = await dom(INBOX_HTML, [
    source,
    'public/js/inbox/core.js',
    'public/js/inbox/chat.js',
  ]);
  try {
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services',
      can_read_history: true,
      can_operate: true,
      modules: { agenda: true },
      channels: {
        whatsapp: { ...workspaceAccess().channels.whatsapp, can_operate: true },
        instagram: { ...workspaceAccess().channels.instagram, can_operate: true },
      },
    };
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
            {
              id: 9,
              channel: 'instagram',
              direction: 'in',
              body: '[Imagem recebida]',
              created_at: '2026-11-19 15:01:00',
              media_type: 'image',
              media_key: 'private',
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const conversations = doc.querySelector<HTMLButtonElement>('[data-nav-tab="conversas"]')!;
    const selector = doc.querySelector<HTMLSelectElement>('#conversationChannel')!;
    conversations.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(doc.querySelector('h1')?.textContent, 'Conversas');
    assert.equal(window.location.hash, '#conversas');
    assert.equal(selector.value, 'whatsapp');
    assert.equal(panelModule(window, 'core/state').activeConversationId.value, 'wa-convo');
    doc.querySelector<HTMLInputElement>('#searchInput')!.value = 'Nome WhatsApp';

    const poll = panelModule(window, 'core/polling').checkSync();
    assert.ok(completeOldPoll);
    const channelButton = (channel: string) =>
      doc.querySelector<HTMLButtonElement>(`[data-conversation-channel="${channel}"]`)!;
    const chooseChannel = (label: string) => {
      const button = channelButton(label === 'Instagram' ? 'instagram' : 'whatsapp');
      button.focus();
      button.click();
    };
    chooseChannel('Instagram');
    assert.equal(window.location.hash, '#conversas/instagram');
    assert.equal(doc.querySelector('[aria-current="page"]'), conversations);
    assert.equal(doc.querySelector<HTMLInputElement>('#searchInput')!.value, '');
    assert.equal(doc.activeElement, channelButton('instagram'));
    assert.equal(channelButton('instagram').getAttribute('aria-pressed'), 'true');
    assert.equal(channelButton('whatsapp').getAttribute('aria-pressed'), 'false');
    await window.happyDOM.whenAsyncComplete();
    completeOldPoll(
      window.Response.json({ has_new_global: true, latest_id: 999, active_ai_paused: true }),
    );
    await poll;
    assert.equal(panelModule(window, 'core/state').activeChannel.value, 'instagram');
    assert.equal(panelModule(window, 'core/state').activeConversationId.value, 'ig-convo');
    assert.notEqual(panelModule(window, 'core/state').highestKnownMsgId.value, 999);
    assert.equal(window.document.getElementById('activeContactPhone')!.textContent, '@pazo.ig');
    assert.equal(window.document.getElementById('chatAttachButton')!.hidden, false);
    assert.ok(window.document.querySelector('#messagesArea audio[src*="attachment=1"]'));
    const area = window.document.getElementById('messagesArea')!.textContent!;
    assert.match(area, /Minha foto/);
    assert.doesNotMatch(area, /\[Imagem recebida\]/);
    assert.equal(doc.getElementById('chatReturningCustomer'), null);
    assert.equal(panelModule(window, 'core/state').activeAiPaused.value, false);

    const input = window.document.getElementById('messageInput') as any;
    input.value = 'Olá pelo Insta';
    input.dispatchEvent(new window.Event('input'));
    doc
      .getElementById('chatSendForm')!
      .dispatchEvent(new window.Event('submit', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.ok(requests.includes('/api/channels/instagram/conversations/ig-convo/send'));
    await panelModule(window, 'core/polling').checkSync();
    assert.equal(input.disabled, true);

    chooseChannel('WhatsApp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#conversas');
    assert.equal(panelModule(window, 'core/state').activeChannel.value, 'whatsapp');
    assert.equal(panelModule(window, 'core/state').activeConversationId.value, 'wa-convo');
    assert.equal(doc.getElementById('chatAttachButton')!.hidden, true);

    for (const hash of ['#instagram-conversas', '#whatsapp-conversas']) {
      window.history.replaceState(null, '', hash);
      window.dispatchEvent(new window.HashChangeEvent('hashchange'));
      await window.happyDOM.whenAsyncComplete();
      const instagram = hash.startsWith('#instagram');
      assert.equal(window.location.hash, instagram ? '#conversas/instagram' : '#conversas');
      assert.equal(selector.value, instagram ? 'instagram' : 'whatsapp');
      assert.equal(channelButton('instagram').getAttribute('aria-pressed'), String(instagram));
      assert.equal(doc.querySelector('[aria-current="page"]'), conversations);
    }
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
    panelModule(window, 'core/router').selectNavigationTab('ativacao');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#atendimento');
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

test('Meus negócios mostra um cartão por negócio, com canais e teto só do titular', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', ''), ['public/js/inbox/core.js']);
  try {
    window.setInterval = (() => 1) as typeof window.setInterval;
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: '',
    });
    window.history.replaceState(null, '', '/u_test/dashboard');
    loadScripts(window, ['inbox/overview']);
    const requests: string[] = [];
    const metrics = { leads: 5, paid: 1, appointments: 2, orders: 0, confirmed: 0, sales: 0 };
    let onlyMember = false;
    window.fetch = (async (url: string) => {
      requests.push(url);
      if (url === '/api/workspaces')
        return window.Response.json({
          workspaces: onlyMember
            ? [{ slug: 'ws_c', name: 'Negócio C', role: 'member' }]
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
      [...doc.querySelectorAll('#businessCards h3 a')].map((link) => link.getAttribute('href'));
    assert.deepEqual(cardLinks(), ['/u_test/ws_a', '/u_test/ws_b']);
    const first = doc.querySelector('[data-business-card="ws_a"]')!;
    assert.match(first.textContent!, /Instagram · Falha na conexão/);
    assert.equal(
      first.querySelector('[data-business-channel="instagram"] a')?.getAttribute('href'),
      '/u_test/ws_a#conexoes/instagram',
    );
    assert.match(
      first.querySelector('[data-business-day]')!.textContent!,
      /2\s*horários marcados hoje/,
    );
    assert.match(
      doc.querySelector('[data-business-card="ws_b"] [data-business-day]')!.textContent!,
      /5\s*contatos novos hoje/,
    );
    assert.equal(
      doc
        .querySelector('#businessCards [data-overview-quota]')
        ?.getAttribute('data-overview-quota'),
      'ws_b',
    );
    assert.ok(doc.getElementById('overviewPoolPanel'));
    assert.ok(doc.getElementById('btnNewBusiness'));
    assert.equal(window.location.href, 'https://unit.invalid/u_test/dashboard');

    // Quem só atende num negócio de outra pessoa ainda pode montar o próprio.
    onlyMember = true;
    await panelModule(window, 'core/workspaces').loadSidebarWorkspaces();
    panelModule(window, 'core/router').selectNavigationTab('overview');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(cardLinks(), []);
    assert.equal(
      doc.querySelector('#overviewEmptyState h3')!.textContent,
      'Com o que você trabalha?',
    );
    assert.equal(requests.filter((url) => url.startsWith('/api/overview')).length, 2);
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
            username: 'conta',
            display_name: 'Conta',
          },
        });
      if (path === '/api/workspace/webhooks') return window.Response.json({ webhooks: [] });
      assert.equal(path, '/api/channels/whatsapp/status');
      return window.Response.json({ whatsapp: { configured: false }, canManageWorkspace: true });
    }) as any;
    clickChannel('instagram');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#conexoes/instagram');
    assert.ok(!window.document.getElementById('viewConnections')!.classList.contains('hidden'));
    assert.ok(doc.getElementById('instagramConnectionDetail'));
    assert.equal(doc.getElementById('whatsappConnectionDetail'), null);
    assert.ok(requests.includes('/api/channels/instagram/status'));

    clickChannel('whatsapp');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#conexoes/whatsapp');
    assert.ok(!window.document.getElementById('viewConnections')!.classList.contains('hidden'));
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
      window.Response.json({ whatsapp: baseWa, canManageWorkspace: true })) as any;
    await panelModule(window, 'channels/whatsapp-connect').loadBusinessSettingsView();
    assert.equal(statusEl.textContent, 'Conectado · +55 11 98765-4321 · Negócio A');
    assert.equal(connectBtn.hidden, true);
    assert.equal(disconnectBtn.hidden, false);

    window.fetch = (async () =>
      window.Response.json({
        whatsapp: { ...baseWa, health_status: 'error' },
        canManageWorkspace: true,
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'consultive_leads',
      modules: { agenda: true },
    };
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
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    click('createRule');
    field('ruleObjectiveForm').querySelector<HTMLInputElement>('input[value="booking"]')!.checked =
      true;
    click('continueRuleObjective');
    const name = field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!;
    name.value = 'Agendamento inicial';
    await window.happyDOM.whenAsyncComplete();
    field('ruleConfig').querySelector<HTMLButtonElement>('[data-catalog-new]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.location.hash, '#servicos');
    const form = field('catalogForm');
    assert.equal(form.querySelector<HTMLSelectElement>('[name="pricing"]')!.value, 'paid');
    form.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Consulta inicial';
    form.querySelector<HTMLInputElement>('[name="duration"]')!.value = '30';
    form.querySelector<HTMLSelectElement>('[name="modality"]')!.value = 'presencial';
    form.querySelector<HTMLInputElement>('[name="price"]')!.value = '160,50';
    form.querySelector<HTMLSelectElement>('[name="currency"]')!.value = 'USD';
    const pricing = form.querySelector<HTMLSelectElement>('[name="pricing"]')!;
    const advance = form.querySelector<HTMLSelectElement>('[name="deposit_percent"]')!;
    const methods = form.querySelectorAll<HTMLInputElement>('[name="payment_methods"]');
    const details = form.querySelector<HTMLTextAreaElement>('[name="payment_instructions"]')!;
    const change = (select: HTMLSelectElement, value: string) => {
      select.value = value;
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    assert.equal(advance.value, '0');
    assert.equal(details.disabled, true);
    change(advance, '30');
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
    assert.equal(saved.deposit_percent, 30);
    assert.deepEqual(saved.payment_methods, ['Pix', 'Boleto']);
    assert.equal(saved.payment_instructions, 'Sinal de 30% antes do atendimento.');
    assert.equal(window.location.hash, '#atendimento');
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess({ preset_id: 'agenda_services', modules: { agenda: true } });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    watchToasts(window, (message, color) => notifications.push([message, color]));
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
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

    panelModule(window, 'core/router').selectNavigationTab('servicos');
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
    field('professionalForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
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
      'Salvei “Consulta inicial”. Complete o cadastro para a IA oferecer.',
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

    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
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
            catalog_scope_json: JSON.stringify(body.catalogScope),
          });
        } else {
          edited = body;
          if ('active' in body) team[0].active = Number(body.active);
          if ('breakStart' in body) team[0].break_start = body.breakStart;
          if ('breakEnd' in body) team[0].break_end = body.breakEnd;
          if ('catalogScope' in body) {
            team[0].catalog_scope_json = JSON.stringify(body.catalogScope);
          }
        }
        return window.Response.json({ success: true, id: 1 });
      }
      if (failLoad) return window.Response.json({}, { status: 503 });
      return window.Response.json({ professionals: team });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('agenda');
    await settle();
    failLoad = true;
    assert.equal(field('agendaProfessionalsLink').getAttribute('href'), '#pessoas');
    click('agendaProfessionalsLink');
    await settle();
    assert.equal(window.location.hash, '#pessoas');
    assert.equal(field('viewPeople').classList.contains('hidden'), false);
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
    assert.match(field('profServicesCheckboxes').textContent!, /Não há serviços cadastrados/);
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
    assert.ok(form.querySelector('.pz-field-error'));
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

    panelModule(window, 'core/state').currentCatalog.value = [
      { id: 'consulta', name: 'Consulta', checked: true },
    ];
    click('editProfessional-1');
    const service = form.querySelector<HTMLInputElement>('input[data-service-id="consulta"]')!;
    assert.equal(service.checked, false);
    assert.doesNotMatch(
      field('profServicesCheckboxes').textContent!,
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
    // Adicionar a segunda pessoa dispara a pergunta de transição sozinho → equipe.
    click('createProfessional');
    input('profName').value = 'Lucas';
    form.requestSubmit();
    await settle();
    assert.equal(
      document.getElementById('pazoConfirmTitle')?.textContent,
      'Agora vocês são duas pessoas',
    );
    assert.equal(
      document.getElementById('pazoConfirmMessage')?.textContent,
      'Quer que os clientes escolham com quem marcar?',
    );
    document.querySelector<HTMLButtonElement>('#pazoConfirmDialog [data-confirm-accept]')!.click();
    await settle();
    const removeAll = async () => {
      while (list.querySelector('[data-prof-action="delete"]')) {
        (list.querySelector('[data-prof-action="delete"]') as HTMLButtonElement).click();
        document
          .querySelector<HTMLButtonElement>('#pazoConfirmDialog [data-confirm-accept]')!
          .click();
        await settle();
      }
    };
    await removeAll();
    assert.equal(field('professionalsStatus').textContent, 'Nenhum profissional cadastrado.');

    field('viewPeople').querySelector('a')!.click();
    await settle();
    assert.equal(document.body.dataset.view, 'agenda');
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: false,
    };
    panelModule(window, 'core/router').selectNavigationTab('pessoas');
    assert.equal(document.body.dataset.view, 'chat');
    assert.equal(field('agendaProfessionalsLink').classList.contains('hidden'), true);
    panelModule(window, 'core/state').currentUser.value.canManageWorkspace = true;
    panelModule(window, 'core/state').currentAccess.value.modules.agenda = false;
    panelModule(window, 'core/router').selectNavigationTab('pessoas');
    assert.equal(document.body.dataset.view, 'pessoas');
  } finally {
    await window.happyDOM.close();
  }
});

test('Agenda abre no dia de Brasília e só muda de ano na meia-noite local', async () => {
  const window = await dom(INBOX_HTML, ['public/js/inbox/core.js']);
  try {
    let instant = '2027-01-01T01:30:00Z';
    window.Date.now = () => new window.Date(instant).getTime();
    loadScripts(window, ['inbox/agenda']);
    const title = window.document.getElementById('calendarMonthTitle')!;
    const dec31 = () => window.document.querySelector('[data-cal-date="2026-12-31"]')!;
    assert.equal(dec31().getAttribute('aria-pressed'), 'true');
    assert.equal(title.textContent, 'Dezembro de 2026');
    assert.match(dec31().textContent!, /Hoje/);
    window.document.querySelector<HTMLButtonElement>('[data-cal-nav="prev"]')!.click();
    assert.equal(title.textContent, 'Novembro de 2026');
    instant = '2027-01-01T03:00:00Z';
    window.document.querySelector<HTMLButtonElement>('[data-cal-nav="today"]')!.click();
    assert.equal(title.textContent, 'Janeiro de 2027');
    assert.match(
      window.document.querySelector('[data-cal-date="2027-01-01"]')!.textContent!,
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
    const team: Array<{ id: number; name: string; active: number }> = [];
    const appointment = (
      id: number,
      professionalId: number,
      contactName: string,
      date: string,
    ) => ({
      id,
      professional_id: professionalId,
      contact_name: contactName,
      service_name: 'Consulta',
      status: 'scheduled',
      scheduled_at: date + ' 10:00',
      duration: '30 min',
    });
    const monthDates = [...document.querySelectorAll<HTMLButtonElement>('[data-cal-date]')].map(
      (button) => button.dataset.calDate!,
    );
    const [dayOne, dayTwo] = monthDates;
    const bookings = [appointment(1, 1, 'Joana', dayOne), appointment(2, 2, 'José', dayOne)];
    window.fetch = (async (path: string) =>
      window.Response.json(
        path === '/api/professionals' ? { professionals: team } : { appointments: bookings },
      )) as any;

    panelModule(window, 'core/router').selectNavigationTab('agenda');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(select.value, '');
    assert.equal(select.options[1].textContent, 'Sem profissionais cadastrados');
    assert.equal(select.options[1].disabled, true);
    const filter = document.querySelector<HTMLButtonElement>(
      '#dailyProfessionalFilterWrap [role="combobox"]',
    )!;
    filter.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(document.querySelector('#dailyProfessionalFilterWrap [data-divider]'));
    filter.click();
    assert.equal(document.getElementById('agendaRefreshIcon'), null);

    team.push({ id: 1, name: 'Ana', active: 1 }, { id: 2, name: 'Gil', active: 1 });
    panelModule(window, 'core/router').selectNavigationTab('agenda');
    await window.happyDOM.whenAsyncComplete();
    document.querySelector<HTMLButtonElement>(`[data-cal-date="${dayOne}"]`)!.click();
    assert.match(day.textContent!, /Joana/);
    assert.match(day.textContent!, /José/);
    select.value = '1';
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.match(day.textContent!, /Joana/);
    assert.doesNotMatch(day.textContent!, /José/);
    assert.match(table.textContent!, /José/);

    document.querySelector<HTMLButtonElement>(`[data-cal-date="${dayTwo}"]`)!.click();
    bookings.push(appointment(3, 1, 'Pedido da IA', dayTwo));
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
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

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await settle();
    click('createRule');
    const objective = field('ruleObjectiveForm').querySelector<HTMLInputElement>(
      'input[value="qualification"]',
    )!;
    const objectiveRow = objective.closest('.pz-rule-objective')!;
    assert.equal(objectiveRow.querySelector('.pz-description'), null);
    assert.match(
      objectiveRow.querySelector('[data-pazo-help-hover]')!.getAttribute('data-pazo-help')!,
      /Se o contato tiver o perfil/,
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
    // A lista é obrigatória (o servidor exige uma pergunta): ela já começa com um campo.
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 1);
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
        ?.querySelector('[aria-label="Ajuda sobre quem faz a reunião"]'),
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
    // Remover a única pergunta deixa um campo vazio no lugar, e a regra não salva sem ela.
    assert.equal(questions.querySelectorAll('[data-playbook-field="question"]').length, 1);
    click('saveRule');
    assert.equal(writes.length, 0);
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
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        saved = {
          ...JSON.parse(String(init.body)),
          id: 'misto',
          kind: 'booking',
          updated_at: '1',
          channels: [],
        };
        return window.Response.json({ rule: saved }, { status: 201 });
      }
      if (path === '/api/catalog') return window.Response.json({ items });
      if (path === '/api/rules/misto') return window.Response.json({ rule: saved });
      return window.Response.json({ rules: saved ? [saved] : [] });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('regras');
    await settle();
    click('createRule');
    field('ruleObjectiveForm').querySelector<HTMLInputElement>('input[value="booking"]')!.checked =
      true;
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
    assert.ok(Array.isArray(saved.steps.service_ids));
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
    Object.assign(panelModule(window, 'core/context').dashboardContext, {
      userSlug: 'u_test',
      workspaceSlug: 'ws_a',
    });
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'ws_a',
      canManageWorkspace: true,
    };
    const doc = window.document;

    panelModule(window, 'core/router').selectNavigationTab('atendimento');
    assert.equal(doc.body.dataset.channel, 'whatsapp');

    doc.getElementById('instagramAttendanceTab')!.click();
    assert.equal(doc.body.dataset.channel, 'instagram');

    const simChannel = doc.getElementById('simulationChannel') as HTMLSelectElement;
    simChannel.value = 'instagram';
    simChannel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('attendanceSimulation')!.dataset.channelTheme, 'instagram');

    simChannel.value = 'whatsapp';
    simChannel.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('attendanceSimulation')!.dataset.channelTheme, 'whatsapp');

    panelModule(window, 'core/router').selectNavigationTab('workspace-settings');
    assert.equal(doc.body.dataset.channel, undefined);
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
    const { escapeHtml: panelEscape } = panelModule(window, '../shared/http');
    assert.equal(typeof panelEscape, 'function');
    assert.equal(window.pazoData, undefined);
    assert.equal(window.escapeHtml, undefined);
    assert.equal(panelEscape(null), '');
    assert.equal(panelEscape(undefined), '');
    assert.equal(panelEscape(0), '0');
    assert.equal(
      panelEscape(`<script>'&"</script>`),
      '&lt;script&gt;&#39;&amp;&quot;&lt;/script&gt;',
    );
  } finally {
    await window.happyDOM.close();
  }

  const bundles = fs
    .readdirSync('public/js/inbox', { recursive: true })
    .filter((name: string) => name.endsWith('.js'));
  const bundlesWithEscapeRegex = bundles.filter((name) =>
    fs.readFileSync(`public/js/inbox/${name}`, 'utf8').includes('[&<>"\']'),
  );
  // Com toda a moldura e janelas em Preact, nenhum bundle do painel precisa escapar HTML em string.
  assert.equal(bundlesWithEscapeRegex.length, 0);
  for (const name of bundles) {
    assert.doesNotMatch(
      fs.readFileSync(`public/js/inbox/${name}`, 'utf8'),
      /\bescapeHtml2\b/,
      name,
    );
  }
});

test('Proteção contra zoom iOS Safari cobre inputs, textareas, selects, popover search e páginas públicas, e /admin carrega a fonte Onest', () => {
  const css = fs.readFileSync('src/styles/panel.css', 'utf8');
  assert.match(
    css,
    /@media \(max-width: 860px\), \(hover: none\) and \(pointer: coarse\) \{[\s\S]*?\.pz-dashboard select:not\(\.pz-native-control\)[\s\S]*?body\.pz-root :is\(input[\s\S]*?\.pz-popover-search[\s\S]*?font-size: 16px;/,
  );
  assert.ok(ADMIN_HTML.includes(`href="${assetPath('css/tailwind.css')}"`));
  const fontCss = fs.readFileSync('src/styles/onest.css', 'utf8');
  assert.match(fontCss, /font-family: ['"]?Onest/);
  assert.match(fontCss, /\/fonts\/onest-latin\.woff2/);
  assert.equal(fs.readFileSync('public/fonts/onest-latin.woff2').subarray(0, 4).toString(), 'wOF2');
});

test('O CSS antigo saiu: a moldura do painel usa só tokens --pz-* e não tinge a casca por canal', () => {
  assert.equal(fs.existsSync('public/css/pazo.css'), false);
  const css = fs.readFileSync('src/styles/panel.css', 'utf8');
  assert.doesNotMatch(css, /--pazo-|\.pazo-|data-channel\]/);
  assert.match(
    css,
    /\.pz-sidebar \.pz-nav-item\[aria-current=page\] \{\s*color: var\(--pz-ink\);\s*background: var\(--pz-soft\);/,
  );
  for (const html of [INBOX_HTML, LANDING_HTML, ADMIN_HTML, REGISTER_HTML]) {
    assert.doesNotMatch(html, /pazo\.css|Plus\+Jakarta/);
    assert.ok(html.includes(assetPath('css/tailwind.css')));
  }
});

test('Telas sob demanda não têm <script> no painel e são baixadas pelo import() da aba', () => {
  const chunks = fs
    .readdirSync('public/js/inbox/chunks')
    .map((name) => fs.readFileSync(`public/js/inbox/chunks/${name}`, 'utf8'))
    .join('\n');
  for (const name of [
    'overview',
    'rules',
    'catalog',
    'crm',
    'followup',
    'tracking',
    'team',
    'settings',
  ]) {
    const url = assetPath(`js/inbox/${name}.js`);
    assert.ok(!INBOX_HTML.includes(url), name);
    assert.ok(chunks.includes(`import("../${url.split('/').at(-1)}")`), name);
  }
  assert.ok(INBOX_HTML.includes(assetPath('js/inbox/dashboard.js')));
});

test('workspaceSettingsMissing pede dados obrigatórios do perfil sem exigir descrição opcional', () => {
  assert.deepEqual(workspaceSettingsMissing({ business_name: '' }), ['Nome do negócio']);

  const onlineSolo = {
    business_name: 'Ana Silva',
    business_description: 'Mentoria de carreira.',
    team_structure: 'solo' as const,
    solo_identity_mode: 'personal' as const,
    solo_profile_name: 'Ana Silva',
    offerings: ['online_services' as const],
    hours_mode: 'always' as const,
  };
  assert.deepEqual(workspaceSettingsMissing(onlineSolo), []);
  assert.deepEqual(
    workspaceSettingsMissing({
      ...onlineSolo,
      offerings: ['in_person_services', 'physical_products'],
    }),
    [],
  );

  // Solo com marca e horários definidos pede a marca e a grade.
  assert.deepEqual(
    workspaceSettingsMissing({
      ...onlineSolo,
      business_name: '',
      solo_identity_mode: 'brand',
      hours_mode: 'scheduled',
    }),
    ['Nome do negócio / marca', 'Seus horários de atendimento'],
  );

  // Equipe: o nome do negócio. Responsável e registro agora são perguntas do ramo.
  assert.deepEqual(
    workspaceSettingsMissing({
      business_name: '',
      business_description: 'Clínica odontológica.',
      team_structure: 'team',
      offerings: ['in_person_services'],
      address: 'Av. Brasil, 200',
    }),
    ['Nome do negócio'],
  );
});

test('Comunicação adaptativa (solo, equipe e neutro) atualiza ajudas de funis, catálogo, atendimento e aviso amarelo em Configurações', async () => {
  assert.match(
    ruleObjectiveSummary('booking', 'solo'),
    /seus horários livres.*com você direto na sua Agenda.*seus horários de atendimento/s,
  );
  assert.doesNotMatch(ruleObjectiveSummary('booking', 'solo'), /equipe|profissional/);
  assert.match(
    ruleObjectiveSummary('booking', 'team'),
    /horários livres da equipe.*profissional que faz o serviço.*Agenda > Profissionais/s,
  );
  assert.match(ruleObjectiveSummary('booking', null), /com você ou com um profissional/);
  assert.match(ruleObjectiveSummary('qualification', 'solo'), /reunião com você\./);
  assert.doesNotMatch(ruleObjectiveSummary('qualification', 'solo'), /equipe/);
  assert.match(ruleObjectiveSummary('sales', 'solo'), /você confirma o pagamento/);
  assert.match(ruleObjectiveSummary('support', 'solo'), /suas Configurações e no seu Catálogo/);
  for (const mode of ['solo', 'team', null] as const)
    for (const key of ['booking', 'qualification', 'sales', 'support'] as const)
      assert.match(
        ruleObjectiveSummary(key, mode),
        /\n\nIdeal para: .+\.\n\nVocê vai precisar: .+\.$/,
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
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    workspaceSlug: 'ws-adapt',
    userSlug: 'ana',
  });
  panelModule(window, 'core/state').currentUser.value = {
    canManageWorkspace: true,
    canManageBilling: true,
  };
  panelModule(window, 'core/state').currentAccess.value = {
    preset_id: 'agenda_services',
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
        rule: { id: 'f1', name: 'Qualificar', kind: 'qualification', updated_at: '' },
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
        offerings: ['online_services'],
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
            price: '150',
            note: 'Online',
            eligible: true,
            pending: [],
            professional_ids: [1],
          },
        ],
      });
    }
    if (url === '/api/rules') return okJson({ rules: [] });
    if (url === '/api/onboarding')
      return okJson({ access: panelModule(window, 'core/state').currentAccess.value });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();

    // Aviso amarelo no menu lateral listando o que falta
    const warnIcon = doc.getElementById('workspaceSettingsWarningIcon')!;
    const settingsBtn = doc.getElementById('workspaceSettingsIconBtn')!;
    assert.equal(warnIcon.hidden, false);
    assert.match(settingsBtn.title, /Endereço completo.*Registro profissional \(CRO\/CRM\)/);

    // Sem pendências, aviso some (sem checkmark)
    panelModule(window, 'core/state').currentAccess.value.settings_missing = [];
    panelModule(window, 'core/workspace-permissions').syncSettingsWarningBadge();
    assert.equal(warnIcon.hidden, true);
    assert.equal(settingsBtn.title, 'Configurações');

    // Ajudas ? de objetivos de funil e Ativação adaptam para Solo
    const scheduleHelp = doc
      .querySelector('[data-rule-objective-help="booking"]')!
      .getAttribute('data-pazo-help')!;
    assert.match(scheduleHelp, /marca o atendimento com você/);
    assert.doesNotMatch(scheduleHelp, /equipe/);
    const allowCatalogHelp = doc
      .querySelector('[data-allow-catalog-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(allowCatalogHelp, /encaminha para você\./);
    assert.doesNotMatch(allowCatalogHelp, /sua equipe/);
    assert.match(
      doc.querySelector('[data-fallback-option="wait"]')!.textContent!,
      /aguardar o seu retorno/,
    );

    // Ajuda de condição de pagamento no Catálogo de Serviços adapta para Solo
    panelModule(window, 'core/router').selectNavigationTab('servicos');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createService') as HTMLButtonElement).click();
    const pricingHelpBtn = doc.querySelector('[aria-label="Ajuda sobre condição de pagamento"]');
    assert.match(
      pricingHelpBtn?.getAttribute('data-pazo-help') || '',
      /você pode apresentar um serviço pago/,
    );
    assert.doesNotMatch(pricingHelpBtn?.getAttribute('data-pazo-help') || '', /sua equipe/);

    // Editor da regra adapta ajudas internas para Solo
    panelModule(window, 'core/router').selectNavigationTab('regras');
    await window.happyDOM.whenAsyncComplete();
    (doc.getElementById('createRule') as HTMLButtonElement).click();
    (doc.querySelector('input[name="objective"][value="qualification"]') as any).checked = true;
    (doc.getElementById('continueRuleObjective') as HTMLButtonElement).click();
    await window.happyDOM.whenAsyncComplete();
    const roomHelp = doc
      .querySelector('[data-room-link] [data-pazo-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(roomHelp, /só envia este link.*confirmada na agenda/);
    assert.doesNotMatch(roomHelp, /closers/);

    // Trocar para Equipe adapta todos os textos imediatamente
    panelModule(window, 'core/state').currentAccess.value.team_structure = 'team';
    panelModule(window, 'core/workspace-permissions').syncWorkspaceGatingUI();
    assert.match(
      doc.querySelector('[data-rule-objective-help="booking"]')!.getAttribute('data-pazo-help')!,
      /horários livres da equipe/,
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
    const css = fs.readFileSync('src/styles/panel.css', 'utf8');
    assert.match(css, /\.pz-nav-warning-icon \{[^}]*color: #d97706/);
    assert.match(
      css,
      /\.pz-sidebar-collapsed[\s\S]*?\.pz-nav-warning-icon \{\s*position: absolute;/,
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
    'public/js/inbox/business.js',
  ]);
  Object.assign(panelModule(window, 'core/context').dashboardContext, {
    workspaceSlug: 'ws-toast',
    userSlug: 'ana',
  });
  panelModule(window, 'core/state').currentUser.value = {
    canManageWorkspace: true,
    canManageBilling: true,
  };
  panelModule(window, 'core/state').currentAccess.value = {
    preset_id: 'agenda_services_products',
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
  window.fetch = (async (url: string, init?: RequestInit) => {
    if (url === '/api/business/config' && init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body || '{}'));
      return okJson({ success: true, config: { business_name: 'Ana', ...patch } });
    }
    if (url === '/api/workspace' && init?.method === 'PATCH') return okJson({ success: true });
    if (url === '/api/onboarding')
      return okJson({ access: panelModule(window, 'core/state').currentAccess.value });
    if (url === '/api/workspaces') return okJson({ workspaces: [] });
    return okJson({});
  }) as any;
  try {
    const doc = window.document;
    const toast = doc.getElementById('toastNotification')!;
    const icon = doc.getElementById('toastIcon')!;

    // Verde = concluído
    panelModule(window, 'core/feedback').showToast('Operação concluída', 'emerald');
    assert.equal(toast.dataset.toastTone, 'success');
    assert.ok(icon.querySelector('svg[data-icon="circle-check"][aria-hidden="true"]'));
    assert.match(icon.className, /is-success/);

    // Amarelo = aviso
    panelModule(window, 'core/feedback').showToast('Revise os horários', 'amber');
    assert.equal(toast.dataset.toastTone, 'warning');
    assert.ok(icon.querySelector('svg[data-icon="alert"][aria-hidden="true"]'));
    assert.match(icon.className, /is-warning/);

    // Vermelho = erro
    panelModule(window, 'core/feedback').showToast('Falha na operação', 'rose');
    assert.equal(toast.dataset.toastTone, 'error');
    assert.ok(icon.querySelector('svg[data-icon="circle-alert"][aria-hidden="true"]'));
    assert.match(icon.className, /is-error/);

    // Salvar Configurações com sucesso dispara toast verde mesmo sem serviços cadastrados no Catálogo
    await panelModule(window, 'business/business-page').loadBusinessConfig();
    const type = (id: string, value: string) => {
      const input = doc.getElementById(id) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    type('wsEditName', 'Workspace Ana');
    type('cfgBusinessName', 'Ana Silva');
    type('cfgBusinessDescription', 'Cursos online de confeitaria.');
    await panelModule(window, 'business/business-page').saveBusinessConfig();
    assert.equal(toast.dataset.toastTone, 'success');
    assert.ok(icon.querySelector('svg[data-icon="circle-check"][aria-hidden="true"]'));
    assert.match(icon.className, /is-success/);
    assert.equal(doc.getElementById('toastMsg')!.textContent, 'Tudo pronto por aqui.');

    const css = fs.readFileSync('src/styles/panel.css', 'utf8');
    assert.match(css, /\.pz-toast-icon\.is-success \{\s*color: #34d399;/);
    assert.match(css, /\.pz-toast-icon\.is-warning \{\s*color: #fbbf24;/);
    assert.match(css, /\.pz-toast-icon\.is-error \{\s*color: #f87171;/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Todos os data-pazo-help em INBOX_HTML têm texto completo sem truncamento por aspas e removem ajudas redundantes', async () => {
  const window = await dom(INBOX_HTML, []);
  try {
    const doc = window.document;
    // As ajudas da Ativação e dos bloqueios nascem nos componentes (conferidas em
    // activation-screen.test.ts); as que vierem do servidor continuam conferidas aqui.
    const helps = Array.from(doc.querySelectorAll('[data-pazo-help]'));
    for (const el of helps) {
      const text = (el.getAttribute('data-pazo-help') || '').trim();
      assert.ok(
        text.length >= 30,
        `Tooltip muito curto/truncado em ${el.getAttribute('aria-label')}: ${JSON.stringify(text)}`,
      );
    }
    // A seção de bloqueios é desenhada pelo Preact; a dica dela é conferida em agenda-views.
    assert.equal(doc.querySelector('#agendaBlocksSection [data-pazo-help]'), null);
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
    if (path.normalize(file) === path.normalize('src/client/ui/html.ts')) continue;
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
  assert.match(csp, /(?:^|; )font-src 'self';/);
  assert.match(csp, /(?:^|; )style-src 'self' 'unsafe-inline';/);
  assert.ok(csp.includes("base-uri 'self'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(SECURITY_HEADERS['Permissions-Policy']?.includes('microphone=(self)'));

  const headersFile = fs.readFileSync('public/_headers', 'utf8');
  for (const prefix of ['/js/*', '/css/*', '/brand/*']) {
    assert.ok(headersFile.includes(prefix), `public/_headers deve configurar ${prefix}`);
  }
  assert.ok(headersFile.includes('X-Content-Type-Options: nosniff'));
});

test('Horário da volta da IA aparece como hoje, amanhã ou data, no horário de Brasília', async () => {
  const { aiResumeWhen } = await import('../../src/client/chat/ai-resume-when');
  const now = Date.parse('2026-12-03T15:00:00Z');
  assert.equal(aiResumeWhen('2026-12-03T20:30:00.000Z', now), 'hoje às 17:30');
  assert.equal(aiResumeWhen('2026-12-04T12:05:00.000Z', now), 'amanhã às 9:05');
  assert.equal(aiResumeWhen('2026-12-10T12:00:00.000Z', now), '10/12 às 9:00');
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
