import test from 'node:test';
import assert from 'node:assert/strict';
import { dom, watchToasts, workspaceAccess } from '../helpers/panel-dom';
import { inboxHtml } from '../../src/views/inbox';
import { panelModule } from '../helpers/panel-scripts';
import { isVisible } from '../helpers/visibility';

test('Catálogo separa produtos e serviços e cadastra somente os campos do tipo', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const items: any[] = [
      {
        id: 'avaliacao',
        kind: 'service',
        vertical: 'agenda',
        name: 'Avaliação',
        duration: '35 min',
        pricing: 'free',
        eligible: true,
        pending: [],
        professional_ids: [1],
      },
      {
        id: 'consulta',
        kind: 'service',
        vertical: 'agenda',
        name: 'Consulta',
        duration: '50 min',
        pricing: 'paid',
        price: '125.50',
        currency: 'EUR',
        eligible: false,
        pending: [],
        professional_ids: [1],
      },
      {
        id: 'revisao',
        kind: 'service',
        vertical: 'agenda',
        name: 'Revisão',
        duration: '25 min',
        pricing: 'paid',
        price: '75',
        currency: 'USD',
        category: 'Consultoria',
        eligible: false,
        pending: ['Profissionais'],
        professional_ids: [],
      },
    ];
    const professionals = [{ id: 1, name: 'Ana' }];
    let submitted: any;
    let writes = 0;
    const notifications: Array<[string, string?]> = [];
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess({
      preset_id: 'agenda_services_products',
      modules: { agenda: true },
    });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    watchToasts(window, (message, color) => notifications.push([message, color]));
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
      if (init?.method === 'DELETE') {
        if (path === '/api/catalog/revisao') {
          assert.deepEqual(JSON.parse(String(init.body)), { revision: 'primeira' });
          items.splice(
            items.findIndex((item) => item.id === 'revisao'),
            1,
          );
          return window.Response.json({ items, professionals, revision: 'servico-excluido' });
        }
        assert.match(path, /^\/api\/catalog\/produto-/);
        assert.deepEqual(JSON.parse(String(init.body)), { revision: 'segunda' });
        const id = path.split('/').at(-1);
        items.splice(
          items.findIndex((item) => item.id === id),
          1,
        );
        return window.Response.json({ items, professionals, revision: 'terceira' });
      }
      assert.equal(path, '/api/catalog');
      if (init?.method === 'POST') {
        writes++;
        submitted = JSON.parse(String(init.body));
        const pending = [
          ...(!submitted.price ? ['Preço'] : []),
          ...(submitted.no_checkout_url
            ? submitted.payment_instructions
              ? []
              : ['Como funciona o pagamento desse produto']
            : submitted.checkout_url
              ? []
              : ['Link de pagamento']),
        ];
        const item = {
          ...submitted,
          vertical: submitted.page === 'services' ? 'agenda' : 'store',
          id: 'produto-' + items.length,
          eligible: !pending.length,
          pending,
          professional_ids: [],
        };
        items.push(item);
        return window.Response.json({ items, item, professionals, revision: 'segunda' });
      }
      return window.Response.json({ items, professionals, revision: 'primeira' });
    }) as any;
    panelModule(window, 'core/router').selectNavigationTab('servicos');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(
      Array.from(
        field('catalogTable').querySelectorAll('thead th'),
        (heading) => heading.textContent,
      ),
      ['Nome', 'Duração', 'Preço', 'No atendimento'],
    );
    const serviceRows = field('catalogRows').querySelectorAll('tr');
    assert.deepEqual(
      Array.from(serviceRows[0].children, (cell) => cell.textContent?.trim()),
      ['Avaliação', '35 min', 'Gratuito', ''],
    );
    assert.ok(serviceRows[0].querySelector('[aria-label="Pronto para o atendimento"]'));
    assert.match(serviceRows[1].textContent!, /€ 125,50/);
    assert.ok(serviceRows[1].querySelector('[aria-label="Fora do atendimento"]'));
    assert.ok(serviceRows[2].querySelector('[data-catalog-usage="pending"]'));
    assert.match(serviceRows[2].textContent!, /Informações incompletas/);
    serviceRows[2].querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    const serviceForm = field('catalogForm');
    assert.equal(serviceForm.querySelector<HTMLInputElement>('[name="price"]')!.value, '75');
    assert.equal(serviceForm.querySelector<HTMLSelectElement>('[name="currency"]')!.value, 'USD');
    click('cancelCatalogEdit');
    const removeService = field('catalogRows').querySelector<HTMLButtonElement>(
      '[data-catalog-delete="revisao"]',
    )!;
    assert.equal(removeService.getAttribute('aria-label'), 'Excluir Revisão');
    removeService.click();
    const serviceConfirmation = field('pazoConfirmDialog') as HTMLDialogElement;
    assert.match(serviceConfirmation.textContent!, /Excluir serviço\?.*“Revisão” sai da lista/s);
    serviceConfirmation.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(field('catalogRows').textContent!.includes('Revisão'));
    removeService.click();
    serviceConfirmation.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(!field('catalogRows').textContent!.includes('Revisão'));
    assert.deepEqual(notifications.pop(), ['Tirei “Revisão” da lista.', undefined]);
    click('createService');
    assert.match(field('catalogEditor').textContent!, /Profissionais que atendem.*Ana/s);
    const duration = serviceForm.querySelector<HTMLInputElement>('[name="duration"]')!;
    assert.equal(duration.type, 'text');
    assert.equal(duration.inputMode, 'numeric');
    assert.equal(duration.required, true);
    const modality = serviceForm.querySelector<HTMLSelectElement>('[name="modality"]')!;
    assert.equal(modality.required, true);
    modality.value = 'presencial';
    assert.equal(
      duration.dispatchEvent(new window.InputEvent('beforeinput', { data: 'a', cancelable: true })),
      false,
    );
    assert.equal(field('catalogForm').querySelector('[name="checkout_url"]'), null);
    assert.equal(field('catalogForm').querySelector('[name="no_checkout_url"]'), null);
    assert.equal(serviceForm.querySelector('[name="category"]'), null);
    const serviceHelp = Array.from(
      serviceForm.querySelectorAll<HTMLButtonElement>('[data-pazo-help-hover]'),
    );
    assert.deepEqual(
      serviceHelp.map((help) => help.previousElementSibling?.textContent),
      ['Nome', 'Descrição', 'Condição de pagamento'],
    );
    assert.equal(serviceHelp[2].textContent, 'i');
    serviceHelp[2].dispatchEvent(
      new window.PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }),
    );
    assert.match(
      document.querySelector('[role="tooltip"]')!.textContent!,
      /serviço gratuito.*presencial ou online/s,
    );
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const servicePricing = serviceForm.querySelector<HTMLSelectElement>('[name="pricing"]')!;
    const servicePrice = serviceForm.querySelector<HTMLInputElement>('[name="price"]')!;
    const serviceCurrency = serviceForm.querySelector<HTMLSelectElement>('[name="currency"]')!;
    assert.equal(serviceCurrency.value, 'BRL');
    assert.deepEqual(
      Array.from(serviceCurrency.options, (option) => option.value),
      ['BRL', 'USD', 'EUR'],
    );
    servicePricing.value = 'paid';
    servicePricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(servicePrice.required, true);
    assert.equal(
      servicePrice.dispatchEvent(
        new window.InputEvent('beforeinput', { data: 'R$', cancelable: true }),
      ),
      false,
    );
    servicePricing.value = 'free';
    servicePricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(servicePrice.disabled, true);
    assert.equal(serviceCurrency.disabled, true);
    panelModule(window, 'core/router').selectNavigationTab('produtos');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(
      window.document.body.dataset.view,
      'servicos',
      'A ficha alterada pede confirmação.',
    );
    click('btnPendingEditDiscard');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'produtos');
    assert.equal(
      field('catalogStatus').textContent,
      'Nada cadastrado ainda. A IA só oferece o que estiver aqui.',
    );
    click('createProduct');
    const form = field('catalogForm');
    const input = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    assert.equal(form.querySelector('[name="duration"]'), null);
    assert.equal(form.querySelector('[name="active"]'), null);
    assert.equal(form.querySelector('[name="category"]'), null);
    const helps = Array.from(form.querySelectorAll<HTMLButtonElement>('[data-pazo-help-hover]'));
    assert.deepEqual(
      helps.map((help) => help.previousElementSibling?.textContent),
      ['Nome', 'Descrição', 'Este produto tem uma condição de entrega diferente'],
    );
    for (const help of helps) assert.equal(help.type, 'button');
    // Produto físico segue a entrega das Configurações: o campo próprio fica escondido e fora do envio.
    const fulfillment = input('fulfillment');
    const customDelivery = field('catalog-product-custom-delivery') as HTMLInputElement;
    assert.equal(customDelivery.checked, false);
    assert.equal(fulfillment.disabled, true);
    assert.ok(fulfillment.closest('[hidden]'));
    const fulfillmentHelp = helps[2];
    const tooltip = () => document.querySelector<HTMLElement>('[role="tooltip"]');
    const pointer = (target: EventTarget, type: string, pointerType = 'mouse') =>
      target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerType }));

    window.innerWidth = 288;
    pointer(fulfillmentHelp, 'pointerover');
    assert.match(tooltip()!.textContent!, /só retirada, prazo maior ou frete próprio/);
    assert.equal(fulfillmentHelp.getAttribute('aria-describedby'), tooltip()!.id);
    assert.equal(tooltip()!.style.width, '264px');
    assert.equal(tooltip()!.style.left, '12px');
    pointer(fulfillmentHelp, 'pointerout');
    pointer(tooltip()!, 'pointerover');
    await window.happyDOM.whenAsyncComplete();
    assert.ok(tooltip());
    pointer(tooltip()!, 'pointerout');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(tooltip(), null);

    pointer(fulfillmentHelp, 'pointerover', 'touch');
    assert.equal(tooltip(), null);
    fulfillmentHelp.click();
    assert.ok(tooltip());
    pointer(input('name'), 'pointerdown', 'touch');
    assert.equal(tooltip(), null);
    helps[0].focus();
    helps[0].click();
    assert.match(tooltip()!.textContent!, /clientes reconhecem o produto/);
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(tooltip(), null);
    assert.equal(document.activeElement, helps[0]);
    assert.equal(writes, 0);
    click('cancelCatalogEdit');
    assert.equal(
      Boolean((document.getElementById('pazoConfirmDialog') as HTMLDialogElement | null)?.open),
      false,
    );
    click('createProduct');

    const price = input('price');
    const currency = form.querySelector<HTMLSelectElement>('[name="currency"]')!;
    assert.equal(price.inputMode, 'decimal');
    assert.equal(currency.value, 'BRL');
    assert.deepEqual(
      Array.from(currency.options, (option) => option.value),
      ['BRL', 'USD', 'EUR'],
    );
    assert.equal(
      price.dispatchEvent(new window.InputEvent('beforeinput', { data: 'e', cancelable: true })),
      false,
    );
    price.value = '129,90';
    price.dispatchEvent(new window.Event('input', { bubbles: true }));
    price.value = '129,90abc';
    price.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(price.value, '129,90');
    currency.value = 'EUR';
    const pricing = window.document.querySelector<HTMLSelectElement>('select[name="pricing"]')!;
    pricing.value = 'paid';
    pricing.dispatchEvent(new window.Event('change', { bubbles: true }));
    await window.happyDOM.whenAsyncComplete();
    input('name').value = 'Álbum impresso';
    input('note').value = 'Álbum de fotos';
    // O formulário é recriado a cada abertura: a caixa é buscada de novo.
    field('catalog-product-custom-delivery').click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(input('fulfillment').disabled, false);
    assert.equal(input('fulfillment').closest('[hidden]'), null);
    input('fulfillment').value = 'Retirada na loja';
    input('checkout_url').value = 'https://example.test/album';
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 1);
    assert.equal(submitted.page, 'products');
    assert.equal(submitted.kind, 'physical');
    assert.equal(submitted.pricing, 'paid');
    assert.equal(submitted.price, '129,90');
    assert.equal(submitted.currency, 'EUR');
    assert.equal(submitted.checkout_url, 'https://example.test/album');
    assert.equal(submitted.fulfillment, 'Retirada na loja');
    assert.equal(submitted.revision, 'primeira');
    assert.equal(submitted.checked, undefined);
    assert.equal(submitted.confirm_incomplete, undefined);
    assert.deepEqual(
      Array.from(
        field('catalogTable').querySelectorAll('thead th:not([hidden])'),
        (heading) => heading.textContent,
      ),
      ['Nome', 'Preço', 'Tipo', 'No atendimento'],
    );
    const cells = Array.from(field('catalogRows').querySelectorAll('tr > *'));
    assert.deepEqual(
      cells.map((cell) => cell.textContent),
      ['Álbum impresso', '€ 129,90', 'Físico', ''],
    );
    assert.ok(
      cells[3].querySelector(
        '[data-catalog-usage="ready"][aria-label="Pronto para o atendimento"]',
      ),
    );
    assert.deepEqual(notifications.pop(), ['Salvei “Álbum impresso”.', undefined]);
    const labelSelector = 'label[for="catalog-product-fulfillment"]';
    field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    assert.equal(
      form.querySelector(labelSelector)!.textContent,
      'Condição de entrega deste produto',
    );
    assert.equal(field('catalog-product-custom-delivery').checked, true);
    assert.equal(input('fulfillment').value, 'Retirada na loja');
    assert.equal(input('fulfillment').disabled, false);
    click('cancelCatalogEdit');
    const deleteButton =
      field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-delete]')!;
    assert.match(deleteButton.getAttribute('aria-label')!, /Excluir Álbum impresso/);
    deleteButton.click();
    const deleteDialog = field('pazoConfirmDialog') as HTMLDialogElement;
    assert.equal(deleteDialog.open, true);
    deleteDialog.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.ok(field('catalogRows').textContent!.includes('Álbum impresso'));
    deleteButton.click();
    deleteDialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(
      field('catalogStatus').textContent,
      'Nada cadastrado ainda. A IA só oferece o que estiver aqui.',
    );
    assert.deepEqual(notifications.pop(), ['Tirei “Álbum impresso” da lista.', undefined]);

    click('createProduct');
    input('name').value = 'Guia digital';
    const kind = form.querySelector<HTMLSelectElement>('[name="kind"]')!;
    const access = input('fulfillment');
    const accessLabel = form.querySelector(labelSelector)!;
    kind.value = 'digital';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    // Digital sempre pede como o acesso chega; a opção de entrega diferente é só do físico.
    assert.equal(field('catalog-product-custom-delivery'), null);
    assert.equal(accessLabel.textContent, 'Como o cliente recebe o acesso');
    assert.equal(access.disabled, false);
    assert.equal(form.querySelectorAll('[name="fulfillment"]').length, 1);
    access.value = 'Por e-mail';
    const accessHelp = accessLabel.nextElementSibling as HTMLButtonElement;
    accessHelp.click();
    assert.match(tooltip()!.textContent!, /confirmação do pagamento/);
    kind.value = 'physical';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(tooltip(), null);
    assert.equal(accessLabel.textContent, 'Condição de entrega deste produto');
    assert.equal(access.disabled, true);
    assert.equal(access.value, 'Por e-mail');
    kind.value = 'digital';
    kind.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(access.disabled, false);
    const noCheckoutUrl = input('no_checkout_url');
    const checkoutUrl = input('checkout_url');
    const paymentInstructions = form.querySelector<HTMLTextAreaElement>(
      '[name="payment_instructions"]',
    )!;
    assert.equal(checkoutUrl.disabled, false);
    assert.equal(paymentInstructions.parentElement!.hidden, true);
    checkoutUrl.value = 'https://example.test/guia';
    noCheckoutUrl.click();
    assert.equal(checkoutUrl.disabled, true);
    assert.equal(paymentInstructions.disabled, false);
    assert.equal(paymentInstructions.parentElement!.hidden, false);
    assert.equal(
      paymentInstructions.parentElement!.textContent,
      'Como funciona o pagamento desse produto',
    );
    paymentInstructions.value = 'Pague por Pix após a confirmação.';
    noCheckoutUrl.click();
    assert.equal(checkoutUrl.disabled, false);
    assert.equal(checkoutUrl.value, 'https://example.test/guia');
    assert.equal(paymentInstructions.disabled, true);
    assert.equal(paymentInstructions.parentElement!.hidden, true);
    noCheckoutUrl.click();
    click('saveCatalogItem');
    const dialog = field('pazoConfirmDialog') as HTMLDialogElement;
    assert.equal(dialog.open, true);
    assert.match(dialog.textContent!, /Informações incompletas.*só vai oferecer depois/s);
    assert.equal(writes, 1);
    dialog.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 1);
    assert.equal(input('name').value, 'Guia digital');
    click('saveCatalogItem');
    dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(writes, 2);
    assert.equal(submitted.confirm_incomplete, true);
    assert.equal(submitted.no_checkout_url, true);
    assert.equal(submitted.payment_instructions, 'Pague por Pix após a confirmação.');
    assert.equal(submitted.checkout_url, undefined);
    assert.match(
      field('catalogRows').textContent!,
      /Guia digital.*Digital.*Informações incompletas/s,
    );
    assert.ok(field('catalogRows').querySelector('[data-catalog-usage="pending"]'));
    assert.deepEqual(notifications.pop(), ['Salvei “Guia digital”.', undefined]);
    field('catalogRows').querySelector<HTMLButtonElement>('[data-catalog-id]')!.click();
    assert.equal(form.querySelector(labelSelector)!.textContent, 'Como o cliente recebe o acesso');
    assert.equal(input('fulfillment').value, 'Por e-mail');
    assert.equal(input('no_checkout_url').checked, true);
    assert.equal(input('checkout_url').disabled, true);
    assert.equal(input('payment_instructions').value, 'Pague por Pix após a confirmação.');
  } finally {
    await window.happyDOM.close();
  }
});

test('Cadastro aberto dentro da regra retorna à configuração preenchida', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/rules.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    let items: any[] = [];
    let saved: any;
    const professionals = [{ id: 1, name: 'Ana', all_services: true }];
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    panelModule(window, 'core/state').currentAccess.value = {
      preset_id: 'consultive_leads',
      modules: { agenda: true },
    };
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/catalog') {
        if (init?.method === 'POST') {
          saved = JSON.parse(String(init.body));
          const item = {
            ...saved,
            id: 'consulta',
            eligible: true,
            pending: [],
            professional_ids: [1],
          };
          items = [item];
          return window.Response.json({ items, item, professionals, revision: 'dois' });
        }
        return window.Response.json({ items, professionals, revision: 'um' });
      }
      return window.Response.json({ rules: [] });
    }) as any;
    panelModule(window, 'core/router').selectNavigationTab('atendimento');
    await window.happyDOM.whenAsyncComplete();
    click('createRule');
    field('ruleObjectiveForm').querySelector<HTMLInputElement>('input[value="booking"]')!.checked =
      true;
    click('continueRuleObjective');
    const name = field('ruleConfig').querySelector<HTMLInputElement>('[name="name"]')!;
    name.value = 'Agendamento inicial';
    await window.happyDOM.whenAsyncComplete();
    field('ruleConfig').querySelector<HTMLButtonElement>('[data-catalog-new]')!.click();
    await window.happyDOM.whenAsyncComplete();
    assert.equal(window.document.body.dataset.view, 'servicos');
    const form = field('catalogForm');
    assert.equal(form.querySelector<HTMLSelectElement>('[name="pricing"]')!.value, 'paid');
    form.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Consulta inicial';
    form.querySelector<HTMLInputElement>('[name="duration"]')!.value = '30';
    form.querySelector<HTMLSelectElement>('[name="modality"]')!.value = 'presencial';
    form.querySelector<HTMLInputElement>('[name="price"]')!.value = '160,50';
    form.querySelector<HTMLSelectElement>('[name="currency"]')!.value = 'USD';
    const pricing = form.querySelector<HTMLSelectElement>('[name="pricing"]')!;
    const advance = form.querySelector<HTMLSelectElement>('[name="deposit_percent"]')!;
    const methods = form.querySelectorAll<HTMLInputElement>('[name="payment_methods"]');
    const details = form.querySelector<HTMLTextAreaElement>('[name="payment_instructions"]')!;
    const change = (select: HTMLSelectElement, value: string) => {
      select.value = value;
      select.dispatchEvent(new window.Event('change', { bubbles: true }));
    };
    assert.equal(advance.value, '0');
    assert.equal(details.disabled, true);
    change(advance, '30');
    for (const method of methods) method.checked = ['Pix', 'Boleto'].includes(method.value);
    details.value = 'Sinal de 30% antes do atendimento.';
    change(pricing, 'free');
    assert.equal(advance.disabled, true);
    assert.equal(details.disabled, true);
    change(pricing, 'paid');
    assert.equal(advance.disabled, false);
    assert.equal(details.disabled, false);
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(saved.professional_ids, [1]);
    assert.equal(saved.price, '160,50');
    assert.equal(saved.currency, 'USD');
    assert.equal(saved.deposit_percent, 30);
    assert.deepEqual(saved.payment_methods, ['Pix', 'Boleto']);
    assert.equal(saved.payment_instructions, 'Sinal de 30% antes do atendimento.');
    assert.equal(window.document.body.dataset.view, 'atendimento');
    assert.equal(name.value, 'Agendamento inicial');
    assert.match(field('ruleConfig').textContent!, /Consulta inicial/);
  } finally {
    await window.happyDOM.close();
  }
});

test('Serviços cadastra um profissional, seleciona o vínculo e preserva o formulário', async () => {
  const window = await dom(inboxHtml(undefined, 'u_test', 'test'), [
    'public/js/ui.js',
    'public/js/inbox/core.js',
    'public/js/inbox/catalog.js',
    'public/js/inbox/professionals.js',
  ]);
  try {
    const { document } = window;
    const field = (id: string) => document.getElementById(id)!;
    const click = (id: string) => (field(id) as HTMLButtonElement).click();
    const personnel = [{ id: 1, name: 'Ana', all_services: true }];
    let saveBody: any;
    let newProfessional: any;
    const notifications: Array<[string, string?]> = [];
    panelModule(window, 'core/state').currentUser.value = {
      tenantId: 'test',
      canManageWorkspace: true,
    };
    const workspace = workspaceAccess({ preset_id: 'agenda_services', modules: { agenda: true } });
    panelModule(window, 'core/state').currentAccess.value = workspace;
    watchToasts(window, (message, color) => notifications.push([message, color]));
    window.fetch = (async (path: string, init?: RequestInit) => {
      if (path === '/api/onboarding') return window.Response.json({ access: workspace });
      if (path === '/api/professionals' && init?.method === 'POST') {
        newProfessional = JSON.parse(String(init.body));
        personnel.push({
          id: 2,
          name: newProfessional.name,
          all_services: newProfessional.catalogScope.mode === 'all',
        });
        return window.Response.json({ success: true, id: 2 });
      }
      assert.equal(path, '/api/catalog');
      const revision = 'equipe-' + personnel.length;
      if (init?.method === 'POST') {
        saveBody = JSON.parse(String(init.body));
        const item = { ...saveBody, id: 'consulta', eligible: false, pending: ['Duração'] };
        return window.Response.json({
          items: [item],
          item,
          professionals: personnel,
          revision,
          agenda: true,
        });
      }
      return window.Response.json({ items: [], professionals: personnel, revision, agenda: true });
    }) as any;

    panelModule(window, 'core/router').selectNavigationTab('servicos');
    await window.happyDOM.whenAsyncComplete();
    click('createService');
    const service = field('catalogForm');
    const name = service.querySelector<HTMLInputElement>('[name="name"]')!;
    const initial = service.querySelector<HTMLInputElement>('[name="professional"][value="1"]')!;
    name.value = 'Consulta inicial';
    service.querySelector<HTMLInputElement>('[name="duration"]')!.value = '30';
    service.querySelector<HTMLSelectElement>('[name="modality"]')!.value = 'presencial';
    service.querySelector<HTMLInputElement>('[name="price"]')!.value = '100';
    initial.checked = false;
    assert.equal(service.querySelector('[name="active"]'), null);
    click('catalogCreateProfessional');
    field('professionalsModal').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    assert.equal(isVisible(field('professionalsModal')), false);
    assert.equal(name.value, 'Consulta inicial');
    assert.equal(initial.checked, false);
    click('catalogCreateProfessional');
    assert.equal(isVisible(field('professionalsModal')), true);
    assert.equal(document.activeElement?.id, 'profName');
    (field('profName') as HTMLInputElement).value = 'Marina';
    field('professionalForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await window.happyDOM.whenAsyncComplete();
    assert.equal(newProfessional.name, 'Marina');
    assert.deepEqual(newProfessional.catalogScope, { mode: 'only', ids: [] });
    assert.equal(newProfessional.breakStart, null);
    assert.equal(newProfessional.breakEnd, null);
    assert.equal('specialty' in newProfessional, false);
    assert.equal(isVisible(field('professionalsModal')), false);
    assert.equal(name.value, 'Consulta inicial');
    assert.deepEqual(
      [...service.querySelectorAll<HTMLInputElement>('[name="professional"]:checked')].map(
        (node) => node.value,
      ),
      ['2'],
    );
    click('saveCatalogItem');
    await window.happyDOM.whenAsyncComplete();
    assert.deepEqual(saveBody.professional_ids, [2]);
    assert.equal(saveBody.revision, 'equipe-2');
    assert.equal(saveBody.checked, undefined);
    assert.deepEqual(notifications.pop(), [
      'Salvei “Consulta inicial”. Complete o cadastro para a IA oferecer.',
      'amber',
    ]);
  } finally {
    await window.happyDOM.close();
  }
});
