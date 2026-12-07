import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type AttendanceActions,
  type AttendanceState,
  AttendanceScreen,
  type ChannelView,
} from '../../src/client/attendance/attendance-screen';
import { SimulationPanel } from '../../src/client/simulation/simulation-panel';
import { simulationClientExample } from '../../src/client/simulation/simulation-personas';
import { preactDom } from '../helpers/preact-dom';

const channel = (patch: Partial<ChannelView> = {}): ChannelView => ({
  status: { label: 'Com pendências', ready: false, pending: true },
  operational: { label: 'Ativar IA', disabled: true, message: '' },
  rows: [
    { key: 'whatsapp_connection', title: 'Número do WhatsApp', pending: false },
    {
      key: 'rule',
      title: 'Regra do canal',
      pending: true,
      action: { label: 'Escolher a regra abaixo', onClick: () => {} },
    },
  ],
  savedRule: '',
  form: {
    status: '',
    loaded: true,
    rules: [{ id: 'vender', name: 'Venda' }],
    selected: '',
    hint: 'Selecione uma regra para preparar o atendimento.',
    allowCatalog: false,
    typing: false,
    canSave: false,
  },
  ...patch,
});

const state = (patch: Partial<AttendanceState> = {}): AttendanceState => ({
  visible: true,
  statusText: '',
  selected: 'whatsapp',
  channels: {
    whatsapp: channel(),
    instagram: channel({ form: { ...channel().form, typing: null } }),
  },
  ...patch,
});

function spy() {
  const calls: unknown[][] = [];
  const actions: AttendanceActions = {
    onSelect: (...args) => calls.push(['select', ...args]),
    onOperate: (...args) => calls.push(['operate', ...args]),
    onRule: (...args) => calls.push(['rule', ...args]),
    onAllowCatalog: (...args) => calls.push(['allow', ...args]),
    onTyping: (...args) => calls.push(['typing', ...args]),
    onSave: (...args) => calls.push(['save', ...args]),
    onEditRule: (...args) => calls.push(['edit', ...args]),
    onTestAsCustomer: () => calls.push(['test-customer']),
  };
  return { calls, actions };
}

test('Atendimento mostra um cartão por canal, botão Testar como cliente e ids de formulário', () => {
  const { container, document, cleanup } = preactDom();
  try {
    const { calls, actions } = spy();
    render(h(AttendanceScreen, { state: state(), actions }), container);
    const whatsapp = document.getElementById('whatsappRuleCard')!;
    const instagram = document.getElementById('instagramRuleCard')!;
    assert.equal(whatsapp.hidden, false);
    assert.equal(instagram.hidden, true);
    assert.ok(whatsapp.querySelector('#channelRule'));
    assert.ok(instagram.querySelector('#channelRule-instagram'));
    assert.ok(whatsapp.querySelector('#whatsAppTypingIndicator'));
    assert.equal(instagram.querySelector('#whatsAppTypingIndicator'), null);
    for (const card of [whatsapp, instagram]) {
      assert.equal(card.querySelector('[data-studio-funnel="create"]'), null);
      assert.doesNotMatch(card.textContent!, /Criar regra|Ajustes do canal/);
      assert.ok(card.querySelector('[data-edit-linked-rule]'));
      assert.equal(card.querySelector('#cfgAddress'), null);
    }
    const help = whatsapp
      .querySelector('[data-allow-catalog-help]')!
      .getAttribute('data-pazo-help')!;
    assert.match(help, /Marcado:/);
    assert.match(help, /Desmarcado:/);
    assert.equal(
      document.getElementById('whatsappAttendanceTab')!.getAttribute('aria-selected'),
      'true',
    );
    assert.equal(
      document.getElementById('whatsappReadinessActions')!.querySelectorAll('tr').length,
      2,
    );
    assert.ok(
      document.getElementById('whatsappAttendanceStatus')!.classList.contains('is-pending'),
    );
    assert.equal(document.getElementById('whatsappSavedRule')!.hidden, true);
    assert.equal((document.getElementById('saveRuleBinding') as HTMLButtonElement).disabled, true);
    document.getElementById('btnTestAsCustomer')!.click();
    assert.deepEqual(calls, [['test-customer']]);
  } finally {
    cleanup();
  }
});

test('Atendimento devolve escolhas da regra, troca de aba pelo teclado e botão da IA', () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const { calls, actions } = spy();
    const ready = channel({
      status: { label: 'IA pausada', ready: false, pending: false },
      operational: { label: 'Ativar IA', disabled: false, message: 'IA pausada.' },
      savedRule: 'Em uso: Venda · Vender produto',
      form: { ...channel().form, selected: 'vender', canSave: true },
    });
    render(
      h(AttendanceScreen, {
        state: state({ channels: { whatsapp: ready, instagram: channel() } }),
        actions,
      }),
      container,
    );
    const select = document.getElementById('channelRule') as unknown as HTMLSelectElement;
    assert.equal(select.value, 'vender');
    select.value = '';
    select.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    (document.getElementById('allowCatalogActions') as HTMLInputElement).click();
    (document.getElementById('whatsAppTypingIndicator') as HTMLInputElement).click();
    document
      .getElementById('ruleBindingForm')!
      .dispatchEvent(
        new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
      );
    document.querySelector<HTMLButtonElement>('[data-edit-linked-rule]')!.click();
    (document.getElementById('whatsappOperationalButton') as HTMLButtonElement).click();
    document.getElementById('whatsappAttendanceTab')!.dispatchEvent(
      new window.KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
      }) as unknown as Event,
    );
    document.getElementById('instagramAttendanceTab')!.click();
    assert.deepEqual(calls, [
      ['rule', 'whatsapp', ''],
      ['allow', 'whatsapp', true],
      ['typing', true],
      ['save', 'whatsapp'],
      ['edit', 'whatsapp'],
      ['operate', 'whatsapp'],
      ['select', 'instagram', true],
      ['select', 'instagram'],
    ]);
    assert.equal(document.getElementById('whatsappOperationalMessage')!.textContent, 'IA pausada.');
    assert.equal(document.getElementById('whatsappSavedRule')!.hidden, false);
  } finally {
    cleanup();
  }
});

test('Atendimento some para quem não gere o negócio e mostra o carregamento do formulário', () => {
  const { container, document, cleanup } = preactDom();
  try {
    const loading = channel({
      form: { ...channel().form, loaded: false, status: 'Carregando atendimento…' },
    });
    render(
      h(AttendanceScreen, {
        state: state({ visible: false, channels: { whatsapp: loading, instagram: loading } }),
        actions: spy().actions,
      }),
      container,
    );
    assert.equal(document.getElementById('automaticServiceCard')!.hidden, true);
    assert.equal(document.getElementById('ruleBindingForm')!.hidden, true);
    assert.equal(
      document.getElementById('ruleBindingStatus')!.textContent,
      'Carregando atendimento…',
    );
  } finally {
    cleanup();
  }
});

test('Agenda escolhe ofertas uma vez, edita preferências comuns e oculta regra por canal', () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const { calls, actions } = spy();
    render(
      h(AttendanceScreen, {
        state: state({
          offers: {
            error: '',
            view: {
              selection: {
                vertical: 'agenda',
                updated_at: null,
                service_ids: ['corte'],
                allow_catalog_actions: false,
              },
              offers: [
                {
                  id: 'corte',
                  name: 'Corte',
                  kind: 'service',
                  eligible: true,
                  pending: [],
                  professional_ids: [1],
                },
              ],
              error: '',
              saving: false,
              dirty: true,
            },
          },
          preferences: {
            settings: {
              updated_at: null,
              behavior: { response_delay_seconds: 30 },
              faq_items: [],
              objections: [],
              escalation: undefined,
            },
            error: '',
            saving: false,
            dirty: true,
          },
        }),
        actions: {
          ...actions,
          onOffersSave: () => calls.push(['save-offers']),
          onOffersChange: (selection) => calls.push(['offers', selection]),
          onPreferencesChange: (settings) =>
            calls.push(['preferences', settings.behavior.response_delay_seconds]),
          onPreferencesSave: () => calls.push(['preferences-saved']),
        },
      }),
      container,
    );
    const form = document.getElementById('attendanceOffers')!;
    assert.match(form.textContent!, /Quais serviços a IA deve oferecer/);
    assert.equal(document.getElementById('channelRule'), null);
    assert.equal(document.getElementById('channelRule-instagram'), null);
    document.getElementById('whatsAppTypingIndicator')!.click();
    form.querySelectorAll('input')[1]!.click();
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
    );
    const delay = document.getElementById('attendanceReplyDelay') as HTMLInputElement;
    assert.equal(delay.value, '30');
    delay.value = '0';
    delay.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    delay
      .closest('form')!
      .dispatchEvent(
        new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
      );
    assert.deepEqual(calls, [
      ['typing', true],
      [
        'offers',
        {
          vertical: 'agenda',
          updated_at: null,
          service_ids: ['corte'],
          allow_catalog_actions: true,
        },
      ],
      ['save-offers'],
      ['preferences', 0],
      ['preferences-saved'],
    ]);
  } finally {
    cleanup();
  }
});

test('Simulador oferece exemplo de cliente do nicho para testar a IA com um toque', () => {
  const { container, document, cleanup } = preactDom();
  try {
    const example = simulationClientExample('agenda', 'barbershop');
    assert.match(example.personaLabel, /barbearia/i);
    assert.match(example.message, /cabelo|barba/i);

    let used = false;
    render(
      h(SimulationPanel, {
        state: {
          channel: 'whatsapp',
          rules: [],
          rule: '__business__',
          draft: false,
          fixedAttendance: true,
          ruleName: 'Atendimento',
          returning: false,
          turns: [],
          message: '',
          ready: true,
          editable: true,
          recording: 'idle',
          status: '',
          retry: false,
          resetVisible: false,
          resetDisabled: true,
          sending: false,
          personaExample: example,
        },
        actions: {
          onRule: () => {},
          onChannel: () => {},
          onReturning: () => {},
          onReset: () => {},
          onMessage: () => {},
          onSubmit: () => {},
          onFile: () => {},
          onRecord: () => {},
          onCancelRecording: () => {},
          onRetry: () => {},
          onRemoveAttachment: () => {},
          onImage: () => {},
          onUsePersonaExample: () => {
            used = true;
          },
        },
      }),
      container,
    );
    const starter = document.getElementById('simulationPersonaStarter')!;
    assert.ok(starter);
    assert.match(starter.textContent!, /barba/i);
    starter.click();
    assert.equal(used, true);
  } finally {
    cleanup();
  }
});
