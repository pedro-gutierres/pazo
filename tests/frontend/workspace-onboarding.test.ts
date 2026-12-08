import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { CreationScreen } from '../../src/client/creation/creation-screen';
import type { CreationState } from '../../src/client/creation/creation-flow';
import { BusinessToolsSection } from '../../src/client/business/business-tools-section';
import { preactDom } from '../helpers/preact-dom';

const baseState: CreationState = {
  open: true,
  mode: 'create',
  slug: '',
  turns: [],
  question: { text: 'Com o que você trabalha?', options: [] },
  draft: '',
  asked: 0,
  max: 0,
  pending: false,
  error: '',
  planUrl: '',
  out: null,
  done: null,
};

function drawCreation(
  dom: ReturnType<typeof preactDom>,
  state: CreationState,
  events: unknown[][],
) {
  render(
    h(CreationScreen, {
      state,
      close: () => events.push(['close']),
      back: () => events.push(['back']),
      restart: () => events.push(['restart']),
      changeDraft: (draft) => events.push(['draft', draft]),
      answer: (text) => events.push(['answer', text]),
      enter: () => events.push(['enter']),
    }),
    dom.container,
  );
}

test('Criação: uma pergunta por tela, com opções rápidas, resposta livre e Voltar', () => {
  const dom = preactDom();
  try {
    const events: unknown[][] = [];
    drawCreation(dom, baseState, events);
    const doc = dom.document;
    assert.equal(
      doc.getElementById('businessCreationTitle')!.textContent,
      'Com o que você trabalha?',
    );
    // A primeira pergunta não tem Voltar nem opções, e não fala de modelo ou tipo.
    assert.equal(doc.querySelector('[data-creation-back]'), null);
    assert.equal(doc.querySelector('[data-creation-options]'), null);
    assert.doesNotMatch(doc.body.textContent!, /modelo|vertical|preset|módulo/i);
    assert.equal((doc.getElementById('businessCreationNext') as HTMLButtonElement).disabled, true);

    drawCreation(
      dom,
      {
        ...baseState,
        turns: [{ question: 'Com o que você trabalha?', answer: 'Barbearia' }],
        question: {
          text: 'Você vende pomada ou outro produto?',
          options: ['Sim', 'Não'],
        },
        draft: 'só serviço',
        asked: 1,
        max: 6,
      },
      events,
    );
    assert.match(doc.body.textContent!, /1 de até 6/);
    const option = [...doc.querySelectorAll<HTMLButtonElement>('[data-creation-options] button')];
    assert.deepEqual(
      option.map((button) => button.textContent),
      ['Sim', 'Não'],
    );
    option[1]!.click();
    doc.querySelector<HTMLButtonElement>('[data-creation-back]')!.click();
    doc
      .getElementById('businessCreationForm')!
      .dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    assert.deepEqual(events, [['answer', 'Não'], ['back'], ['answer', 'só serviço']]);
  } finally {
    dom.cleanup();
  }
});

test('Criação: fora do alvo explica com respeito e o fim leva para o negócio', () => {
  const dom = preactDom();
  try {
    const events: unknown[][] = [];
    drawCreation(dom, { ...baseState, out: 'closes_elsewhere' }, events);
    const out = dom.document.querySelector('[data-creation-out="closes_elsewhere"]')!;
    assert.match(out.textContent!, /fecham em outro lugar/);
    dom.document.querySelector<HTMLButtonElement>('[data-creation-restart]')!.click();

    drawCreation(
      dom,
      { ...baseState, done: { name: 'Barbearia Navalha', slug: 'ws_abc', team: false } },
      events,
    );
    assert.equal(
      dom.document.getElementById('businessCreationTitle')!.textContent,
      'Pronto. Agora é deixar Barbearia Navalha no ponto.',
    );
    dom.document.getElementById('businessCreationEnter')!.click();
    assert.deepEqual(events, [['restart'], ['enter']]);
  } finally {
    dom.cleanup();
  }
});

test('Mais ferramentas liga/desliga ferramentas, não troca o tipo do negócio e expõe Zona de perigo', async () => {
  const dom = preactDom();
  try {
    const calls: unknown[][] = [];
    render(
      h(BusinessToolsSection, {
        addons: ['crm'],
        busy: false,
        onToggleAddon: (addon, enabled) => calls.push(['addon', addon, enabled]),
        onOpenAttendance: () => calls.push(['attendance']),
        onOpenConnections: () => calls.push(['connections']),
      }),
      dom.container,
    );

    assert.ok(dom.document.querySelector('[data-tool-card="crm"]'));
    assert.ok(dom.document.querySelector('[data-tool-card="followup"]'));
    assert.ok(dom.document.querySelector('[data-tool-card="tracking"]'));

    dom.document.getElementById('btnToggleTool-followup')!.click();
    dom.document.getElementById('btnToggleTool-crm')!.click();

    // O tipo é escolhido na criação e não muda depois.
    assert.equal(dom.document.getElementById('btnChangeBusinessVertical'), null);

    dom.document.getElementById('btnDangerPauseAi')!.click();
    dom.document.getElementById('btnDangerConnections')!.click();

    assert.deepEqual(calls, [
      ['addon', 'followup', true],
      ['addon', 'crm', false],
      ['attendance'],
      ['connections'],
    ]);
  } finally {
    dom.cleanup();
  }
});
