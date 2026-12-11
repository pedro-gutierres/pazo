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
  creationSteps,
  currentStep,
  previousStep,
  withAnswer,
  type CreationState,
} from '../../src/client/creation/creation-steps';
import { preactDom } from '../helpers/preact-dom';

const noop: CreationScreenActions = {
  close: () => {},
  back: () => {},
  chooseNiche: () => {},
  answer: () => {},
  changeText: () => {},
  changeSchedule: () => {},
  next: () => {},
  enter: () => {},
};

function open(patch: Partial<CreationState> = {}): CreationState {
  return { ...closedCreation(), open: true, ...patch };
}

function screen(state: CreationState, actions: Partial<CreationScreenActions> = {}) {
  const dom = preactDom();
  render(h(CreationScreen, { state, actions: { ...noop, ...actions } }), dom.container);
  return dom;
}

test('mostra só os três ramos prontos no primeiro passo', () => {
  const chosen: string[] = [];
  const dom = screen(open(), { chooseNiche: (id) => chosen.push(id) });
  try {
    const cards = [...dom.container.querySelectorAll<HTMLButtonElement>('[data-creation-niche]')];
    assert.deepEqual(
      cards.map((card) => card.dataset.creationNiche),
      ['dentist', 'salon', 'aesthetics'],
    );
    assert.deepEqual(
      cards.map((card) => card.textContent),
      ['Dentista', 'Salão de beleza', 'Estética'],
    );
    cards[1]!.click();
    assert.deepEqual(chosen, ['salon']);
  } finally {
    dom.cleanup();
  }
});

test('pergunta de quais convênios some quando o dentista não atende convênio', () => {
  const without = creationSteps('dentist', { insurance: false });
  const withInsurance = creationSteps('dentist', { insurance: true });
  assert.ok(!without.includes('q:insurance_names'));
  assert.ok(withInsurance.includes('q:insurance_names'));
  assert.deepEqual(without.slice(0, 2), ['niche', 'q:insurance']);
  assert.deepEqual(without.slice(-4), ['name', 'team', 'address', 'hours']);
});

test('pergunta de sim ou não vira dois botões e devolve a resposta', () => {
  const answers: unknown[] = [];
  const state = open({ niche: 'dentist', step: 1 });
  assert.equal(currentStep(state), 'q:insurance');
  const dom = screen(state, { answer: (value) => answers.push(value) });
  try {
    assert.equal(
      dom.document.getElementById('businessCreationTitle')!.textContent,
      'Você atende convênio?',
    );
    const buttons = [
      ...dom.container.querySelectorAll<HTMLButtonElement>('[data-creation-answer]'),
    ];
    assert.deepEqual(
      buttons.map((b) => b.textContent),
      ['Sim', 'Não'],
    );
    buttons[1]!.click();
    assert.deepEqual(answers, [false]);
  } finally {
    dom.cleanup();
  }
});

test('voltar mantém a resposta anterior', () => {
  let state = open({ niche: 'dentist', step: 1 });
  state = withAnswer(state, 'insurance', true);
  assert.equal(currentStep(state), 'q:insurance_names');
  state = previousStep(state);
  assert.equal(currentStep(state), 'q:insurance');
  assert.equal(state.answers.insurance, true);
});

test('envia ramo, respostas, nome, equipe, endereço e horários ao terminar', () => {
  const state = open({
    niche: 'salon',
    answers: { sells_products: true, deposit: false },
    name: '  Studio Bela ',
    team: 'team',
    address: 'Rua A, 1',
  });
  const payload = creationPayload(state);
  assert.equal(payload.niche, 'salon');
  assert.deepEqual(payload.answers, { sells_products: true, deposit: false });
  assert.equal(payload.name, 'Studio Bela');
  assert.equal(payload.team_structure, 'team');
  assert.equal(payload.address, 'Rua A, 1');
  assert.equal(payload.schedule_days.length, 7);
});

test('erro do servidor aparece em frase humana, sem código', () => {
  const dom = screen(
    open({
      niche: 'salon',
      step: creationSteps('salon', {}).indexOf('name'),
      name: 'Studio',
      error: 'Não consegui continuar agora. Tente de novo em instantes.',
    }),
  );
  try {
    const error = dom.document.getElementById('businessCreationError')!;
    assert.equal(error.getAttribute('role'), 'alert');
    assert.doesNotMatch(error.textContent!, /\d{3}|error|erro interno/i);
  } finally {
    dom.cleanup();
  }
});

test('no fim, Começar leva para o negócio criado', () => {
  let entered = 0;
  const dom = screen(open({ done: { name: 'Studio Bela', slug: 'ws_x' } }), {
    enter: () => entered++,
  });
  try {
    assert.match(dom.document.getElementById('businessCreationTitle')!.textContent!, /Studio Bela/);
    assert.equal(dom.container.querySelector('[data-creation-back]'), null);
    dom.document.getElementById('businessCreationEnter')!.click();
    assert.equal(entered, 1);
  } finally {
    dom.cleanup();
  }
});
