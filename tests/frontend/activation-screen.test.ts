import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type ActivationActions,
  type ActivationState,
  ActivationScreen,
  type ChannelView,
} from '../../src/client/activation/activation-screen';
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

const state = (patch: Partial<ActivationState> = {}): ActivationState => ({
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
  const actions: ActivationActions = {
    onSelect: (...args) => calls.push(['select', ...args]),
    onOperate: (...args) => calls.push(['operate', ...args]),
    onRule: (...args) => calls.push(['rule', ...args]),
    onAllowCatalog: (...args) => calls.push(['allow', ...args]),
    onTyping: (...args) => calls.push(['typing', ...args]),
    onSave: (...args) => calls.push(['save', ...args]),
    onEditRule: (...args) => calls.push(['edit', ...args]),
  };
  return { calls, actions };
}

test('Ativação mostra um cartão por canal, sem criar regra, com os ids de cada formulário', () => {
  const { container, document, cleanup } = preactDom();
  try {
    render(h(ActivationScreen, { state: state(), actions: spy().actions }), container);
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
  } finally {
    cleanup();
  }
});

test('Ativação devolve as escolhas da regra, a troca de aba pelo teclado e o botão da IA', () => {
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
      h(ActivationScreen, {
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

test('Ativação some para quem não gere o negócio e mostra o carregamento do formulário', () => {
  const { container, document, cleanup } = preactDom();
  try {
    const loading = channel({
      form: { ...channel().form, loaded: false, status: 'Carregando ativação…' },
    });
    render(
      h(ActivationScreen, {
        state: state({ visible: false, channels: { whatsapp: loading, instagram: loading } }),
        actions: spy().actions,
      }),
      container,
    );
    assert.equal(document.getElementById('automaticServiceCard')!.hidden, true);
    assert.equal(document.getElementById('ruleBindingForm')!.hidden, true);
    assert.equal(document.getElementById('ruleBindingStatus')!.textContent, 'Carregando ativação…');
  } finally {
    cleanup();
  }
});

test('Agenda escolhe as ofertas uma vez e mantém o indicador exclusivo do WhatsApp', () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const { calls, actions } = spy();
    render(
      h(ActivationScreen, {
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
              saving: false,
              dirty: true,
            },
          },
        }),
        actions: {
          ...actions,
          onOffersSave: () => calls.push(['save-offers']),
          onOffersChange: (selection) => calls.push(['offers', selection]),
        },
      }),
      container,
    );
    const form = document.getElementById('attendanceOffers')!;
    assert.match(form.textContent!, /Quais serviços a IA deve oferecer/);
    assert.equal(document.querySelectorAll('#attendanceOffers').length, 1);
    assert.equal(document.getElementById('channelRule'), null);
    assert.equal(document.getElementById('channelRule-instagram'), null);
    document.getElementById('whatsAppTypingIndicator')!.click();
    form.querySelectorAll('input')[1]!.click();
    form.dispatchEvent(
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
    ]);
  } finally {
    cleanup();
  }
});

test('Ativação pede a origem quando os canais têm preferências diferentes e edita o atendimento comum', () => {
  const { container, document, window, cleanup } = preactDom();
  try {
    const { calls, actions } = spy();
    const selection = {
      vertical: 'agenda' as const,
      updated_at: null,
      service_ids: ['corte'],
      allow_catalog_actions: false,
    };
    const selectedState = state({
      offers: {
        error: '',
        view: {
          selection,
          offers: [],
          sources: [
            {
              channel: 'whatsapp',
              name: 'Horários',
              rule_id: 'agenda',
              updated_at: '2026-12-05',
              suggestion: selection,
            },
            {
              channel: 'instagram',
              name: 'Dúvidas',
              rule_id: 'support',
              updated_at: '2026-12-05',
              suggestion: null,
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
    });
    render(
      h(ActivationScreen, {
        state: selectedState,
        actions: {
          ...actions,
          onOffersChange: () => {},
          onOffersSave: () => calls.push(['offers-saved']),
          onOffersSource: (channel) => calls.push(['source', channel]),
          onPreferencesChange: (settings) =>
            calls.push(['preferences', settings.behavior.response_delay_seconds]),
          onPreferencesSave: () => calls.push(['preferences-saved']),
        },
      }),
      container,
    );
    const source = document.getElementById('attendancePreferenceSource') as HTMLSelectElement;
    assert.match(source.textContent!, /WhatsApp · Horários/);
    const offers = document.getElementById('attendanceOffers')!;
    assert.equal((offers.querySelector('[type="submit"]') as HTMLButtonElement).disabled, true);
    source.value = 'instagram';
    source.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    const delay = document.getElementById('attendanceReplyDelay') as HTMLInputElement;
    assert.equal(delay.value, '30');
    delay.value = '0';
    delay.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    delay
      .closest('form')!
      .dispatchEvent(
        new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
      );
    assert.deepEqual(calls, [['source', 'instagram'], ['preferences', 0], ['preferences-saved']]);
  } finally {
    cleanup();
  }
});
