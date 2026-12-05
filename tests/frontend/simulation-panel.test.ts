import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { ChatAudio, ChatBubble } from '../../src/client/components';
import {
  SimulationPanel,
  type SimulationPanelActions,
  type SimulationPanelState,
} from '../../src/client/simulation/simulation-panel';
import { preactDom } from '../helpers/preact-dom';

const base: SimulationPanelState = {
  channel: 'whatsapp',
  rules: [{ value: 'wa', label: 'Qualificar' }],
  rule: '',
  draft: false,
  ruleName: '',
  returning: false,
  turns: [],
  message: '',
  ready: false,
  editable: false,
  recording: 'idle',
  status: '',
  retry: false,
  resetVisible: false,
  resetDisabled: true,
  sending: false,
};

function panel(state: Partial<SimulationPanelState>) {
  const dom = preactDom();
  const calls: unknown[][] = [];
  const actions = new Proxy({} as SimulationPanelActions, {
    get:
      (_, name) =>
      (...args: unknown[]) =>
        calls.push([name, ...args.filter((arg) => typeof arg !== 'object')]),
  });
  render(h(SimulationPanel, { state: { ...base, ...state }, actions }), dom.container);
  const byId = <T extends HTMLElement>(id: string) =>
    dom.document.getElementById(id) as unknown as T;
  return { ...dom, calls, byId };
}

test('Balão da IA diz só "IA" e o do cliente não tem rótulo', () => {
  const dom = preactDom();
  try {
    render(
      h('div', null, [
        h(ChatBubble, { author: 'customer', time: '10:00' }, 'Oi'),
        h(ChatBubble, { author: 'ai', time: '10:01' }, 'Olá!'),
      ]),
      dom.container,
    );
    assert.equal(dom.container.textContent, 'Oi10:00IAOlá!10:01');
  } finally {
    dom.cleanup();
  }
});

test('Áudio mostra o botão de tocar e a transcrição sob demanda', () => {
  const dom = preactDom();
  try {
    render(
      h(ChatAudio, { id: 'a1', src: 'blob:audio', transcript: 'Quero marcar' }),
      dom.container,
    );
    assert.ok(dom.container.querySelector('[data-chat-action="play"]'));
    const toggle = dom.container.querySelector<HTMLButtonElement>(
      '[data-chat-action="transcript"]',
    )!;
    const box = toggle.nextElementSibling as HTMLElement;
    assert.equal(box.hidden, true);
    assert.equal(box.textContent, 'Quero marcar');
    toggle.click();
  } finally {
    dom.cleanup();
  }
});

test('Simulador bloqueado pede uma regra antes de conversar', () => {
  const dom = panel({});
  try {
    const form = dom.byId('simulationForm');
    assert.equal(form.getAttribute('aria-label'), 'Selecione uma regra para começar.');
    assert.equal(dom.byId<HTMLInputElement>('simulationInput').disabled, true);
    assert.equal(dom.byId<HTMLButtonElement>('simulationSend').disabled, true);
    assert.equal(dom.byId('simulationReset').hidden, true);
    assert.equal(dom.byId('simulationNotice').hidden, true);
    assert.match(dom.byId('simulationMessages').textContent!, /Escreva como se fosse um cliente/);
    assert.deepEqual(
      [...dom.byId<HTMLSelectElement>('simulationRuleSelect').options].map(
        (option) => option.value,
      ),
      ['', 'wa'],
    );
  } finally {
    dom.cleanup();
  }
});

test('Simulador mostra a conversa, a ação simulada e o anexo pronto para enviar', () => {
  const dom = panel({
    channel: 'instagram',
    rule: 'wa',
    ruleName: 'Qualificar',
    ready: true,
    editable: true,
    message: 'Pode ser amanhã?',
    resetVisible: true,
    resetDisabled: false,
    retry: true,
    status: 'Falha temporária',
    attachment: { name: 'recado.wav', url: 'blob:recado', kind: 'audio' },
    turns: [
      { id: 't1', role: 'user', content: 'Oi', time: '10:00' },
      {
        id: 't2',
        role: 'assistant',
        content: 'Olá! Posso ajudar?',
        time: '10:01',
        action: 'handoff',
      },
    ],
  });
  try {
    assert.equal(dom.byId('simulationRule').textContent, 'Qualificar');
    const log = dom.byId('simulationMessages').textContent!;
    assert.match(log, /Oi10:00/);
    assert.match(log, /IAOlá! Posso ajudar\?Encaminhamento simulado10:01/);
    assert.equal(dom.byId('simulationNotice').textContent, 'Falha temporária');
    assert.equal(dom.byId('simulationRetry').hidden, false);
    assert.ok(dom.byId('simulationAttachment').querySelector('audio'));
    assert.equal(dom.byId<HTMLButtonElement>('simulationSend').disabled, false);
    assert.equal(dom.byId('simulationForm').hasAttribute('aria-label'), false);
    dom.byId('simulationRetry').click();
    dom.byId('simulationReset').click();
    assert.deepEqual(dom.calls, [['onRetry'], ['onReset']]);
  } finally {
    dom.cleanup();
  }
});

test('Gravação troca o microfone por concluir e trava o envio', () => {
  const dom = panel({ rule: 'wa', ready: true, editable: true, recording: 'recording' });
  try {
    const mic = dom.byId<HTMLButtonElement>('simulationRecord');
    assert.equal(mic.getAttribute('aria-label'), 'Concluir gravação');
    assert.equal(mic.disabled, false);
    assert.equal(dom.byId<HTMLButtonElement>('simulationAttach').disabled, true);
    assert.equal(dom.byId('simulationCancelRecording').hidden, false);
  } finally {
    dom.cleanup();
  }
});

test('Simulador abre a foto com o mesmo endereço para visualizar e baixar', () => {
  const dom = preactDom();
  try {
    let closed = false;
    const actions = {} as SimulationPanelActions;
    render(
      h(SimulationPanel, {
        state: base,
        actions,
        preview: 'blob:sim-image',
        onClosePreview: () => {
          closed = true;
        },
      }),
      dom.container,
    );
    const modal = dom.container.querySelector('dialog')!;
    assert.equal(modal.open, true);
    assert.equal(modal.querySelector('img')?.getAttribute('src'), 'blob:sim-image');
    assert.equal(modal.querySelector('a[download]')?.getAttribute('href'), 'blob:sim-image');
    modal.querySelector<HTMLButtonElement>('button')!.click();
    assert.equal(closed, true);
  } finally {
    dom.cleanup();
  }
});
