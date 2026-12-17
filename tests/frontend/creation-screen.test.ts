import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  CreationScreen,
  type CreationScreenActions,
} from '../../src/client/creation/creation-screen';
import {
  closedCreation,
  creationPayload,
  currentStep,
  withNiche,
  type CreationState,
} from '../../src/client/creation/creation-steps';
import { preactDom } from '../helpers/preact-dom';

const noop: CreationScreenActions = {
  close: () => {},
  back: () => {},
  changeNiche: () => {},
  chooseNiche: () => {},
  changeName: () => {},
  openPlan: () => {},
  next: () => {},
};

function open(patch: Partial<CreationState> = {}): CreationState {
  return { ...closedCreation(), open: true, ...patch };
}

function screen(state: CreationState, actions: Partial<CreationScreenActions> = {}) {
  const dom = preactDom();
  render(h(CreationScreen, { state, actions: { ...noop, ...actions } }), dom.container);
  return dom;
}

test('Primeiro passo mostra só o nome dos oito nichos, sem conversa sobre plano ou cobrança', () => {
  const chosen: string[] = [];
  const dom = screen(open(), {
    chooseNiche: (id) => chosen.push(id),
  });
  try {
    const cards = [...dom.container.querySelectorAll<HTMLButtonElement>('[data-creation-niche]')];
    assert.deepEqual(
      cards.map((card) => card.dataset.creationNiche),
      [
        'dentist',
        'salon',
        'aesthetics',
        'restaurant',
        'clothing_store',
        'online_sales',
        'phone_repair',
        'real_estate',
      ],
    );
    assert.equal(cards[1]!.textContent, 'Salão de beleza');
    cards[1]!.click();
    assert.deepEqual(chosen, ['salon']);

    assert.doesNotMatch(dom.container.textContent!, /cobrança|plano|cliente precisa/i);
  } finally {
    dom.cleanup();
  }
});

test('Criação tem apenas nicho e nome, conserva nome ao trocar e gera novo requestId', () => {
  assert.equal(currentStep(open()), 'niche');
  assert.equal(currentStep(withNiche(open(), 'salon')), 'name');
  const s1 = open({ name: 'Studio Bela', niche: 'salon', step: 1 });
  assert.equal(currentStep(s1), 'name');
  const originalRequestId = s1.requestId;

  // Voltar e escolher outro nicho conserva o nome e gera novo requestId
  const s2 = withNiche({ ...s1, step: 0 }, 'aesthetics');
  assert.equal(s2.name, 'Studio Bela');
  assert.equal(s2.niche, 'aesthetics');
  assert.notEqual(s2.requestId, originalRequestId);
});

test('Corpo final estrito { niche, name, requestId } sem campos extras', () => {
  const state = open({
    niche: 'salon',
    name: '  Studio Bela ',
  });
  const payload = creationPayload(state);
  assert.deepEqual(Object.keys(payload).sort(), ['name', 'niche', 'requestId']);
  assert.equal(payload.niche, 'salon');
  assert.equal(payload.name, 'Studio Bela');
  assert.match(payload.requestId, /^[0-9a-f-]{36}$/i);
});

test('Passo do nome exibe resumo do nicho, botão Alterar, erro humano e botão Criar negócio', () => {
  let changed = 0;
  const dom = screen(
    open({
      niche: 'salon',
      step: 1,
      name: 'Studio Bela',
      error: 'Não consegui continuar agora. Tente de novo em instantes.',
    }),
    { changeNiche: () => changed++ },
  );
  try {
    assert.equal(
      dom.document.getElementById('businessCreationTitle')!.textContent,
      'Que nome seus clientes conhecem?',
    );
    assert.match(
      dom.document.getElementById('businessCreationSummary')!.textContent!,
      /Salão de beleza/,
    );
    dom.document.getElementById('btnChangeCreationNiche')!.click();
    assert.equal(changed, 1);

    const submitBtn = dom.document.getElementById('businessCreationNext')!;
    assert.equal(submitBtn.textContent, 'Criar negócio');
    const error = dom.document.getElementById('businessCreationError')!;
    assert.equal(error.getAttribute('role'), 'alert');
    assert.doesNotMatch(error.textContent!, /\d{3}|error|erro interno/i);
  } finally {
    dom.cleanup();
  }
});
