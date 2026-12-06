import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  type ConfigActions,
  type ConfigState,
  RuleConfigFields,
  RuleIdentity,
} from '../../src/client/rules/rule-config-fields';
import { preactDom } from '../helpers/preact-dom';

const base: ConfigState = {
  teamCopy: 'neutral',
  condition: 'paid',
  catalog: { status: 'ready', message: '', choices: [], canCreate: false },
  guidance: {},
  checked: [],
  order: [],
  mode: '',
  optionalPhone: false,
  meeting: {
    loading: false,
    loaded: false,
    hint: '',
    services: [],
    serviceId: '',
    professionals: [],
    closers: [],
    solo: false,
  },
  soloWorkspace: false,
};

function setup(state: Partial<ConfigState>) {
  const dom = preactDom();
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      calls.push([name, ...args]);
  const actions: ConfigActions = {
    onCondition: record('condition'),
    onChoice: record('choice'),
    onMove: record('move'),
    onCreateItem: record('create'),
    onMode: record('mode'),
    onDigits: record('digits'),
    onService: record('service'),
    onClosers: record('closers'),
    onRefreshMeeting: record('refresh'),
  };
  render(h(RuleConfigFields, { state: { ...base, ...state }, actions }), dom.container);
  const find = <T extends Element>(selector: string) =>
    dom.container.querySelector(selector) as unknown as T;
  return { ...dom, calls, find };
}

test('Identidade mostra o objetivo e só oferece a troca ao editar', () => {
  const dom = preactDom();
  try {
    let changed = 0;
    const draw = (editing: boolean) =>
      render(
        h(RuleIdentity, {
          objective: 'sales',
          editing,
          allowChangeObjective: true,
          onChangeObjective: () => changed++,
        }),
        dom.container,
      );
    draw(false);
    const change = dom.document.getElementById(
      'changeRuleObjective',
    ) as unknown as HTMLButtonElement;
    assert.equal(
      dom.document.getElementById('ruleCurrentObjective')!.textContent,
      'Vender produto',
    );
    assert.equal(change.hidden, true);
    assert.equal(dom.container.querySelector<HTMLInputElement>('[name="name"]')!.required, true);
    draw(true);
    change.click();
    assert.equal(change.hidden, false);
    assert.equal(changed, 1);
  } finally {
    dom.cleanup();
  }
});

test('Catálogo lista itens, guarda a ordem e oferece cadastro quando falta item', () => {
  const sale = setup({
    objective: 'sales',
    catalog: {
      status: 'ready',
      message: '',
      canCreate: false,
      choices: [
        { id: 'kit', name: 'Kit', details: 'Físico · BRL 90,00' },
        { id: 'guia', name: 'Guia', details: 'Digital · BRL 30,00' },
      ],
    },
    checked: ['kit', 'guia'],
    order: ['guia', 'kit'],
    guidance: { guia: 'Para quem quer começar.' },
  });
  try {
    assert.equal(
      sale.find('[data-catalog-picker]').closest('section')!.querySelector('h3')!.textContent,
      'Quais produtos serão oferecidos?',
    );
    assert.equal(
      sale.find<HTMLTextAreaElement>('[data-catalog-guidance]#ruleGuidance-guia').value,
      'Para quem quer começar.',
    );
    assert.equal(sale.find<HTMLElement>('[data-catalog-order]').hidden, false);
    assert.equal(
      sale.find<HTMLButtonElement>('[data-order-id="guia"][data-order-move="-1"]').disabled,
      true,
    );
    sale.find<HTMLButtonElement>('[data-order-id="kit"][data-order-move="-1"]').click();
    sale.find<HTMLInputElement>('[data-catalog-choice][value="kit"]').click();
    assert.deepEqual(sale.calls, [
      ['move', 'kit', -1],
      ['choice', 'kit', false],
    ]);
  } finally {
    sale.cleanup();
  }
  const empty = setup({
    objective: 'booking',
    condition: 'free',
    catalog: { status: 'ready', message: '', choices: [], canCreate: true },
  });
  try {
    assert.equal(empty.find<HTMLSelectElement>('#ruleServicePricing').value, 'free');
    assert.match(empty.container.textContent!, /Nenhum serviço desse tipo no catálogo ainda\./);
    empty.find<HTMLButtonElement>('[data-catalog-new]').click();
    assert.deepEqual(empty.calls, [['create']]);
  } finally {
    empty.cleanup();
  }
});

test('Encaminhamento mostra telefone no chat e reunião no agendamento', () => {
  const chat = setup({
    objective: 'qualification',
    mode: 'chat',
    optionalPhone: true,
    teamCopy: 'solo',
  });
  try {
    const phone = chat.find<HTMLInputElement>('[name="whatsapp_phone"]');
    assert.equal(phone.disabled, false);
    assert.equal(phone.required, false);
    assert.equal(phone.getAttribute('aria-describedby'), 'ruleQualificationPhoneHint');
    assert.match(chat.find('[data-qualification-phone-hint]').textContent!, /você assume/);
    assert.equal(chat.find<HTMLElement>('[data-meeting-fields]').hidden, true);
    assert.equal(chat.find<HTMLInputElement>('[name="room_link"]').disabled, true);
    assert.ok(chat.find('[data-playbook-mount="qualification_questions"]'));
  } finally {
    chat.cleanup();
  }
  const online = setup({
    objective: 'qualification',
    mode: 'local_agenda_with_room_link',
    meeting: {
      ...base.meeting,
      loaded: true,
      services: [{ id: 'estrategia', label: 'Estratégia · 45 min' }],
      serviceId: 'estrategia',
      professionals: [
        { id: 1, name: 'Ana' },
        { id: 2, name: 'Gil' },
      ],
      closers: [2],
    },
  });
  try {
    assert.equal(online.find<HTMLElement>('[data-meeting-schedule]').hidden, false);
    assert.equal(online.find<HTMLSelectElement>('[name="service_id"]').value, 'estrategia');
    assert.equal(online.find('[data-closer-summary]').textContent, 'Gil');
    assert.deepEqual(
      [...online.container.querySelectorAll<HTMLInputElement>('[name="professional_ids"]')].map(
        (box) => box.checked,
      ),
      [false, true],
    );
    assert.ok(online.find('label[for="ruleMeetingService"] + [aria-label="Ajuda sobre serviço"]'));
    assert.equal(
      online.find('[data-refresh-professionals]').textContent,
      'Atualizar serviços e profissionais',
    );
  } finally {
    online.cleanup();
  }
});

test('Suporte pede as perguntas frequentes e as situações de encaminhamento', () => {
  const support = setup({ objective: 'support' });
  try {
    assert.ok(support.find('[data-playbook-mount="faq_items"]'));
    assert.ok(support.find('textarea[name="escalation_rule"]'));
    assert.equal(support.find('[data-catalog-picker]'), null);
  } finally {
    support.cleanup();
  }
});
