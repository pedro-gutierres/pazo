import { catalogApi, type CatalogData } from './catalog-api';
import { dashboardState } from './state';
import {
  catalogProductPending,
  productFulfillmentLabel,
  productPaymentInstructionsLabel,
  productPaymentInstructionsLimit,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
  type CatalogEntry,
} from '../catalog/catalog';
import {
  catalogCurrencies,
  formatCatalogPrice,
  formatServicePrice,
  readCatalogPrice,
} from '../catalog/price';
import { durationMinutes } from '../shared/dates';
import { confirmRuleAction, ruleWorkspace } from './rules-api';
import { html, renderHtml, type TrustedHtml } from './html';
import type { ProcedureItem } from '../shared/types';

const node = (id: string) => document.getElementById(id);
const directory = node('catalogDirectory');
const editor = node('catalogEditor');
const form = node('catalogForm') as HTMLFormElement;
const table = node('catalogTable');
const rows = node('catalogRows');
const error = node('catalogError');
const save = node('saveCatalogItem') as HTMLButtonElement;

let kind: 'service' | 'product' = 'product';
let data: CatalogData;
let current: CatalogEntry | undefined;
let scope = '';
let revision = 0;
let dirty = false;
let writing = false;
let returnToRule = false;

function setStatus(message = '') {
  const element = node('catalogStatus');
  element.textContent = message;
  element.hidden = !message;
}

function showError(message = '') {
  error.textContent = message;
  error.hidden = !message;
  if (message) error.focus();
}

function storeCatalog(result: CatalogData) {
  data = result;
  const items = result.items.map(({ eligible, pending, professional_ids, ...item }) => item);
  dashboardState.currentConfig = { ...dashboardState.currentConfig, procedure_items: items };
}

function usageStatus(item: CatalogEntry): TrustedHtml {
  if (item.pending.length)
    return html`<span class="pazo-catalog-item-status"
      ><i class="fa-solid fa-triangle-exclamation pazo-catalog-pending" aria-hidden="true"></i
      ><span>Informações incompletas</span></span
    >`;
  if (item.eligible)
    return html`<span
      class="fa-solid fa-circle-check pazo-catalog-ready"
      role="img"
      aria-label="Pronto para regras"
      title="Pronto para regras"
    ></span>`;
  return html`<span
    class="fa-solid fa-ban"
    role="img"
    aria-label="Fora das regras"
    title="Fora das regras"
  ></span>`;
}

function renderDirectory() {
  const service = kind === 'service';
  const label = service ? 'serviço' : 'produto';
  const items = data.items
    .filter((item) => (!item.kind || item.kind === 'service') === service)
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  renderHtml(
    rows,
    html`${items.map((item) => {
      const name = html`<th scope="row" role="rowheader"><button class="pazo-rule-name" data-catalog-id="${item.id}" type="button">${item.name}</button></th>`;
      const price = (service ? formatServicePrice(item) : formatCatalogPrice(item)) ?? '—';
      const type = item.kind === 'digital' ? 'Digital' : 'Físico';
      const details = service ? [item.duration ?? '—', price] : [price, type];
      return html`<tr role="row">${name}${details.map((detail) => html`<td role="cell">${detail}</td>`)}<td role="cell" class="pazo-catalog-state"><div class="pazo-catalog-actions"><span class="pazo-catalog-action-status">${usageStatus(item)}</span><button type="button" class="pazo-catalog-delete" data-catalog-delete="${item.id}" aria-label="Excluir ${item.name}" title="Excluir ${label}"><i class="fa-regular fa-trash-can" aria-hidden="true"></i></button></div></td></tr>`;
    })}`,
  );
  table.hidden = !items.length;
  setStatus(
    items.length ? '' : service ? 'Nenhum serviço cadastrado.' : 'Nenhum produto cadastrado.',
  );
}

const productHelp = {
  name: 'Use o nome pelo qual os clientes reconhecem o produto, de forma curta e clara.',
  description:
    'Descreva o que está incluído e os detalhes que ajudam o cliente a decidir. Prefira frases curtas e diretas.',
  physical:
    'Informe se o produto está disponível para entrega, retirada ou ambas. Para entrega, indique a região atendida, o prazo e como o frete é calculado. Para retirada, informe o local e os horários disponíveis.',
  digital:
    'Informe por onde e em quanto tempo o cliente recebe o acesso após a compra. Por exemplo, por e-mail após a confirmação do pagamento ou em uma plataforma. Inclua os passos que o cliente precisa seguir para acessar o produto.',
};

const serviceHelp = {
  name: 'Use o nome pelo qual os clientes procuram o serviço, de forma curta e clara.',
  description:
    'Explique o que acontece no atendimento, para quem é indicado e o que está incluído. Prefira frases curtas e diretas.',
  pricing(teamStructure?: string | null) {
    if (teamStructure === 'solo') {
      return 'Um serviço gratuito pode ser o primeiro contato do cliente com o seu trabalho, em um atendimento presencial ou online. Durante esse atendimento, você pode apresentar um serviço pago adequado às necessidades do cliente.';
    }
    if (teamStructure === 'team') {
      return 'Um serviço gratuito pode ser o primeiro contato do cliente com o seu negócio, em um atendimento presencial ou online. Durante esse atendimento, sua equipe pode apresentar um serviço pago adequado às necessidades do cliente.';
    }
    return 'Um serviço gratuito pode ser o primeiro contato do cliente com o seu negócio, em um atendimento presencial ou online. Durante esse atendimento, você ou sua equipe podem apresentar um serviço pago adequado às necessidades do cliente.';
  },
};

function fieldWithHelp(
  name: string,
  label: string,
  help: string,
  control: (id: string) => TrustedHtml,
  icon = '?',
): TrustedHtml {
  const id = `catalog-${kind}-${name}`;
  return html`<div class="pazo-field">
    <div>
      <label for="${id}">${label}</label
      ><button
        type="button"
        class="pazo-inline-help"
        aria-label="${`Ajuda sobre ${label.toLocaleLowerCase('pt-BR')}`}"
        data-pazo-help="${help}"
        data-pazo-help-hover
      >${icon}</button>
    </div>
    ${control(id)}
  </div>`;
}

function priceFields(): TrustedHtml {
  return html`<div class="pazo-catalog-price-fields">
    <label class="pazo-field"
      >Preço<input
        type="text"
        name="price"
        inputmode="decimal"
        pattern="[0-9]+([.,][0-9]{1,2})?"
        maxlength="300"
    /></label>
    <label class="pazo-field"
      >Moeda<select name="currency">
        ${catalogCurrencies.map((currency) => html`<option>${currency}</option>`)}
      </select></label
    >
  </div>`;
}

function numericInput(input: HTMLInputElement, allowedCharacters: RegExp, allowedValue: RegExp) {
  let lastValue = input.value;
  input.addEventListener('beforeinput', (event) => {
    if (event.data && !allowedCharacters.test(event.data)) event.preventDefault();
  });
  input.addEventListener('input', () => {
    if (allowedValue.test(input.value)) lastValue = input.value;
    else input.value = lastValue;
  });
}

function professionalChoices(selected?: Set<number>): TrustedHtml {
  if (!data.professionals.length)
    return html`<p class="pazo-description">Nenhum profissional ativo cadastrado.</p>`;
  return html`${data.professionals.map((pro) => {
    const checked = selected?.has(pro.id) ?? pro.all_services;
    return html`<label class="pazo-checkbox-line"
      >${
        checked
          ? html`<input type="checkbox" name="professional" value="${pro.id}" checked />`
          : html`<input type="checkbox" name="professional" value="${pro.id}" />`
      }
      ${pro.name}</label
    >`;
  })}`;
}

function openProfessionalFromService(opener: HTMLElement) {
  const picker = node('catalogProfessionals');
  const activeScope = scope;
  const selected = new Set(
    Array.from(picker.querySelectorAll('input:checked'), (input) => Number(input.value)),
  );
  const item = current;
  const base = item && JSON.stringify(item);
  window.openProfessionalsModal?.({
    opener,
    onCreated: async (professionalId) => {
      try {
        const result = await catalogApi.list(activeScope);
        if (
          activeScope !== ruleWorkspace() ||
          document.body.dataset.view !== 'catalogo/servicos' ||
          !picker.isConnected
        )
          return;
        const updated = item && result.items.find((entry) => entry.id === item.id);
        if (
          item &&
          (!updated ||
            base !==
              JSON.stringify({
                ...updated,
                eligible: item.eligible,
                pending: item.pending,
                professional_ids: updated.professional_ids.filter((id) => id !== professionalId),
              }))
        ) {
          showError('O serviço mudou em outra sessão. Reabra o cadastro antes de salvar.');
          return;
        }
        storeCatalog(result);
        selected.add(professionalId);
        renderHtml(picker, professionalChoices(selected));
        dirty = true;
        window.pazoUI?.refresh();
      } catch {
        if (activeScope === ruleWorkspace() && picker.isConnected) {
          showError(
            'O profissional foi cadastrado. Reabra o serviço para atualizar a lista de profissionais.',
          );
        }
      }
    },
  });
}

function dataFields(item?: CatalogEntry): TrustedHtml {
  if (kind === 'product') {
    const productType = item?.kind === 'digital' ? 'digital' : 'physical';
    return html`<div class="pazo-catalog-fields">
      <label class="pazo-field"
        >Tipo<select name="kind">
          <option value="physical">Produto físico</option>
          <option value="digital">Produto digital</option>
        </select></label
      >
      ${priceFields()}
      <div class="pazo-field">
        <div class="pazo-catalog-payment-heading">
          <label for="catalog-product-checkout">Link de pagamento</label>
          <label class="pazo-checkbox-line"
            ><input type="checkbox" name="no_checkout_url" />O produto não possui link de
            pagamento</label
          >
        </div>
        <input id="catalog-product-checkout" type="url" name="checkout_url" maxlength="2048" />
        <label class="pazo-field pazo-catalog-payment-instructions" hidden
          >${productPaymentInstructionsLabel}<textarea
            name="payment_instructions"
            maxlength="${productPaymentInstructionsLimit}"
            rows="3"
            disabled
          ></textarea
        ></label>
      </div>
      ${fieldWithHelp(
        'fulfillment',
        productFulfillmentLabel(productType),
        productHelp[productType],
        (id) => html`<textarea id="${id}" name="fulfillment" maxlength="1000" rows="3"></textarea>`,
      )}
    </div>`;
  }
  return html`<div class="pazo-catalog-fields pazo-service-fields">
      <label class="pazo-field"
        >Duração em minutos<input
          type="text"
          inputmode="numeric"
          pattern="[0-9]{1,3}"
          maxlength="3"
          name="duration"
          required
      /></label>
      <label class="pazo-field"
        >Modalidade<select
          name="modality"
          required
          data-required-message="Selecione a modalidade do serviço."
        >
          <option value="">Selecione</option>
          <option value="presencial">Presencial</option>
          <option value="online">Online</option>
          <option value="ambos">Presencial e Online</option>
        </select></label
      >
      ${fieldWithHelp(
        'pricing',
        'Condição de pagamento',
        serviceHelp.pricing(data.team_structure ?? window.workspaceTeamStructure?.()),
        (id) =>
          html`<select id="${id}" name="pricing">
            <option value="">Selecione</option>
            <option value="paid">Pago</option>
            <option value="free">Gratuito</option>
          </select>`,
        'i',
      )}
      ${priceFields()}
    </div>
    <section class="pazo-rule-section space-y-3" data-service-payment hidden>
      <label class="pazo-field"
        >O pagamento deste serviço é feito de forma antecipada?
        <select name="advance_payment" class="w-full max-w-md" disabled>
          <option value="no">Não</option>
          <option value="yes">Sim</option>
        </select>
      </label>
      <div class="space-y-3" data-service-payment-details hidden>
        <fieldset class="space-y-2">
          <legend>Formas de pagamento antecipado</legend>
          <div class="flex flex-wrap gap-3">
            ${servicePaymentMethods.map((method) => {
              const checked = item?.payment_methods?.includes(method) === true;
              return html`<label class="pazo-checkbox-line"
                >${
                  checked
                    ? html`<input
                      type="checkbox"
                      name="payment_methods"
                      value="${method}"
                      checked
                      disabled
                    />`
                    : html`<input
                      type="checkbox"
                      name="payment_methods"
                      value="${method}"
                      disabled
                    />`
                }${method}</label
              >`;
            })}
          </div>
        </fieldset>
        <label class="pazo-field"
          >Detalhe como funciona esse pagamento
          <textarea
            name="payment_instructions"
            maxlength="${servicePaymentInstructionsLimit}"
            rows="3"
            placeholder="Ex.: cobramos 30% por Pix para reservar. O restante é pago no dia do atendimento."
            disabled
          ></textarea>
        </label>
      </div>
    </section>
    ${
      data.team_structure === 'solo'
        ? ''
        : html`<fieldset class="pazo-rule-section space-y-2">
          <legend>Profissionais que atendem</legend>
          <div id="catalogProfessionals" class="pazo-catalog-options">
            ${professionalChoices(item ? new Set(item.professional_ids) : undefined)}
          </div>
          ${
            data.agenda
              ? html`<button
                id="catalogCreateProfessional"
                type="button"
                class="pazo-text-button"
              >
                Cadastrar profissional
              </button>`
              : html`<p class="pazo-field-hint">
                Habilite a Agenda em Configurações para cadastrar profissionais.
              </p>`
          }
        </fieldset>`
    }`;
}

function openEditor(item?: CatalogEntry, servicePricing?: 'paid' | 'free') {
  current = item;
  const title = node('catalogEditorHeading');
  title.textContent =
    item?.name ?? (kind === 'service' ? 'Cadastrar serviço' : 'Cadastrar produto');
  const helpText = kind === 'service' ? serviceHelp : productHelp;
  renderHtml(
    node('catalogFields'),
    html`${fieldWithHelp(
      'name',
      'Nome',
      helpText.name,
      (id) =>
        html`<input
          id="${id}"
          type="text"
          name="name"
          maxlength="120"
          required
          class="w-full max-w-md"
        />`,
    )}${fieldWithHelp(
      'note',
      'Descrição',
      helpText.description,
      (id) => html`<textarea id="${id}" name="note" rows="3" maxlength="1000"></textarea>`,
    )}${dataFields(item)}`,
  );
  const createProfessional = node('catalogCreateProfessional');
  createProfessional?.addEventListener('click', () =>
    openProfessionalFromService(createProfessional),
  );
  for (const [field, value] of Object.entries(item ?? {})) {
    const input = form.elements.namedItem(field);
    if (input && typeof value === 'string')
      input.value = field === 'duration' ? String(durationMinutes(value) ?? '') : value;
  }
  const price = form.elements.namedItem('price') as unknown as HTMLInputElement;
  const currency = form.elements.namedItem('currency') as unknown as HTMLSelectElement;
  const savedPrice = item && readCatalogPrice(item);
  price.value = savedPrice?.amount.replace('.', ',') ?? '';
  currency.value = savedPrice?.currency ?? item?.currency ?? 'BRL';
  numericInput(price, /^[0-9.,]+$/, /^(?:[0-9]+(?:[.,][0-9]{0,2})?)?$/);
  const productType = form.querySelector('[name="kind"]');
  if (productType) {
    const noCheckoutUrl = form.querySelector('[name="no_checkout_url"]')!;
    const checkoutUrl = form.querySelector('[name="checkout_url"]')!;
    const paymentInstructions = form.querySelector('[name="payment_instructions"]')!;
    noCheckoutUrl.checked = item?.no_checkout_url === true;
    const syncPayment = () => {
      checkoutUrl.disabled = noCheckoutUrl.checked;
      paymentInstructions.parentElement!.hidden = paymentInstructions.disabled =
        !noCheckoutUrl.checked;
    };
    noCheckoutUrl.addEventListener('change', syncPayment);
    syncPayment();

    const label = form.querySelector('label[for="catalog-product-fulfillment"]')!;
    const help = label.parentElement!.querySelector('[data-pazo-help]')!;
    productType.addEventListener('change', () => {
      const type = productType.value === 'digital' ? 'digital' : 'physical';
      const text = productFulfillmentLabel(type);
      if (help.getAttribute('aria-expanded') === 'true') window.pazoUI?.close();
      label.textContent = text;
      help.dataset.pazoHelp = productHelp[type];
      help.setAttribute('aria-label', `Ajuda sobre ${text.toLocaleLowerCase('pt-BR')}`);
    });
  }
  const pricing = form.elements.namedItem('pricing') as unknown as HTMLSelectElement | null;
  if (pricing) {
    if (!item && servicePricing) pricing.value = servicePricing;
    const modalitySelect = form.elements.namedItem(
      'modality',
    ) as unknown as HTMLSelectElement | null;
    if (!item && modalitySelect && !modalitySelect.value) {
      if (data.service_mode === 'in_person') modalitySelect.value = 'presencial';
      else if (data.service_mode === 'online') modalitySelect.value = 'online';
    }
    const duration = form.elements.namedItem('duration') as unknown as HTMLInputElement;
    numericInput(duration, /^[0-9]+$/, /^[0-9]{0,3}$/);
    const priceGroup = price.closest('.pazo-catalog-price-fields')!;
    const advancePayment = form.querySelector('[name="advance_payment"]')!;
    const payment = form.querySelector('[data-service-payment]')!;
    const details = form.querySelector('[data-service-payment-details]')!;
    advancePayment.value = item?.advance_payment === true ? 'yes' : 'no';
    const refresh = () => {
      const free = pricing.value === 'free';
      const paid = pricing.value === 'paid';
      priceGroup.hidden = price.disabled = currency.disabled = free;
      price.required = paid;
      payment.hidden = advancePayment.disabled = !paid;
      details.hidden = !paid || advancePayment.value !== 'yes';
      for (const field of details.querySelectorAll('input, textarea'))
        field.disabled = details.hidden;
      window.pazoUI?.refresh();
    };
    pricing.addEventListener('change', refresh);
    advancePayment.addEventListener('change', refresh);
    refresh();
  }
  node('catalogTabs').hidden = true;
  directory.hidden = true;
  editor.hidden = false;
  dirty = false;
  showError();
  title.focus();
  window.pazoUI?.refresh();
}

function leaveEditor() {
  if (returnToRule && scope === ruleWorkspace()) {
    selectNavigationTab('regras', { resumeCatalog: true });
    return;
  }
  const id = current?.id;
  editor.hidden = true;
  node('catalogTabs').hidden = false;
  directory.hidden = false;
  dirty = false;
  renderDirectory();
  (
    Array.from(rows.querySelectorAll('[data-catalog-id]')).find(
      (button) => button.dataset.catalogId === id,
    ) ?? node(kind === 'service' ? 'createService' : 'createProduct')
  ).focus();
}

window.loadCatalogView = async (section, options = {}) => {
  if (!directory) return;
  const nextScope = ruleWorkspace();
  const version = ++revision;
  kind = section;
  scope = nextScope;
  returnToRule = Boolean(options.returnToRule);
  current = undefined;
  node('catalogTabs').hidden = false;
  node('catalogReturn').hidden = true;
  const service = kind === 'service';
  node('catalogHeading').textContent = service ? 'Serviços cadastrados' : 'Produtos cadastrados';
  node('catalogDetailsHeading').textContent = service ? 'Duração' : 'Preço';
  node('catalogSecondDetailHeading').textContent = service ? 'Preço' : 'Tipo';
  node('createService').hidden = !service;
  node('createProduct').hidden = service;
  for (const tab of Array.from(node('catalogTabs').querySelectorAll('a'))) {
    if (tab.dataset.catalogSection === kind) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  editor.hidden = true;
  directory.hidden = false;
  table.hidden = true;
  data = undefined;
  setStatus('Carregando catálogo…');
  try {
    const result = await catalogApi.list(nextScope);
    if (
      version !== revision ||
      nextScope !== ruleWorkspace() ||
      !document.body.dataset.view?.startsWith('catalogo/')
    )
      return;
    storeCatalog(result);
    if (options.createCatalogItem) openEditor(undefined, options.servicePricing);
    else renderDirectory();
  } catch (err) {
    if (version === revision) {
      setStatus((err as Error).message);
      if (returnToRule) node('catalogReturn').hidden = false;
    }
  }
};

if (directory) {
  node('catalogReturn').addEventListener('click', () =>
    selectNavigationTab('regras', { resumeCatalog: true }),
  );
  for (const id of ['createService', 'createProduct'])
    node(id).addEventListener('click', () => {
      if (data && !writing && node('catalogStatus').textContent !== 'Carregando catálogo…')
        openEditor();
    });
  rows.addEventListener('click', (event) => {
    const removeButton = (event.target as Element).closest(
      '[data-catalog-delete]',
    ) as unknown as HTMLButtonElement | null;
    if (removeButton) {
      if (writing) return;
      const item = data?.items.find((entry) => entry.id === removeButton.dataset.catalogDelete);
      if (!item) return;
      const service = !item.kind || item.kind === 'service';
      const label = service ? 'serviço' : 'produto';
      const view = service ? 'catalogo/servicos' : 'catalogo/produtos';
      const version = revision;
      const workspace = scope;
      const catalogVersion = data.revision;
      void (async () => {
        if (
          !(await confirmRuleAction(
            `Excluir ${label}?`,
            `O ${label} “${item.name}” será excluído do catálogo.`,
            `Excluir ${label}`,
            removeButton,
          ))
        )
          return;
        if (
          writing ||
          version !== revision ||
          workspace !== ruleWorkspace() ||
          document.body.dataset.view !== view
        )
          return;
        writing = true;
        removeButton.disabled = true;
        try {
          const result = await catalogApi.remove(workspace, item.id, catalogVersion);
          if (version !== revision || workspace !== ruleWorkspace()) return;
          storeCatalog(result);
          renderDirectory();
          if (document.body.dataset.view === view) {
            (
              rows.querySelector('[data-catalog-id]') ??
              node(service ? 'createService' : 'createProduct')
            ).focus();
          }
          showToast(service ? 'Serviço excluído.' : 'Produto excluído.');
          void window.loadOnboarding?.();
        } catch (err) {
          if (version === revision && workspace === ruleWorkspace())
            setStatus((err as Error).message);
        } finally {
          writing = false;
          removeButton.disabled = false;
        }
      })();
      return;
    }
    const id = (event.target as Element).closest('[data-catalog-id]')?.dataset.catalogId;
    const item = data?.items.find((entry) => entry.id === id);
    if (item && !writing) openEditor(item);
  });
  for (const type of ['input', 'change'])
    form.addEventListener(type, () => {
      dirty = true;
    });
  node('cancelCatalogEdit').addEventListener('click', async () => {
    if (writing) return;
    if (
      dirty &&
      !(await confirmRuleAction(
        'Descartar alterações?',
        'Os dados editados serão descartados.',
        'Descartar',
      ))
    )
      return;
    leaveEditor();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (writing || scope !== ruleWorkspace()) return;
    const values = new FormData(form);
    const body = Object.fromEntries<FormDataEntryValue | boolean>(values);
    if (values.has('no_checkout_url')) body.no_checkout_url = true;
    const advancePayment = values.get('advance_payment') === 'yes';
    delete body.advance_payment;
    delete body.payment_methods;
    delete body.professional;
    const version = revision;
    const workspace = scope;
    const itemId = current?.id;
    const service = kind === 'service';
    writing = true;
    save.disabled = true;
    showError();
    try {
      const pending = service ? [] : catalogProductPending(body as Partial<ProcedureItem>);
      if (pending.length) {
        const confirmed = await confirmRuleAction(
          'Informações incompletas',
          'O produto ficará indisponível para uso em regras até que você complete o cadastro.\n\n' +
            'Falta preencher ' +
            pending.map((field) => field.toLocaleLowerCase('pt-BR')).join(', ') +
            '.',
          'Salvar mesmo assim',
          save,
        );
        if (
          !confirmed ||
          version !== revision ||
          workspace !== ruleWorkspace() ||
          editor.hidden ||
          document.body.dataset.view !== 'catalogo/produtos'
        )
          return;
      }
      const selectedProfessionals =
        data.team_structure === 'solo'
          ? data.professionals.map((pro) => pro.id)
          : values.getAll('professional').map(Number);
      const result = await catalogApi.save(workspace, itemId, {
        ...body,
        revision: data.revision,
        ...(service
          ? {
              kind: 'service',
              professional_ids: selectedProfessionals,
              advance_payment: advancePayment,
              ...(advancePayment ? { payment_methods: values.getAll('payment_methods') } : {}),
            }
          : {}),
        ...(pending.length ? { confirm_incomplete: true } : {}),
      });
      if (version !== revision || scope !== ruleWorkspace()) return;
      storeCatalog(result);
      current = result.item;
      const savedMessage = service ? 'Serviço salvo.' : 'Produto salvo.';
      if (service && current?.pending.length) {
        showToast(savedMessage + ' Complete o cadastro para adicioná-lo a uma regra.', 'amber');
      } else {
        showToast(savedMessage);
      }
      void window.loadOnboarding?.();
      if (document.body.dataset.view?.startsWith('catalogo/')) leaveEditor();
    } catch (err) {
      if (version === revision && scope === ruleWorkspace()) showError((err as Error).message);
    } finally {
      writing = false;
      save.disabled = false;
    }
  });
}
