import test from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import {
  CatalogScreen,
  type CatalogEditorState,
  type CatalogScreenActions,
  type CatalogScreenRefs,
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
  deposit: 0,
  professionals: [{ id: 1, name: 'Ana', checked: true }],
  agenda: true,
  pricingHelp: 'Ajuda',
  error: '',
  writing: false,
  ...patch,
});

const services = { label: 'Serviços', singular: 'serviço', plural: 'serviços' };
const products = { label: 'Produtos', singular: 'produto', plural: 'produtos' };
const menu = { label: 'Cardápio', singular: 'item', plural: 'itens' };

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
        state: {
          form: 'product',
          vocabulary: products,
          status: '',
          rows: [],
          returnVisible: false,
          ...next,
        },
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

test('Lista mostra o estado de uso com as palavras da página, sem abas entre páginas', () => {
  const dom = screen({
    form: 'service',
    vocabulary: services,
    rows: [
      { id: 'a', name: 'Avaliação', details: ['35 min', 'Gratuito'], usage: 'ready' },
      { id: 'b', name: 'Revisão', details: ['25 min', 'USD 75,00'], usage: 'pending' },
    ],
  });
  try {
    assert.equal(dom.byId('catalogHeading').textContent, 'Serviços');
    assert.equal(dom.byId('createProduct'), null);
    assert.equal(dom.byId('createService').textContent, 'Cadastrar serviço');
    assert.equal(dom.byId('catalogTabs'), null);
    assert.equal(dom.container.querySelector('[data-catalog-section]'), null);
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
  const dom = screen({ form: 'service', vocabulary: services, editor: editor() });
  try {
    assert.equal(dom.byId('catalogDirectory').hidden, true);
    assert.equal(dom.named<HTMLInputElement>('price').required, true);
    assert.equal(dom.named<HTMLSelectElement>('deposit_percent').disabled, false);
    assert.equal(dom.named<HTMLTextAreaElement>('payment_instructions').disabled, true);
    const price = dom.named<HTMLInputElement>('price');
    price.value = '99';
    dom.draw({
      form: 'service',
      vocabulary: services,
      editor: editor({ deposit: 30 }),
    });
    assert.equal(dom.named<HTMLTextAreaElement>('payment_instructions').disabled, false);
    assert.equal(dom.named<HTMLInputElement>('price').value, '99');
    dom.draw({
      form: 'service',
      vocabulary: services,
      editor: editor({ pricing: 'free', deposit: 30 }),
    });
    assert.equal(dom.named<HTMLInputElement>('price').disabled, true);
    assert.equal(dom.named<HTMLSelectElement>('deposit_percent').disabled, true);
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

test('Serviço pergunta depois de quantos dias chamar o cliente de volta', () => {
  const dom = screen({
    form: 'service',
    vocabulary: services,
    editor: editor({ values: { return_after_days: '180' } }),
  });
  try {
    const field = dom.named<HTMLInputElement>('return_after_days');
    assert.equal(field.value, '180');
    assert.equal(field.required, false);
    assert.match(dom.container.textContent ?? '', /Chamar de volta depois de quantos dias\?/);
  } finally {
    dom.cleanup();
  }
});

test('Campos numéricos recusam letras e voltam ao último valor válido', () => {
  const dom = screen({ form: 'service', vocabulary: services, editor: editor() });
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

test('Referências do Catálogo expõem formulário, botões, linhas e profissionais sem buscas no DOM', () => {
  const dom = preactDom();
  const calls: string[] = [];
  const actions: CatalogScreenActions = {
    onCreate: () => calls.push('create'),
    onOpen: (id) => calls.push(`open:${id}`),
    onDelete: (id) => calls.push(`delete:${id}`),
    onReturn: () => calls.push('return'),
    onCancel: () => calls.push('cancel'),
    onSubmit: () => calls.push('submit'),
    onDirty: () => calls.push('dirty'),
    onProductType: () => calls.push('productType'),
    onCustomDelivery: () => calls.push('customDelivery'),
    onNoCheckout: () => calls.push('noCheckout'),
    onPricing: () => calls.push('pricing'),
    onDeposit: () => calls.push('deposit'),
    onPriceType: () => calls.push('priceType'),
    onCreateProfessional: () => calls.push('createProfessional'),
  };
  const refs: CatalogScreenRefs = {
    form: null,
    editorHeading: null,
    error: null,
    saveButton: null,
    create: null,
    rowButtons: new Map(),
    professionalInputs: new Map(),
  };
  try {
    render(
      h(CatalogScreen, {
        state: {
          form: 'service',
          vocabulary: services,
          status: '',
          rows: [{ id: 's1', name: 'Consulta', details: ['30 min', 'R$ 100,00'], usage: 'ready' }],
          returnVisible: true,
          editor: editor({
            professionals: [
              { id: 1, name: 'Ana', checked: true },
              { id: 2, name: 'Bruno', checked: false },
            ],
            error: 'Informe o nome.',
          }),
        },
        actions,
        refs,
      }),
      dom.container,
    );
    assert.equal(refs.form?.id, 'catalogForm');
    assert.equal(refs.editorHeading?.id, 'catalogEditorHeading');
    assert.equal(refs.error?.id, 'catalogError');
    assert.equal(refs.saveButton?.id, 'saveCatalogItem');
    assert.equal(refs.create?.id, 'createService');
    assert.equal(refs.rowButtons.get('s1')?.dataset.catalogId, 's1');
    assert.equal(refs.professionalInputs.get(1)?.checked, true);
    assert.equal(refs.professionalInputs.get(2)?.checked, false);
    dom.document.getElementById('catalogReturn')!.click();
    dom.document.getElementById('catalogCreateProfessional')!.click();
    dom.document.getElementById('cancelCatalogEdit')!.click();
    refs.form!.dispatchEvent(
      new dom.window.Event('submit', { cancelable: true }) as unknown as Event,
    );
    assert.deepEqual(calls, ['return', 'createProfessional', 'cancel', 'submit']);
  } finally {
    dom.cleanup();
  }
});

test('Catálogo vazio oferece Foto do catálogo e Adicionar manualmente, e revisão de foto seleciona itens', () => {
  const dom = screen({
    form: 'service',
    vocabulary: { label: 'Imóveis', singular: 'imóvel', plural: 'imóveis' },
    rows: [],
  });
  try {
    assert.equal(dom.byId('catalogHeading').textContent, 'Imóveis');
    assert.ok(dom.byId('catalogEmptyState'));
    assert.ok(dom.byId('catalogImportPhotoBtn'));
    dom.byId('catalogCreateManual').click();
    assert.deepEqual(dom.calls, [['onCreate']]);

    dom.draw({
      form: 'service',
      vocabulary: services,
      rows: [],
      photoImport: {
        loading: false,
        saving: false,
        error: '',
        drafts: [
          {
            name: 'Corte',
            description: '',
            category: 'Cabelo',
            price_cents: 4500,
            duration_minutes: 30,
            selected: true,
          },
          {
            name: 'Barba',
            description: '',
            category: '',
            price_cents: 3500,
            duration_minutes: 20,
            selected: false,
          },
        ],
      },
    });
    assert.equal(dom.byId('catalogEmptyState'), null);
    assert.ok(dom.byId('catalogPhotoReview'));
    assert.match(dom.byId('catalogPhotoReviewHeading').textContent!, /1 de 2/);
    dom.byId('catalogConfirmPhotoImport').click();
    dom.byId('catalogCancelPhotoImport').click();
    assert.ok(dom.calls.some(([name]) => name === 'onConfirmPhotoImport'));
    assert.ok(dom.calls.some(([name]) => name === 'onCancelPhotoImport'));
  } finally {
    dom.cleanup();
  }
});

test('Produto onde a venda fecha pelo link não oferece a opção sem link', () => {
  const dom = screen({
    form: 'product',
    requiresCheckoutLink: true,
    editor: editor({ kind: 'product', title: 'Curso', requiresCheckoutLink: true }),
  });
  try {
    assert.equal(dom.named('no_checkout_url'), null);
    assert.equal(dom.named<HTMLInputElement>('checkout_url').disabled, false);
    dom.draw({ form: 'product', editor: editor({ kind: 'product', title: 'Guia' }) });
    assert.ok(dom.named('no_checkout_url'));
  } finally {
    dom.cleanup();
  }
});

test('Cardápio tem os campos dele: seção e preço fixo ou pelas opções, sem link nem duração', () => {
  const dom = screen({
    form: 'order_item',
    vocabulary: menu,
    rows: [{ id: 'p1', name: 'Pizza grande', details: ['Pelas opções', 'Pizzas'], usage: 'ready' }],
  });
  try {
    assert.equal(dom.byId('catalogHeading').textContent, 'Cardápio');
    assert.equal(dom.byId('createProduct').textContent, 'Cadastrar item');
    assert.deepEqual(
      Array.from(dom.byId('catalogRows').querySelectorAll('tr')[0].children, (c) => c.textContent),
      ['Pizza grande', 'Pelas opções', 'Pizzas', ''],
    );
    dom.draw({
      form: 'order_item',
      vocabulary: menu,
      editor: editor({ kind: 'order_item', title: 'Cadastrar item', priceType: 'fixed' }),
    });
    for (const name of ['checkout_url', 'no_checkout_url', 'fulfillment', 'duration', 'modality'])
      assert.equal(dom.named(name), null, name);
    assert.equal(dom.named('currency'), null);
    assert.ok(dom.named('category'));
    assert.equal(dom.named<HTMLInputElement>('price').required, true);
    dom.draw({
      form: 'order_item',
      vocabulary: menu,
      editor: editor({ session: 2, kind: 'order_item', title: 'Pizza', priceType: 'by_option' }),
    });
    assert.equal(dom.named<HTMLInputElement>('price').disabled, true);
    assert.equal(dom.named<HTMLSelectElement>('price_type').value, 'by_option');
  } finally {
    dom.cleanup();
  }
});

test('T10: prévia do sinal atualiza ao trocar o preço e avisa ao mudar para gratuito', async () => {
  const dom = screen({
    form: 'service',
    vocabulary: services,
    editor: editor({ values: { currency: 'BRL', pricing: 'paid', price: '100,00' }, deposit: 30 }),
  });
  try {
    assert.match(dom.byId('catalogServiceDepositPreview').textContent!, /R\$ 30,00/);
    const price = dom.named<HTMLInputElement>('price');
    await act(() => {
      price.value = '120,00';
      price.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.match(dom.byId('catalogServiceDepositPreview').textContent!, /R\$ 36,00/);
    assert.doesNotMatch(dom.byId('catalogServiceDepositPreview').textContent!, /R\$ 30,00/);

    await act(() => {
      dom.draw({
        form: 'service',
        vocabulary: services,
        editor: editor({ pricing: 'free', deposit: 30 }),
      });
    });
    assert.equal(dom.byId('catalogServiceDepositPreview'), null);
    assert.match(
      dom.byId('catalogServiceDepositClearedNotice').textContent!,
      /sinal anterior será removido/i,
    );
  } finally {
    await act(() => {
      render(null, dom.container);
    });
    dom.cleanup();
  }
});
