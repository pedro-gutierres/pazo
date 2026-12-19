import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { h, render } from 'preact';
import type { WorkspaceHome } from '../../src/app/workspace/workspace-home-contract';
import { SetupPanel } from '../../src/client/home/home-setup';
import {
  newDraft,
  nextPlace,
  type SetupDraft,
  setupContext,
  stepInput,
  stepReady,
  stepSummary,
  typedPrice,
} from '../../src/client/home/setup-draft';
import { setupSteps } from '../../src/shared/setup-steps';
import { preactDom } from '../helpers/preact-dom';

function dentist(done: string[] = []): WorkspaceHome {
  return {
    preset_id: 'agenda_services',
    niche_template: 'dentist',
    moment: 'setup',
    today: '2026-12-18',
    needs: [],
    opportunity: null,
    day: null,
    charts: [],
    setup: {
      steps: setupSteps('agenda_services', 'dentist').map(({ id }) => ({
        id,
        done: done.includes(id),
      })),
      channels: { choice: 'whatsapp', whatsapp: null, instagram: null },
      offers: [],
      suggestions: [{ key: 'dentist:limpeza', name: 'Limpeza', price: '' }],
      fulfillment: '',
      people: null,
      hours: null,
      delivery: null,
      answers: {},
      deposit: null,
      lead_questions: [],
    },
  };
}

test('A ordem: o que foi deixado para depois só volta se a IA precisar dele', () => {
  const context = setupContext(dentist(['channels']));
  assert.equal(nextPlace(context, []), 'offers');
  assert.equal(nextPlace(context, ['offers'], 'offers'), 'schedule');
  const last = setupContext(dentist(['channels', 'schedule']));
  assert.equal(nextPlace(last, ['offers', 'common'], 'common'), 'offers');
  const enough = setupContext(dentist(['channels', 'offers', 'schedule']));
  assert.equal(nextPlace(enough, ['common'], 'common'), 'end');
});

test('Preço digitado de qualquer jeito vira o valor certo', () => {
  assert.equal(typedPrice('R$ 1.200,50'), '1200,50');
  assert.equal(typedPrice('1.200'), '1200');
  assert.equal(typedPrice('19.90'), '19.90');
});

test('Horários: libera com a equipe e os dias, e o resumo cabe no bloco', () => {
  const home = dentist();
  const context = setupContext(home);
  const step = context.steps.find((entry) => entry.id === 'schedule')!;
  const draft = newDraft(context);
  assert.equal(stepReady(step, draft, context), false);
  const more: SetupDraft = { ...draft, team: 'more', others: 'Dra. Ana e Dr. Caio' };
  assert.equal(stepReady(step, more, context), true);
  assert.deepEqual(stepInput(step, more, context), {
    kind: 'schedule',
    others: ['Dra. Ana', 'Dr. Caio'],
    hours: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
  });
  home.setup!.hours = { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:30' };
  assert.equal(stepSummary(step, setupContext(home)), 'Seg a sex, 9h às 18h30');
});

function panel(t: TestContext, home: WorkspaceHome, at: string) {
  const dom = preactDom();
  t.after(() => {
    render(null, dom.container);
    dom.cleanup();
  });
  const events: unknown[] = [];
  let draft = newDraft(setupContext(home));
  const draw = () =>
    render(
      h(SetupPanel, {
        home,
        state: {
          at,
          draft,
          saving: false,
          error: '',
          channels: {
            whatsapp: {
              connectLabel: 'Conectar WhatsApp',
              connectDisabled: false,
              busy: false,
              notice: '',
              connected: false,
              pending: false,
            },
            instagram: {
              connectDisabled: false,
              busy: false,
              notice: '',
              logins: ['facebook', 'instagram'],
            },
          },
        },
        actions: {
          onGo: (place) => events.push(['go', place]),
          onDraft: (change) => {
            draft = { ...draft, ...change };
            draw();
          },
          onSave: async () => events.push('save') > 0,
          onNext: () => events.push('next'),
          onSkip: () => events.push('skip'),
          onStart: () => events.push('start'),
          onChoice: (choice) => events.push(['choice', choice]),
          onConnectWhatsApp: () => events.push('whatsapp'),
          onConnectInstagram: (login) => events.push(['instagram', login]),
        },
      }),
      dom.container,
    );
  draw();
  const find = <T extends HTMLElement>(selector: string) => {
    const found = dom.container.querySelector<T>(selector);
    assert.ok(found, selector);
    return found;
  };
  return { ...dom, events, find };
}

test('Canais: só aparece o botão do canal escolhido, e continuar espera a conexão', (t) => {
  const view = panel(t, dentist(), 'channels');
  assert.equal(view.container.querySelectorAll('[data-setup-connect]').length, 1);
  view.find('[data-setup-connect="whatsapp"]').click();
  view.find('[data-setup-choice="both"]').click();
  view.find('[data-setup-skip]').click();
  assert.equal(view.find<HTMLButtonElement>('[data-setup-next]').disabled, true);
  assert.deepEqual(view.events, ['whatsapp', ['choice', 'both'], 'skip']);
});

test('Tratamentos: tocar na sugestão já basta, e continuar grava antes de seguir', async (t) => {
  const view = panel(t, dentist(['channels']), 'offers');
  assert.equal(view.find<HTMLButtonElement>('[data-setup-next]').disabled, true);
  view.find('[data-setup-suggestion="dentist:limpeza"]').click();
  assert.equal(view.find<HTMLInputElement>('input[name="offer-price"]').placeholder, 'A combinar');
  view.find('[data-setup-next]').click();
  for (let wait = 0; view.events.length < 2 && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(view.events, ['save', 'next']);
});

test('O fim diz onde a IA vai responder e liga', (t) => {
  const view = panel(t, dentist(['channels', 'offers', 'schedule', 'common']), 'end');
  assert.match(view.container.textContent!, /Tudo pronto.*quem chamar no WhatsApp\./);
  view.find('[data-setup-start]').click();
  assert.deepEqual(view.events, ['start']);
});
