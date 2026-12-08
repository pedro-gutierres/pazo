import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import type { WorkspaceHome } from '../../src/app/workspace-home-contract';
import {
  HomeScreen,
  type HomeScreenActions,
  type HomeScreenState,
} from '../../src/client/home/home-screen';
import { preactDom } from '../helpers/preact-dom';

function sample(overrides: Partial<WorkspaceHome> = {}): WorkspaceHome {
  return {
    preset_id: 'agenda_services',
    niche_template: 'barbershop',
    live: false,
    journey: [
      { id: 'hours', done: true, tab: 'agenda' },
      { id: 'offers', done: false, tab: 'servicos' },
      { id: 'test', done: false, tab: 'atendimento' },
      { id: 'connect', done: false, tab: 'conexoes/whatsapp' },
    ],
    pending: [],
    numbers: [
      { id: 'appointments_today', value: 3 },
      { id: 'confirmed_today', value: 1 },
      { id: 'new_contacts', value: 0 },
    ],
    can_rebuild: false,
    growth: [],
    product_requests: 0,
    ...overrides,
  };
}

function draw(
  container: Element,
  state: Partial<HomeScreenState>,
  events: string[][] = [],
): string[][] {
  const actions: HomeScreenActions = {
    onOpen: (tab) => events.push(['open', tab]),
    onRebuild: () => events.push(['rebuild']),
    onGrow: (presetId) => events.push(['grow', presetId]),
    onRetry: () => events.push(['retry']),
  };
  render(
    h(HomeScreen, {
      state: { home: null, loading: false, error: '', shortcuts: [], growing: false, ...state },
      actions,
    }),
    container,
  );
  return events;
}

test('Início antes da IA atender: jornada do modelo, próximo passo em destaque e botão direto', () => {
  const dom = preactDom();
  try {
    const events = draw(dom.container, {
      home: sample({
        can_rebuild: true,
        growth: ['agenda_services_products'],
        product_requests: 3,
      }),
    });
    const root = dom.container;
    assert.match(
      root.querySelector('[data-home-growth]')!.textContent!,
      /3 clientes quiseram comprar produtos/,
    );
    assert.equal(
      root.querySelector('#homeJourneyTitle')!.textContent,
      'Falta pouco para a IA atender',
    );
    assert.equal(root.querySelector('[data-home-progress]')!.textContent, '1 de 4');
    const hours = root.querySelector('[data-home-step="hours"]')!;
    assert.equal(hours.getAttribute('data-done'), 'true');
    assert.equal(hours.querySelector('button'), null, 'passo feito não tem botão');
    const offers = root.querySelector('[data-home-step="offers"]')!;
    assert.match(offers.textContent!, /O que você vende\?/);
    assert.match(offers.textContent!, /Abrir Serviços/);
    offers.querySelector<HTMLButtonElement>('button')!.click();
    root.querySelector<HTMLButtonElement>('[data-home-step="connect"] button')!.click();
    assert.match(root.textContent!, /Conecte seu WhatsApp/);
    // Antes de atender não há números do dia.
    assert.equal(root.querySelector('[data-home-numbers]'), null);
    root.querySelector<HTMLButtonElement>('#btnHomeGrowProducts')!.click();
    root.querySelector<HTMLButtonElement>('#btnHomeRebuild')!.click();
    assert.deepEqual(events, [
      ['open', 'servicos'],
      ['open', 'conexoes/whatsapp'],
      ['grow', 'agenda_services_products'],
      ['rebuild'],
    ]);
    assert.doesNotMatch(root.textContent!, /modelo|vertical|módulo|configurar|workspace/i);
  } finally {
    dom.cleanup();
  }
});

test('Início com a IA atendendo: pendências que existem, números do dia e atalhos', () => {
  const dom = preactDom();
  try {
    const events = draw(dom.container, {
      home: sample({
        preset_id: 'quotes_services',
        niche_template: 'tattoo',
        live: true,
        journey: [],
        pending: [
          { id: 'pix_to_check', count: 2, tab: 'orcamentos' },
          { id: 'channel_down', count: 1, tab: 'conexoes/instagram' },
          { id: 'stalled_quotes', count: 1, tab: 'orcamentos' },
        ],
        numbers: [
          { id: 'quotes_waiting', value: 1 },
          { id: 'quotes_sent', value: 2 },
          { id: 'quotes_approved_month', value: 1 },
          { id: 'quotes_approved_month_value', value: 45000 },
        ],
      }),
      shortcuts: [
        { tab: 'orcamentos', label: 'Orçamentos' },
        { tab: 'servicos', label: 'Serviços' },
      ],
    });
    const root = dom.container;
    assert.equal(root.querySelector('[data-home-journey]'), null);
    const pending = [...root.querySelectorAll('[data-home-pending-item]')].map(
      (item) => item.textContent,
    );
    assert.deepEqual(pending, [
      '2 Pix para conferirConferir',
      'O Instagram desconectouReconectar',
      '1 orçamento enviado ficou sem respostaVer orçamentos',
    ]);
    assert.match(
      root.querySelector('[data-home-number="quotes_approved_month_value"]')!.textContent!,
      /R\$\s*450,00/,
    );
    assert.match(
      root.querySelector('[data-home-number="quotes_sent"]')!.textContent!,
      /2\s*enviados sem resposta/,
    );
    root
      .querySelector<HTMLButtonElement>('[data-home-pending-item="channel_down"] button')!
      .click();
    root.querySelector<HTMLButtonElement>('[data-home-shortcut="servicos"]')!.click();
    assert.deepEqual(events, [
      ['open', 'conexoes/instagram'],
      ['open', 'servicos'],
    ]);
    assert.equal(root.querySelector('#btnHomeRebuild'), null);
    assert.equal(root.querySelector('[data-home-growth]'), null);
    // Pode crescer, mas nenhum cliente pediu produto: o convite fica só na página Serviços.
    draw(dom.container, { home: sample({ growth: ['agenda_services_products'] }) });
    assert.equal(dom.container.querySelector('[data-home-growth]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Início sem dados: carregando e, no erro, um jeito de tentar de novo', () => {
  const dom = preactDom();
  try {
    draw(dom.container, { loading: true });
    assert.match(dom.container.textContent!, /Carregando/);
    const events = draw(dom.container, { error: 'Sem conexão agora.' });
    assert.match(dom.container.querySelector('[role="alert"]')!.textContent!, /Sem conexão/);
    dom.container.querySelector<HTMLButtonElement>('button')!.click();
    assert.deepEqual(events, [['retry']]);
  } finally {
    dom.cleanup();
  }
});
