import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  CrmScreen,
  type CrmScreenActions,
  type CrmScreenState,
} from '../../src/client/crm/crm-screen';
import { type Card, purchaseHistory, type Stage } from '../../src/client/crm/crm-shared';
import { OpportunityForm } from '../../src/client/crm/opportunity-form';
import { PipelineBoard, type PipelineBoardState } from '../../src/client/crm/pipeline-board';
import { StageManager } from '../../src/client/crm/pipeline-forms';
import { PaymentClaimsPanel } from '../../src/client/crm/payment-claims-panel';
import { preactDom } from '../helpers/preact-dom';
import { isVisible } from '../helpers/visibility';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const stages: Stage[] = [
  {
    id: 'novo',
    name: 'Novo',
    kind: 'open',
    color: '#64748b',
    is_default_initial: 1,
    is_system_booking: 0,
    is_system_qualifying: 0,
  },
  {
    id: 'ganho',
    name: 'Ganho',
    kind: 'won',
    color: '#22c55e',
    is_default_initial: 0,
    is_system_booking: 0,
    is_system_qualifying: 0,
  },
  {
    id: 'perdido',
    name: 'Perdido',
    kind: 'lost',
    color: '#ef4444',
    is_default_initial: 0,
    is_system_booking: 0,
    is_system_qualifying: 0,
  },
];

const card = (patch: Partial<Card> = {}): Card => ({
  id: 'c1',
  channel: 'whatsapp',
  contact_name: 'Ana',
  stage_id: 'novo',
  stage_kind: 'open',
  deal_value_cents: 15000,
  sale_count: 0,
  sales_total_cents: 0,
  lost_reason: null,
  lost_notes: null,
  tags: [{ name: 'Botox', applied_by: 'ai' }],
  display_value_cents: 15000,
  attribution_source: 'meta_ctwa',
  ...patch,
});

function board(state: Partial<PipelineBoardState>) {
  const dom = preactDom();
  const calls: unknown[][] = [];
  render(
    h(PipelineBoard, {
      state: {
        mode: 'kanban',
        stages,
        cards: [card()],
        totals: [{ stage_id: 'novo', count: 1, value_cents: 15000 }],
        pageSize: 50,
        page: 1,
        stagePages: new Map(),
        ...state,
      },
      actions: {
        onEdit: (item, target) => calls.push(['edit', item.id, target]),
        onOpenChat: (item) => calls.push(['chat', item.id]),
        onPage: (page) => calls.push(['page', page]),
        onStagePage: (stage, page) => calls.push(['stagePage', stage, page]),
      },
    }),
    dom.container,
  );
  return { dom, calls };
}

test('Kanban mostra uma coluna por estágio com o total e o cartão da oportunidade', () => {
  const { dom, calls } = board({});
  try {
    const columns = dom.container.querySelectorAll('section');
    assert.equal(columns.length, 3);
    assert.match(columns[0].textContent!, /Novo1 · R\$\s150,00/);
    assert.match(columns[1].textContent!, /Nenhum contato nesta etapa/);
    const item = dom.container.querySelector('[data-crm-card="c1"]')!;
    assert.match(item.textContent!, /AnaWhatsApp/);
    assert.match(item.textContent!, /Anúncio Meta/);
    assert.match(item.textContent!, /Botox · IA/);
    assert.equal(item.getAttribute('draggable'), 'true');
    for (const button of item.querySelectorAll('button')) button.click();
    assert.deepEqual(calls, [
      ['edit', 'c1', undefined],
      ['chat', 'c1'],
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Lista mostra o estágio, os totais e pagina as oportunidades', () => {
  const { dom, calls } = board({
    mode: 'list',
    pageSize: 1,
    totals: [{ stage_id: 'novo', count: 3, value_cents: 15000 }],
  });
  try {
    assert.match(dom.container.textContent!, /Novo · R\$\s150,00/);
    const item = dom.container.querySelector('[data-crm-card="c1"]')!;
    assert.notEqual(item.getAttribute('draggable'), 'true');
    const [previous, next] = [...dom.container.querySelectorAll('button')].filter((button) =>
      /Anterior|Próxima/.test(button.textContent!),
    );
    assert.equal(previous.disabled, true);
    next.click();
    assert.deepEqual(calls, [['page', 2]]);
  } finally {
    dom.cleanup();
  }
});

test('Lista vazia avisa que não há oportunidades', () => {
  const { dom } = board({ mode: 'list', cards: [], totals: [] });
  try {
    assert.match(dom.container.textContent!, /Nenhuma oportunidade encontrada\./);
  } finally {
    dom.cleanup();
  }
});

test('Formulário da oportunidade troca os campos pelo tipo do estágio e envia a venda', async () => {
  const dom = preactDom();
  const saved: unknown[][] = [];
  (globalThis as Record<string, unknown>).crypto ??= { randomUUID: () => 'key-1' };
  try {
    render(
      h(OpportunityForm, {
        card: card(),
        stages,
        reasons: ['Preço'],
        destination: 'ganho',
        onSave: async (body, key) => {
          saved.push([body, typeof key]);
        },
      }),
      dom.container,
    );
    const field = (label: string) =>
      [...dom.container.querySelectorAll<HTMLElement>('[hidden], div')].find(
        (item) => item.querySelector('label')?.textContent === label,
      )!;
    assert.equal(field('Valor estimado em R$').hidden, true);
    const record = dom.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    record.click();
    await tick();
    assert.equal(field('Valor da venda em R$').hidden, false);
    const sale = dom.container.querySelector<HTMLInputElement>('input[min="0.01"]')!;
    sale.value = '200';
    sale.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
    await tick();
    dom.container
      .querySelector('form')!
      .dispatchEvent(new (globalThis as any).window.Event('submit', { cancelable: true }));
    await tick();
    assert.deepEqual(saved, [
      [{ stage_id: 'ganho', tags: ['Botox'], record_sale: true, sale_value: 200 }, 'string'],
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Gerenciar estágios reordena, remove e pede o destino do estágio removido', async () => {
  const dom = preactDom();
  const saved: unknown[] = [];
  try {
    render(
      h(StageManager, {
        stages,
        onSave: async (draft, targets) => {
          saved.push(
            draft.map((stage) => stage.id),
            targets,
          );
        },
      }),
      dom.container,
    );
    const buttons = (text: string) =>
      [...dom.container.querySelectorAll<HTMLButtonElement>('button')].filter(
        (button) => button.textContent === text,
      );
    assert.equal(buttons('Subir')[0].disabled, true);
    buttons('Descer')[0].click();
    await tick();
    assert.deepEqual(
      [...dom.container.querySelectorAll<HTMLInputElement>('input[maxlength="70"]')].map(
        (input) => input.value,
      ),
      ['Ganho', 'Novo', 'Perdido'],
    );
    buttons('Remover')[2].click();
    await tick();
    assert.match(dom.container.textContent!, /Destino de Perdido/);
    dom.container
      .querySelector('form')!
      .dispatchEvent(new (globalThis as any).window.Event('submit', { cancelable: true }));
    await tick();
    assert.deepEqual(saved, [['ganho', 'novo'], {}]);
  } finally {
    dom.cleanup();
  }
});

test('Pagamentos informados pedem a conferência com o preço do catálogo e somem quando não há nenhum', async () => {
  const dom = preactDom();
  const calls: unknown[] = [];
  const claim = {
    id: 'c1',
    conversation_id: 'conv',
    channel: 'whatsapp',
    contact_name: 'Carlos',
    external_contact_id: '5511',
    product_name: 'Guia Digital',
    value_cents: 2900,
    created_at: '2026-12-03 10:00:00',
  };
  try {
    render(
      h(PaymentClaimsPanel, {
        claims: [claim, { ...claim, id: 'c2', contact_name: null, value_cents: null }],
        onResolve: (item, confirm, value) => calls.push([item.id, confirm, value]),
      }),
      dom.container,
    );
    assert.match(dom.container.textContent!, /Pagamentos informados \(2\).*Carlos · Guia Digital/);
    assert.equal(
      dom.container.querySelector<HTMLInputElement>('#paymentClaimValuec1')!.value,
      '29,00',
    );
    assert.match(dom.container.textContent!, /5511 · Guia Digital/);
    const button = (id: string, action: string) =>
      dom.container.querySelector<HTMLElement>(
        `[data-payment-claim-id="${id}"] [data-claim-action="${action}"]`,
      )!;
    button('c1', 'confirm').click();
    button('c2', 'confirm').click();
    button('c2', 'reject').click();
    assert.deepEqual(calls, [
      ['c1', true, 29],
      ['c2', false, undefined],
    ]);
    await tick();
    assert.equal(
      dom.container.querySelector('#paymentClaimValuec2')!.getAttribute('aria-invalid'),
      'true',
    );
    render(h(PaymentClaimsPanel, { claims: [], onResolve() {} }), dom.container);
    assert.equal(dom.container.textContent, '');
  } finally {
    dom.cleanup();
  }
});

test('Pagamentos informados contam o total pendente e avisam quando mostram só os mais antigos', () => {
  const dom = preactDom();
  const claim = {
    id: 'c1',
    conversation_id: 'conv',
    channel: 'whatsapp',
    contact_name: 'Carlos',
    external_contact_id: '5511',
    product_name: 'Guia Digital',
    value_cents: 2900,
    created_at: '2026-12-03 10:00:00',
  };
  try {
    render(h(PaymentClaimsPanel, { claims: [claim], total: 101, onResolve() {} }), dom.container);
    assert.match(dom.container.textContent!, /Pagamentos informados \(101\)/);
    assert.equal(
      dom.container.querySelector('[data-partial-list]')?.textContent,
      'Mostrando 1 de 101. Os próximos aparecem conforme você resolve.',
    );
    render(h(PaymentClaimsPanel, { claims: [claim], total: 1, onResolve() {} }), dom.container);
    assert.equal(dom.container.querySelector('[data-partial-list]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Histórico de compras anteriores aparece só para quem já comprou em outro ciclo', () => {
  assert.equal(purchaseHistory({ previous_sale_count: 0, previous_sales_cents: 0 }), '');
  assert.equal(purchaseHistory({}), '');
  assert.match(
    purchaseHistory({ previous_sale_count: 2, previous_sales_cents: 16000 }),
    /^Já comprou 2× · R\$\s?160,00$/,
  );
});

test('CrmScreen controla filtros, modos de exibição, permissões e janelas modais', () => {
  const dom = preactDom();
  const events: unknown[][] = [];
  const actions: CrmScreenActions = {
    onMode: (mode) => events.push(['mode', mode]),
    onFilterChange: (patch) => events.push(['filter', patch]),
    onFilterSubmit: () => events.push(['submit']),
    onEdit: (item) => events.push(['edit', item.id]),
    onOpenChat: (item) => events.push(['chat', item.id]),
    onPage: (next) => events.push(['page', next]),
    onStagePage: (stageId, next) => events.push(['stagePage', stageId, next]),
    onManageStages: () => events.push(['stages']),
    onManageLoss: () => events.push(['loss']),
    onCloseDialog: () => events.push(['close']),
    onSaveOpportunity: async () => {},
    onSaveStages: async () => {},
    onSaveLossReasons: async () => {},
  };
  const baseState: CrmScreenState = {
    mode: 'kanban',
    page: 1,
    stagePages: new Map(),
    filters: { search: '', tag: '', source: '', from: '', to: '' },
    tracking: true,
    canManage: false,
    status: '',
    pipeline: {
      stages,
      revision: 'r1',
      lost_reasons: ['Preço'],
      cards: [card()],
      tags: [{ id: 't1', name: 'Botox' }],
      totals: [{ stage_id: 'novo', count: 1, value_cents: 15000 }],
      page_size: 50,
    },
    dialog: null,
  };
  try {
    render(h(CrmScreen, { state: baseState, actions }), dom.container);
    assert.equal(isVisible(dom.container.querySelector('#crmManageStages')), false);
    assert.equal(dom.container.querySelector('#crmKanban')!.getAttribute('aria-pressed'), 'true');
    dom.container.querySelector<HTMLButtonElement>('#crmList')!.click();
    const search = dom.container.querySelector<HTMLInputElement>('#crm-filter-search')!;
    search.value = 'Ana';
    search.dispatchEvent(new (globalThis as any).window.Event('input'));
    dom.container
      .querySelector<HTMLFormElement>('#crmFilters')!
      .dispatchEvent(new (globalThis as any).window.Event('submit', { cancelable: true }));

    render(
      h(CrmScreen, {
        state: {
          ...baseState,
          canManage: true,
          dialog: { seq: 1, kind: 'loss', title: 'Motivos de perda', reasons: ['Preço'] },
        },
        actions,
      }),
      dom.container,
    );
    assert.equal(isVisible(dom.container.querySelector('#crmManageStages')), true);
    const dialog = dom.container.querySelector<HTMLDialogElement>('#crmDialog')!;
    assert.equal(dialog.open, true);
    assert.equal(dom.container.querySelector('#crmDialogTitle')!.textContent, 'Motivos de perda');
    dom.container.querySelector<HTMLButtonElement>('#crmDialogClose')!.click();
    assert.deepEqual(events, [
      ['mode', 'list'],
      ['filter', { search: 'Ana' }],
      ['submit'],
      ['close'],
    ]);
  } finally {
    dom.cleanup();
  }
});
