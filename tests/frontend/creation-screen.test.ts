import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  CreationScreen,
  type CreationLimit,
  type CreationScreenActions,
} from '../../src/client/creation/creation-screen';
import {
  closedCreation,
  creationPayload,
  withNiche,
  type CreationState,
} from '../../src/client/creation/creation-state';
import { preactDom } from '../helpers/preact-dom';

const noop: CreationScreenActions = {
  close: () => {},
  chooseNiche: () => {},
  changeName: () => {},
  openPlan: () => {},
  create: () => {},
};

function open(patch: Partial<CreationState> = {}): CreationState {
  return { ...closedCreation(), open: true, ...patch };
}

function screen(
  state: CreationState,
  actions: Partial<CreationScreenActions> = {},
  limit: CreationLimit | null = null,
) {
  const dom = preactDom();
  render(h(CreationScreen, { state, limit, actions: { ...noop, ...actions } }), dom.container);
  return dom;
}

test('A tela abre só com os oito nichos, sem nome nem conversa sobre plano ou cobrança', () => {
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
    assert.equal(dom.document.getElementById('businessCreationName'), null);

    assert.doesNotMatch(dom.container.textContent!, /cobrança|plano|cliente precisa/i);
  } finally {
    dom.cleanup();
  }
});

test('Trocar de nicho conserva o nome e gera novo requestId; repetir o mesmo não', () => {
  const salon = withNiche(open({ name: 'Studio Bela' }), 'salon');
  assert.equal(withNiche(salon, 'salon').requestId, salon.requestId);
  const aesthetics = withNiche(salon, 'aesthetics');
  assert.equal(aesthetics.name, 'Studio Bela');
  assert.equal(aesthetics.niche, 'aesthetics');
  assert.notEqual(aesthetics.requestId, salon.requestId);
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

test('Com o nicho escolhido, o nome aparece na mesma tela, com o cursor no campo', () => {
  let created = 0;
  const actions = { ...noop, create: () => created++ };
  const dom = screen(open(), actions);
  const chosen = open({
    niche: 'salon',
    name: 'Studio Bela',
    error: 'Não consegui continuar agora. Tente de novo em instantes.',
  });
  try {
    render(h(CreationScreen, { state: chosen, limit: null, actions }), dom.container);
    const niches = [...dom.container.querySelectorAll<HTMLElement>('[data-creation-niche]')];
    assert.equal(niches.length, 8);
    assert.deepEqual(
      niches
        .filter((niche) => niche.getAttribute('aria-pressed') === 'true')
        .map((niche) => niche.dataset.creationNiche),
      ['salon'],
    );
    const name = dom.document.getElementById('businessCreationName') as HTMLInputElement;
    assert.equal(name.value, 'Studio Bela');
    assert.equal(dom.document.activeElement?.id, name.id);

    const submit = dom.document.getElementById('businessCreationSubmit') as HTMLButtonElement;
    assert.equal(submit.textContent, 'Criar negócio');
    submit.click();
    assert.equal(created, 1);
    const error = dom.document.getElementById('businessCreationError')!;
    assert.equal(error.getAttribute('role'), 'alert');
    assert.doesNotMatch(error.textContent!, /\d{3}|error|erro interno/i);
  } finally {
    dom.cleanup();
  }
});

test('Sem nome, ainda não dá para criar', () => {
  const dom = screen(open({ niche: 'salon', name: ' a ' }));
  try {
    const submit = dom.document.getElementById('businessCreationSubmit') as HTMLButtonElement;
    assert.equal(submit.disabled, true);
  } finally {
    dom.cleanup();
  }
});

test('No limite do plano, a tela avisa antes de perguntar qualquer coisa', () => {
  const dom = screen(open(), {}, { workspaces: 2, planUrl: '/ana/plano' });
  try {
    assert.equal(dom.container.querySelector('[data-creation-niche]'), null);
    assert.equal(
      dom.document.getElementById('businessCreationTitle')!.textContent,
      'Seu plano tem 2 negócios',
    );
    const plan = dom.container.querySelector('#businessCreationLimit a')!;
    assert.equal(plan.textContent, 'Ver planos');
    assert.equal(plan.getAttribute('href'), '/ana/plano');
  } finally {
    dom.cleanup();
  }
});
