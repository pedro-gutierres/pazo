import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import {
  CatalogScreen,
  type CatalogEditorState,
  type CatalogScreenActions,
  type CatalogScreenState,
} from '../../src/client/catalog/catalog-screen';
import { preactDom } from '../helpers/preact-dom';

const editor = (patch: Partial<CatalogEditorState> = {}): CatalogEditorState => ({
  session: 1,
  kind: 'service',
  title: 'Cadastrar serviço',
  values: { currency: 'BRL', pricing: 'paid' },
  paymentMethods: [],
  productType: 'physical',
  customDelivery: false,
  noCheckout: false,
  pricing: 'paid',
  advance: false,
  professionals: [{ id: 1, name: 'Ana', checked: true }],
  agenda: true,
  pricingHelp: 'Ajuda',
  error: '',
  writing: false,
  ...patch,
});

function screen(state: Partial<CatalogScreenState>) {
  const dom = preactDom();
  const calls: unknown[][] = [];
  const actions = new Proxy({} as CatalogScreenActions, {
    get:
      (_, name) =>
      (...args: unknown[]) =>
        calls.push([name, ...args.filter((arg) => typeof arg !== 'object')]),
  });
  const draw = (next: Partial<CatalogScreenState>) =>
    render(
      h(CatalogScreen, {
        state: { section: 'product', status: '', rows: [], returnVisible: false, ...next },
        actions,
      }),
      dom.container,
    );
  draw(state);
  const byId = <T extends HTMLElement>(id: string) =>
    dom.document.getElementById(id) as unknown as T;
  const named = <T extends Element>(name: string) =>
    dom.container.querySelector(`[name="${name}"]`) as unknown as T;
  return { ...dom, calls, byId, named, draw };
}

test('Lista mostra o estado de uso e marca a aba da seção', () => {
  const dom = screen({
    section: 'service',
    rows: [
      { id: 'a', name: 'Avaliação', details: ['35 min', 'Gratuito'], usage: 'ready' },
      { id: 'b', name: 'Revisão', details: ['25 min', 'USD 75,00'], usage: 'pending' },
    ],
  });
  try {
    assert.equal(dom.byId('catalogHeading').textContent, 'Serviços cadastrados');
    assert.equal(dom.byId('createProduct').hidden, true);
    assert.equal(dom.byId('createService').hidden, false);
    const current = dom.container.querySelector('[aria-current="page"]')!;
    assert.equal(current.getAttribute('data-catalog-section'), 'service');
    const rows = dom.byId('catalogRows').querySelectorAll('tr');
    assert.deepEqual(
      Array.from(rows[0].children, (cell) => cell.textContent),
      ['Avaliação', '35 min', 'Gratuito', ''],
    );
    assert.match(rows[1].textContent!, /Informações incompletas/);
    rows[1].querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    rows[1].querySelector<HTMLButtonElement>('[data-catalog-delete]')!.click();
    assert.deepEqual(dom.calls, [
      ['onOpen', 'b'],
      ['onDelete', 'b'],
    ]);
    assert.equal(dom.byId('catalogEditor').hidden, true);
  } finally {
    dom.cleanup();
  }
});

test('Serviço pago mostra o preço obrigatório e o pagamento antecipado só quando marcado', () => {
  const dom = screen({ section: 'service', editor: editor() });
  try {
    assert.equal(dom.byId('catalogTabs').hidden, true);
    assert.equal(dom.byId('catalogDirectory').hidden, true);
    assert.equal(dom.named<HTMLInputElement>('price').required, true);
    assert.equal(dom.named<HTMLSelectElement>('advance_payment').disabled, false);
    assert.equal(dom.named<HTMLTextAreaElement>('payment_instructions').disabled, true);
    const price = dom.named<HTMLInputElement>('price');
    price.value = '99';
    dom.draw({ section: 'service', editor: editor({ advance: true }) });
    assert.equal(dom.named<HTMLTextAreaElement>('payment_instructions').disabled, false);
    assert.equal(dom.named<HTMLInputElement>('price').value, '99');
    dom.draw({ section: 'service', editor: editor({ pricing: 'free', advance: true }) });
    assert.equal(dom.named<HTMLInputElement>('price').disabled, true);
    assert.equal(dom.named<HTMLSelectElement>('advance_payment').disabled, true);
    assert.equal(dom.named<HTMLTextAreaElement>('payment_instructions').disabled, true);
    assert.match(dom.byId('catalogEditor').textContent!, /Profissionais que atendem.*Ana/s);
  } finally {
    dom.cleanup();
  }
});

test('Produto sem link pede as instruções de pagamento e troca o texto pelo tipo', () => {
  const dom = screen({ editor: editor({ kind: 'product', title: 'Guia' }) });
  try {
    const label = dom.container.querySelector('label[for="catalog-product-fulfillment"]')!;
    const fulfillment = dom.named<HTMLTextAreaElement>('fulfillment');
    assert.equal(label.textContent, 'Condição de entrega deste produto');
    assert.equal(fulfillment.disabled, true);
    dom.byId<HTMLInputElement>('catalog-product-custom-delivery').click();
    assert.ok(dom.calls.some(([name, checked]) => name === 'onCustomDelivery' && checked === true));
    dom.draw({ editor: editor({ kind: 'product', title: 'Guia', customDelivery: true }) });
    assert.equal(fulfillment.disabled, false);
    const instructions = dom.named<HTMLTextAreaElement>('payment_instructions');
    assert.equal((instructions.parentElement as HTMLElement).hidden, true);
    dom.draw({ editor: editor({ kind: 'product', productType: 'digital', noCheckout: true }) });
    assert.equal(label.textContent, 'Como o cliente recebe o acesso');
    assert.equal(dom.byId('catalog-product-custom-delivery'), null);
    assert.equal(fulfillment.disabled, false);
    assert.equal(dom.named<HTMLInputElement>('checkout_url').disabled, true);
    assert.equal((instructions.parentElement as HTMLElement).hidden, false);
    assert.equal(dom.container.querySelector('[name="duration"]'), null);
  } finally {
    dom.cleanup();
  }
});

test('Campos numéricos recusam letras e voltam ao último valor válido', () => {
  const dom = screen({ section: 'service', editor: editor() });
  try {
    const duration = dom.named<HTMLInputElement>('duration');
    const typed = new dom.window.InputEvent('beforeinput', { data: 'a', cancelable: true });
    assert.equal(duration.dispatchEvent(typed), false);
    duration.value = '45';
    duration.dispatchEvent(new dom.window.Event('input'));
    duration.value = '45x';
    duration.dispatchEvent(new dom.window.Event('input'));
    assert.equal(duration.value, '45');
  } finally {
    dom.cleanup();
  }
});
