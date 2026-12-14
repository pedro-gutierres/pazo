import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  FollowupAudit,
  FollowupScreen,
  type FollowupScreenActions,
  FollowupSteps,
  type FollowupStep,
} from '../../src/client/crm/followup-screen';
import { SelectControl } from '../../src/client/components';
import { preactDom } from '../helpers/preact-dom';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const step = (patch: Partial<FollowupStep> = {}): FollowupStep => ({
  enabled: true,
  delay_minutes: 120,
  message_mode: 'fixed',
  message_body: 'Oi {{nome}}',
  template_name: null,
  template_language: null,
  template_params: [],
  active_hours_start: '09:00',
  active_hours_end: '18:00',
  active_days: [1, 2, 3, 4, 5],
  allowed_stage_ids: [],
  ...patch,
});

const stages = [
  {
    id: 'novo',
    name: 'Novo',
    kind: 'open' as const,
    color: '#000',
    is_default_initial: 1,
    is_system_booking: 0,
    is_system_qualifying: 0,
  },
];

function mount(steps: FollowupStep[], templates?: any[]) {
  const dom = preactDom();
  const keys = new WeakMap<FollowupStep, string>();
  let seq = 0;
  const draw = () =>
    render(
      h(FollowupSteps, {
        steps,
        stages,
        templates,
        keyOf: (item) => {
          if (!keys.has(item)) keys.set(item, String(++seq));
          return keys.get(item)!;
        },
        onChange: draw,
      }),
      dom.container,
    );
  draw();
  return dom;
}

test('Passo mostra o atraso na unidade natural e edita dias, estágios e ordem', async () => {
  const steps = [step(), step({ delay_minutes: 2880, message_body: 'Segundo' })];
  const dom = mount(steps);
  try {
    const delays = dom.container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    assert.equal(delays[0].value, '2');
    assert.equal(delays[1].value, '2');
    assert.match(dom.container.textContent!, /Passo 1.*horas.*Passo 2.*dias/s);
    const day = [...dom.container.querySelectorAll('label')].find(
      (label) => label.textContent === 'Dom',
    )!;
    day.querySelector('input')!.click();
    await tick();
    assert.deepEqual(steps[0].active_days, [1, 2, 3, 4, 5, 0]);
    const stage = [...dom.container.querySelectorAll('label')].find(
      (label) => label.textContent === 'Novo',
    )!;
    stage.querySelector('input')!.click();
    await tick();
    assert.deepEqual(steps[0].allowed_stage_ids, ['novo']);
    delays[0].value = '3';
    delays[0].dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
    await tick();
    assert.equal(steps[0].delay_minutes, 180);
    [...dom.container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Descer')!
      .click();
    await tick();
    assert.equal(steps[0].message_body, 'Segundo');
    assert.match(dom.container.querySelector('section h3')!.textContent!, /Passo 1/);
  } finally {
    dom.cleanup();
  }
});

test('Modelo da Meta desabilita os incompatíveis e cria as variáveis do escolhido', async () => {
  const steps = [step({ message_mode: 'meta_template', message_body: null })];
  const dom = mount(steps, [
    {
      name: 'retorno',
      language: 'pt_BR',
      compatible: true,
      preview: 'Olá {{1}}',
      slots: [{ component: 'body', position: 1 }],
    },
    { name: 'antigo', language: 'pt_BR', compatible: false, preview: '', slots: [] },
  ]);
  try {
    const select = dom.container.querySelector<HTMLSelectElement>('select[required]')!;
    assert.equal(
      [...select.options].find((option) => option.textContent!.startsWith('antigo'))!.disabled,
      true,
    );
    select.value = JSON.stringify(['retorno', 'pt_BR']);
    select.dispatchEvent(new (globalThis as any).window.Event('change', { bubbles: true }));
    await tick();
    assert.equal(steps[0].template_name, 'retorno');
    assert.deepEqual(steps[0].template_params, [
      { component: 'body', position: 1, source: 'contact_name', fallback: '' },
    ]);
    assert.match(dom.container.textContent!, /Olá \{\{1\}\}/);
    assert.match(dom.container.textContent!, /Corpo \{\{1\}\}/);
  } finally {
    dom.cleanup();
  }
});

test('Seletor próprio pula opções desabilitadas', async () => {
  const dom = preactDom();
  try {
    render(
      h(SelectControl, {
        id: 'x',
        'aria-label': 'X',
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B', disabled: true },
          { value: 'c', label: 'C' },
        ],
      }),
      dom.container,
    );
    const button = dom.container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    button.click();
    await tick();
    const options = dom.container.querySelectorAll<HTMLElement>('[role="option"]');
    assert.equal(options[1].getAttribute('aria-disabled'), 'true');
    options[1].click();
    await tick();
    assert.equal(dom.container.querySelector('select')!.value, 'a');
    button.click();
    await tick();
    button.dispatchEvent(
      new (globalThis as any).window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    await tick();
    button.dispatchEvent(
      new (globalThis as any).window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await tick();
    assert.equal(dom.container.querySelector('select')!.value, 'c');
  } finally {
    dom.cleanup();
  }
});

test('Histórico do follow-up mostra o resultado e o motivo de cada envio', () => {
  const dom = preactDom();
  try {
    const entry = {
      contact_name: 'Ana',
      conversation_id: 'c1',
      step_position: 0,
      next_attempt_at: Date.UTC(2026, 0, 5, 15),
      scheduled_for: 0,
      updated_at: Date.UTC(2026, 0, 5, 15),
      attempts: 1,
      last_error: null,
    };
    render(
      h(FollowupAudit, {
        upcoming: [{ ...entry, status: 'pending', cancel_reason: null }],
        recent: [{ ...entry, status: 'canceled', cancel_reason: 'contact_replied' }],
      }),
      dom.container,
    );
    const text = dom.container.textContent!;
    assert.match(
      text,
      /Próximos disparosAnaPendente05\/01\/2026, 12:00 · Passo 1 · 1 tentativa\(s\)/,
    );
    assert.match(text, /Últimas execuçõesAnaCancelado.*Contato respondeu/);
    render(h(FollowupAudit, { upcoming: [], recent: [], error: 'Falhou' }), dom.container);
    assert.equal(dom.container.textContent, 'Falhou');
  } finally {
    dom.cleanup();
  }
});

test('Histórico do follow-up avisa quando cada lista mostra só uma parte', () => {
  const dom = preactDom();
  try {
    const entry = {
      contact_name: 'Ana',
      conversation_id: 'c1',
      step_position: 0,
      next_attempt_at: Date.UTC(2026, 0, 5, 15),
      scheduled_for: 0,
      updated_at: Date.UTC(2026, 0, 5, 15),
      attempts: 1,
      last_error: null,
      cancel_reason: null,
    };
    render(
      h(FollowupAudit, {
        upcoming: [{ ...entry, status: 'pending' }],
        upcomingTotal: 31,
        recent: [{ ...entry, status: 'sent' }],
        recentTotal: 45,
      }),
      dom.container,
    );
    assert.deepEqual(
      [...dom.container.querySelectorAll('[data-partial-list]')].map((note) => note.textContent),
      [
        'Mostrando 1 de 31. Os demais saem depois destes.',
        'Mostrando 1 de 45. As mais antigas não aparecem aqui.',
      ],
    );
  } finally {
    dom.cleanup();
  }
});

test('FollowupScreen controla ativação, adição, modelos, salvamento e histórico', () => {
  const dom = preactDom();
  const events: unknown[][] = [];
  const keys = new WeakMap<FollowupStep, string>();
  let seq = 0;
  const actions: FollowupScreenActions = {
    onToggleModule: (enabled) => events.push(['toggle', enabled]),
    onAddStep: () => events.push(['add']),
    onDestination: (id) => events.push(['destination', id]),
    onLoadTemplates: () => events.push(['templates']),
    onSave: () => events.push(['save']),
    onRefreshAudit: () => events.push(['refresh']),
    onChange: () => events.push(['change']),
    keyOf: (item) => {
      if (!keys.has(item)) keys.set(item, String(++seq));
      return keys.get(item)!;
    },
  };
  try {
    render(
      h(FollowupScreen, {
        state: {
          enabled: false,
          toggling: false,
          config: null,
          loadingTemplates: false,
          saving: false,
          status: '',
          audit: null,
        },
        actions,
      }),
      dom.container,
    );
    assert.equal(
      dom.container.querySelector<HTMLElement>('#followupWorkspaceContent')!.hidden,
      true,
    );
    const toggle = dom.container.querySelector<HTMLInputElement>('#followupModuleToggle')!;
    toggle.checked = true;
    toggle.dispatchEvent(new (globalThis as any).window.Event('change'));

    render(
      h(FollowupScreen, {
        state: {
          enabled: true,
          toggling: false,
          config: {
            steps: [step()],
            stages,
            channelAccountId: 11,
            destinations: [
              { id: 11, label: '1101, 1102' },
              { id: 13, label: '1103' },
            ],
          },
          loadingTemplates: false,
          saving: false,
          status: 'Sequência de follow-up salva.',
          audit: { upcoming: [], recent: [] },
        },
        actions,
      }),
      dom.container,
    );
    assert.equal(
      dom.container.querySelector<HTMLElement>('#followupWorkspaceContent')!.hidden,
      false,
    );
    assert.equal(
      dom.container.querySelector('#followupStatus')!.textContent,
      'Sequência de follow-up salva.',
    );
    const destination = dom.container.querySelector<HTMLSelectElement>('#followupDestination')!;
    assert.deepEqual(
      [...destination.options].map(({ text }) => text),
      ['Escolher WhatsApp', '1101, 1102', '1103'],
    );
    assert.equal(destination.value, '11');
    destination.value = '13';
    destination.dispatchEvent(new (globalThis as any).window.Event('change'));
    dom.container.querySelector<HTMLButtonElement>('#followupAddStep')!.click();
    dom.container.querySelector<HTMLButtonElement>('#followupLoadTemplates')!.click();
    dom.container.querySelector<HTMLButtonElement>('#followupRefresh')!.click();
    dom.container
      .querySelector<HTMLFormElement>('#followupConfigForm')!
      .dispatchEvent(new (globalThis as any).window.Event('submit', { cancelable: true }));

    assert.deepEqual(events, [
      ['toggle', true],
      ['destination', 13],
      ['add'],
      ['templates'],
      ['refresh'],
      ['save'],
    ]);

    render(
      h(FollowupScreen, {
        state: {
          enabled: true,
          toggling: false,
          config: { steps: [step(), step(), step(), step(), step()], stages },
          loadingTemplates: false,
          saving: false,
          status: '',
          audit: null,
        },
        actions,
      }),
      dom.container,
    );
    assert.equal(
      dom.container.querySelector<HTMLButtonElement>('#followupAddStep')!.disabled,
      true,
    );
  } finally {
    dom.cleanup();
  }
});
