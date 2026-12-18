import assert from 'node:assert/strict';
import test from 'node:test';
import { h, render } from 'preact';
import {
  QuotesScreen,
  type QuotesScreenActions,
  type QuotesScreenState,
} from '../../src/client/verticals/quotes/quotes-screen';
import type { QuoteActionInput, QuoteRecord } from '../../src/shared/quotes-contract';
import { preactDom } from '../helpers/preact-dom';

function sampleQuote(overrides: Partial<QuoteRecord> = {}): QuoteRecord {
  return {
    id: 'q-1',
    quote_number: 7,
    status: 'waiting',
    channel: 'whatsapp',
    conversation_id: 'conv-1',
    customer_name: 'Marina Souza',
    service_name: 'Tatuagem',
    catalog_item_id: 'tattoo',
    answers: [
      { question: 'Em que parte do corpo?', answer: 'Antebraço' },
      { question: 'Qual o tamanho?', answer: '15 cm' },
    ],
    summary: 'Leão realista no antebraço.',
    note: null,
    options: [],
    valid_until: null,
    agreed_date: null,
    chosen_option_id: null,
    approved_cents: null,
    deposit_cents: null,
    payment_status: 'none',
    decline_reason: null,
    media: [{ message_id: 41, media_type: 'image' }],
    sent_at: null,
    follow_up_sent_at: null,
    created_at: '2026-12-08 12:00:00',
    updated_at: '2026-12-08 12:00:00',
    proof: null,
    ...overrides,
  };
}

function state(overrides: Partial<QuotesScreenState> = {}): QuotesScreenState {
  return {
    loading: false,
    error: '',
    quotes: [],
    total: 0,
    filter: 'active',
    busyQuoteId: null,
    copyNotice: null,
    ...overrides,
  };
}

function actions(overrides: Partial<QuotesScreenActions> = {}): QuotesScreenActions {
  return {
    onAct: async () => true,
    onConfirmPayment: () => {},
    onDecline: () => {},
    onFilter: () => {},
    onRefresh: () => {},
    onCopy: () => {},
    onDismissCopy: () => {},
    onOpenServices: () => {},
    onTestAsCustomer: () => {},
    ...overrides,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('Orçamentos: pedido esperando preço mostra as respostas e manda o valor em opções', async () => {
  const dom = preactDom();
  try {
    const root = dom.container;
    const sent: Array<[string, QuoteActionInput]> = [];
    render(
      h(QuotesScreen, {
        state: state({ quotes: [sampleQuote()], total: 1 }),
        actions: actions({
          onAct: async (id, input) => {
            sent.push([id, input]);
            return true;
          },
        }),
      }),
      root,
    );
    const card = root.querySelector('[data-quote-id="q-1"]')!;
    assert.ok(card);
    assert.equal(card.getAttribute('data-quote-status'), 'waiting');
    assert.match(card.textContent ?? '', /#7/);
    assert.match(card.textContent ?? '', /Antebraço/);
    assert.ok(card.querySelector('img[src*="msg_id=41"]'), 'a foto do cliente aparece');
    assert.equal(
      root.querySelector('[data-quotes-column="waiting"]')?.contains(card as Node),
      true,
    );

    // Valor vazio: erro humano, nada sai.
    const form = root.querySelector('[data-quote-price-form="q-1"]') as HTMLFormElement;
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    assert.match(root.textContent ?? '', /Escreva o valor com números/);
    assert.equal(sent.length, 0);

    // Duas opções com nome.
    const value = root.querySelector('[aria-label="Valor do orçamento"]') as HTMLInputElement;
    value.value = '600';
    value.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    const more = [...root.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Outra opção de preço'),
    )!;
    more.click();
    await tick();
    const fill = (label: string, text: string) => {
      const input = root.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };
    fill('Nome da opção 1', 'Preta e cinza');
    fill('Nome da opção 2', 'Colorida');
    fill('Valor da opção 2', '800,50');
    await tick();
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await tick();
    assert.deepEqual(sent, [
      [
        'q-1',
        {
          action: 'price',
          options: [
            { label: 'Preta e cinza', price_cents: 60000 },
            { label: 'Colorida', price_cents: 80050 },
          ],
          note: '',
        },
      ],
    ]);
  } finally {
    dom.cleanup();
  }
});

test('Orçamentos: aprovado com sinal informado, conferência em um toque e serviço feito', async () => {
  const dom = preactDom();
  try {
    const root = dom.container;
    const acts: QuoteActionInput[] = [];
    let confirmed: [string, boolean] | null = null;
    const approved = sampleQuote({
      status: 'approved',
      options: [{ id: 'o-2', label: 'Colorida', price_cents: 80000 }],
      chosen_option_id: 'o-2',
      approved_cents: 80000,
      deposit_cents: 24000,
      payment_status: 'informed',
      proof: { charge_id: 'ch-9', amount_cents: 24000 },
    });
    render(
      h(QuotesScreen, {
        state: state({ quotes: [approved], total: 1 }),
        actions: actions({
          onAct: async (_id, input) => {
            acts.push(input);
            return true;
          },
          onConfirmPayment: (chargeId, ok) => {
            confirmed = [chargeId, ok];
          },
        }),
      }),
      root,
    );
    assert.ok(root.querySelector('[data-quotes-column="approved"] [data-quote-id="q-1"]'));
    assert.ok(root.querySelector('[data-quote-proof="ch-9"]'));
    (root.querySelector('[data-confirm-quote-payment="ch-9"]') as HTMLButtonElement).click();
    assert.deepEqual(confirmed, ['ch-9', true]);
    (root.querySelector('[data-complete-quote="q-1"]') as HTMLButtonElement).click();
    await tick();
    assert.deepEqual(acts, [{ action: 'done' }]);
  } finally {
    dom.cleanup();
  }
});

test('Orçamentos: enviado com várias opções aprova a escolhida', async () => {
  const dom = preactDom();
  try {
    const root = dom.container;
    const acts: QuoteActionInput[] = [];
    render(
      h(QuotesScreen, {
        state: state({
          quotes: [
            sampleQuote({
              status: 'sent',
              valid_until: '2026-12-15',
              options: [
                { id: 'o-1', label: 'Preta e cinza', price_cents: 60000 },
                { id: 'o-2', label: 'Colorida', price_cents: 80000 },
              ],
            }),
          ],
          total: 1,
        }),
        actions: actions({
          onAct: async (_id, input) => {
            acts.push(input);
            return true;
          },
        }),
      }),
      root,
    );
    assert.match(root.textContent ?? '', /Vale até 15\/12/);
    const select = root.querySelector(
      '[aria-label="Opção que o cliente aprovou"]',
    ) as HTMLSelectElement;
    select.value = 'o-2';
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    await tick();
    (root.querySelector('[data-approve-quote="q-1"]') as HTMLButtonElement).click();
    await tick();
    assert.deepEqual(acts, [{ action: 'approve', option_id: 'o-2' }]);
  } finally {
    dom.cleanup();
  }
});

test('Orçamentos: aviso para copiar quando não chegou, lista parcial e tela vazia', () => {
  const dom = preactDom();
  try {
    const root = dom.container;
    let copied = '';
    render(
      h(QuotesScreen, {
        state: state({
          quotes: [sampleQuote()],
          total: 340,
          copyNotice: { quoteNumber: 7, reason: 'window_closed', message: 'Oi, Marina! …' },
        }),
        actions: actions({
          onCopy: (text) => {
            copied = text;
          },
        }),
      }),
      root,
    );
    const notice = root.querySelector('#quoteCopyNotice')!;
    assert.match(notice.textContent ?? '', /mais de 24 horas/);
    [...notice.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Copiar orçamento'))!
      .click();
    assert.equal(copied, 'Oi, Marina! …');
    assert.match(root.querySelector('[data-partial-list]')?.textContent ?? '', /1 de 340/);

    render(h(QuotesScreen, { state: state(), actions: actions() }), root);
    assert.match(root.textContent ?? '', /Os pedidos de orçamento aparecem aqui/);
    assert.equal(root.querySelector('[data-partial-list]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Quem só acompanha vê os orçamentos, sem dar preço nem responder pelo cliente', () => {
  const { document, cleanup } = preactDom();
  try {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const option = { id: 'o1', label: 'Tatuagem', price_cents: 90000 };
    render(
      h(QuotesScreen, {
        state: state({
          viewOnly: true,
          quotes: [
            sampleQuote(),
            sampleQuote({ id: 'q-2', status: 'sent', options: [option] as any }),
            sampleQuote({ id: 'q-3', status: 'approved', options: [option] as any }),
          ],
          total: 3,
        }),
        actions: actions(),
      }),
      root,
    );
    assert.match(root.textContent!, /Marina Souza/);
    assert.equal(root.querySelector('form, input, textarea'), null);
    assert.equal(root.querySelector('[data-approve-quote], [data-complete-quote]'), null);
    assert.doesNotMatch(root.textContent!, /Mudar valor|Serviço feito|Cliente aprovou/);
  } finally {
    cleanup();
  }
});

test('Orçamento aberto pelo Início recebe o foco entre os outros', async () => {
  const dom = preactDom();
  try {
    const quotes = [sampleQuote(), sampleQuote({ id: 'q-2', quote_number: 8 })];
    render(
      h(QuotesScreen, {
        state: state({ quotes, total: 2, openQuoteId: 'q-2' }),
        actions: actions(),
      }),
      dom.container,
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(dom.document.activeElement?.getAttribute('data-quote-id'), 'q-2');
  } finally {
    dom.cleanup();
  }
});
