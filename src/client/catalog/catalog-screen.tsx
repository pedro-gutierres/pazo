import type { PartialInputHTMLAttributes } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import {
  productFulfillmentLabel,
  productInstructionsLabel,
  productLinkLabel,
  productPaymentInstructionsLimit,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
} from '../../catalog/catalog';
import { catalogCurrencies } from '../../catalog/price';
import {
  Button,
  controlClass,
  cx,
  FieldShell,
  HelpButton,
  PanelSection,
  SelectControl,
} from '../components';
import { AlertIcon, BanIcon, CheckCircleIcon, TrashIcon } from '../components/icons';

export type CatalogSection = 'product' | 'service';
export type CatalogUsage = 'ready' | 'pending' | 'out';
export type CatalogRow = {
  id: string;
  name: string;
  details: [string, string];
  usage: CatalogUsage;
};

export type CatalogEditorState = {
  /** Muda a cada abertura: o formulário recomeça com os valores do item. */
  session: number;
  kind: CatalogSection;
  title: string;
  /** Valores iniciais dos campos, por `name`. */
  values: Record<string, string>;
  paymentMethods: string[];
  productType: 'physical' | 'digital';
  /** Produto físico com entrega diferente da que está em Configurações. */
  customDelivery: boolean;
  noCheckout: boolean;
  pricing: string;
  advance: boolean;
  /** `null` quando o negócio atende sozinho e não escolhe profissionais. */
  professionals: { id: number; name: string; checked: boolean }[] | null;
  agenda: boolean;
  pricingHelp: string;
  error: string;
  writing: boolean;
};

export type CatalogScreenState = {
  section: CatalogSection;
  status: string;
  rows: CatalogRow[];
  returnVisible: boolean;
  removing?: string;
  editor?: CatalogEditorState;
};

export type CatalogScreenRefs = {
  form: HTMLFormElement | null;
  editorHeading: HTMLHeadingElement | null;
  error: HTMLParagraphElement | null;
  saveButton: HTMLButtonElement | null;
  createService: HTMLButtonElement | null;
  createProduct: HTMLButtonElement | null;
  rowButtons: Map<string, HTMLButtonElement>;
  professionalInputs: Map<number, HTMLInputElement>;
};

export type CatalogScreenActions = {
  onCreate: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string, button: HTMLButtonElement) => void;
  onReturn: () => void;
  onCancel: () => void;
  onSubmit: () => void;
  onDirty: () => void;
  onProductType: (type: 'physical' | 'digital') => void;
  onCustomDelivery: (checked: boolean) => void;
  onNoCheckout: (checked: boolean) => void;
  onPricing: (pricing: string) => void;
  onAdvance: (advance: boolean) => void;
  onCreateProfessional: (opener: HTMLButtonElement) => void;
};

export const productHelp = {
  name: 'Use o nome pelo qual os clientes reconhecem o produto, de forma curta e clara.',
  description:
    'Descreva o que está incluído e os detalhes que ajudam o cliente a decidir. Prefira frases curtas e diretas.',
  physical:
    'A forma de entrega, a área, o prazo e o frete definidos em Configurações valem para todos os produtos físicos. Marque esta opção só se este produto for diferente: por exemplo, só retirada, prazo maior ou frete próprio.',
  digital:
    'Informe por onde e em quanto tempo o cliente recebe o acesso após a compra. Por exemplo, por e-mail após a confirmação do pagamento ou em uma plataforma. Inclua os passos que o cliente precisa seguir para acessar o produto.',
};

export const serviceHelp = {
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

const sectionCopy = {
  product: {
    heading: 'Produtos cadastrados',
    description: 'O que o negócio vende ou entrega de graça, por link ou com instruções.',
    columns: ['Preço', 'Tipo'],
    create: 'Cadastrar produto',
  },
  service: {
    heading: 'Serviços cadastrados',
    description: 'O que a IA pode agendar, com duração, preço e quem atende.',
    columns: ['Duração', 'Preço'],
    create: 'Cadastrar serviço',
  },
};

type FilteredInputProps = Omit<
  PartialInputHTMLAttributes<HTMLInputElement>,
  'type' | 'class' | 'role' | 'list'
> & {
  class?: string;
  /** Caracteres aceitos ao digitar ou colar. */
  chars: RegExp;
  /** Formato aceito para o valor inteiro; fora dele, volta ao último valor válido. */
  format: RegExp;
};

/** Campo de texto que só aceita números no formato indicado. */
function FilteredInput({ chars, format, class: className, ...rest }: FilteredInputProps) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    let last = element.value;
    const before = (event: InputEvent) => {
      if (event.data && !chars.test(event.data)) event.preventDefault();
    };
    const change = () => {
      if (format.test(element.value)) last = element.value;
      else element.value = last;
    };
    element.addEventListener('beforeinput', before);
    element.addEventListener('input', change);
    return () => {
      element.removeEventListener('beforeinput', before);
      element.removeEventListener('input', change);
    };
  }, []);
  return <input ref={input} type="text" class={cx(controlClass, 'h-11', className)} {...rest} />;
}

function UsageStatus({ usage }: { usage: CatalogUsage }) {
  if (usage === 'pending')
    return (
      <span
        data-catalog-usage="pending"
        class="inline-flex items-center gap-1.5 text-[13px] font-medium text-pz-attention"
      >
        <AlertIcon size={16} class="shrink-0 text-pz-attention-mark" />
        <span>Informações incompletas</span>
      </span>
    );
  const ready = usage === 'ready';
  const label = ready ? 'Pronto para regras' : 'Fora das regras';
  return (
    <span
      data-catalog-usage={usage}
      role="img"
      aria-label={label}
      title={label}
      class={cx('inline-flex', ready ? 'text-pz-success' : 'text-pz-muted')}
    >
      {ready ? <CheckCircleIcon size={18} /> : <BanIcon size={18} />}
    </span>
  );
}

function CatalogTabs({ section }: { section: CatalogSection }) {
  const tabs = [
    { id: 'product', href: '#catalogo/produtos', label: 'Produtos' },
    { id: 'service', href: '#catalogo/servicos', label: 'Serviços' },
  ] as const;
  return (
    <>
      {tabs.map((tab) => {
        const current = tab.id === section;
        return (
          <a
            key={tab.id}
            href={tab.href}
            data-catalog-section={tab.id}
            aria-current={current ? 'page' : undefined}
            class={cx(
              '-mb-px inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-medium no-underline transition-colors',
              'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
              current
                ? 'border-pz-accent text-pz-ink'
                : 'border-transparent text-pz-muted hover:text-pz-ink',
            )}
          >
            {tab.label}
          </a>
        );
      })}
    </>
  );
}

function Directory({
  state,
  actions,
  refs,
}: {
  state: CatalogScreenState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const copy = sectionCopy[state.section];
  const service = state.section === 'service';
  const label = service ? 'serviço' : 'produto';
  return (
    <section
      id="catalogDirectory"
      aria-labelledby="catalogHeading"
      hidden={Boolean(state.editor)}
      class="flex flex-col gap-5"
    >
      <header class="flex flex-wrap items-end justify-between gap-4">
        <div class="flex max-w-2xl flex-col gap-1.5">
          <h2
            id="catalogHeading"
            class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink"
          >
            {copy.heading}
          </h2>
          <p class="m-0 text-base leading-normal text-pz-muted">{copy.description}</p>
        </div>
        <Button
          id="createProduct"
          variant="primary"
          hidden={service}
          buttonRef={(el) => {
            if (refs) refs.createProduct = el;
          }}
          onClick={actions.onCreate}
        >
          {sectionCopy.product.create}
        </Button>
        <Button
          id="createService"
          variant="primary"
          hidden={!service}
          buttonRef={(el) => {
            if (refs) refs.createService = el;
          }}
          onClick={actions.onCreate}
        >
          {sectionCopy.service.create}
        </Button>
      </header>
      <p id="catalogStatus" role="status" hidden={!state.status} class="m-0 text-sm text-pz-muted">
        {state.status}
      </p>
      <div
        class="overflow-x-auto rounded-xl border border-pz-line bg-pz-panel"
        hidden={!state.rows.length}
      >
        <table
          id="catalogTable"
          aria-labelledby="catalogHeading"
          class="w-full min-w-[34rem] border-collapse text-left text-sm"
        >
          <thead>
            <tr class="border-b border-pz-line text-[13px] text-pz-muted">
              <th scope="col" class="w-[36%] px-5 py-3 font-medium">
                Nome
              </th>
              <th id="catalogDetailsHeading" scope="col" class="px-3 py-3 font-medium">
                {copy.columns[0]}
              </th>
              <th id="catalogSecondDetailHeading" scope="col" class="px-3 py-3 font-medium">
                {copy.columns[1]}
              </th>
              <th scope="col" class="px-5 py-3 text-right font-medium">
                Uso em regras
              </th>
            </tr>
          </thead>
          <tbody id="catalogRows">
            {state.rows.map((row) => (
              <tr key={row.id} class="border-b border-pz-line last:border-b-0">
                <th scope="row" class="px-5 py-3.5 font-normal">
                  <button
                    type="button"
                    data-catalog-id={row.id}
                    ref={(el) => {
                      if (!refs) return;
                      if (el) refs.rowButtons.set(row.id, el);
                      else if (refs.rowButtons.get(row.id)?.isConnected === false)
                        refs.rowButtons.delete(row.id);
                    }}
                    onClick={() => actions.onOpen(row.id)}
                    class="text-left font-semibold text-pz-ink underline decoration-transparent underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                  >
                    {row.name}
                  </button>
                </th>
                {row.details.map((detail, index) => (
                  <td key={index} class="px-3 py-3.5 tabular-nums text-pz-ink">
                    {detail}
                  </td>
                ))}
                <td class="px-5 py-3.5">
                  <div class="flex items-center justify-end gap-3">
                    <UsageStatus usage={row.usage} />
                    <button
                      type="button"
                      data-catalog-delete={row.id}
                      aria-label={`Excluir ${row.name}`}
                      title={`Excluir ${label}`}
                      disabled={state.removing === row.id}
                      onClick={(event) => actions.onDelete(row.id, event.currentTarget)}
                      class="flex h-8 w-8 items-center justify-center rounded-lg text-pz-muted hover:bg-pz-danger-soft hover:text-pz-danger focus-visible:outline focus-visible:outline-2 focus-visible:outline-pz-accent disabled:opacity-40"
                    >
                      <TrashIcon size={17} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PriceFields({
  kind,
  values,
  hidden,
  required,
}: {
  kind: CatalogSection;
  values: Record<string, string>;
  hidden?: boolean;
  required?: boolean;
}) {
  const price = `catalog-${kind}-price`;
  const currency = `catalog-${kind}-currency`;
  return (
    <div class="grid grid-cols-[minmax(0,10rem)_6.5rem] gap-3" data-catalog-price hidden={hidden}>
      <FieldShell id={price} label="Preço">
        <FilteredInput
          id={price}
          name="price"
          inputMode="decimal"
          pattern="[0-9]+([.,][0-9]{1,2})?"
          maxLength={300}
          placeholder="0,00"
          defaultValue={values.price}
          disabled={hidden}
          required={required}
          chars={/^[0-9.,]+$/}
          format={/^(?:[0-9]+(?:[.,][0-9]{0,2})?)?$/}
        />
      </FieldShell>
      <FieldShell id={currency} label="Moeda">
        <SelectControl
          id={currency}
          name="currency"
          labelledBy={`${currency}-label`}
          defaultValue={values.currency}
          disabled={hidden}
          options={catalogCurrencies.map((value) => ({ value, label: value }))}
        />
      </FieldShell>
    </div>
  );
}

function PricingField({
  kind,
  editor,
  actions,
  help,
}: {
  kind: CatalogSection;
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
  help?: string;
}) {
  const id = `catalog-${kind}-pricing`;
  return (
    <FieldShell
      id={id}
      label="Condição de pagamento"
      help={help}
      helpSymbol={help ? 'i' : undefined}
    >
      <SelectControl
        id={id}
        name="pricing"
        labelledBy={`${id}-label`}
        defaultValue={editor.values.pricing}
        onChange={(event) => actions.onPricing(event.currentTarget.value)}
        options={[
          { value: '', label: 'Selecione' },
          { value: 'paid', label: 'Pago' },
          { value: 'free', label: 'Gratuito' },
        ]}
      />
    </FieldShell>
  );
}

function ProductFields({
  editor,
  actions,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
}) {
  const fulfillment = productFulfillmentLabel(editor.productType);
  const digital = editor.productType === 'digital';
  const showFulfillment = digital || editor.customDelivery;
  const free = editor.pricing === 'free';
  const linkLabel = productLinkLabel(free ? 'free' : 'paid');
  return (
    <PanelSection title={free ? 'Entrega' : 'Venda'}>
      <FieldShell id="catalog-product-kind" label="Tipo" class="sm:max-w-xs">
        <SelectControl
          id="catalog-product-kind"
          name="kind"
          labelledBy="catalog-product-kind-label"
          defaultValue={editor.productType}
          onChange={(event) =>
            actions.onProductType(event.currentTarget.value === 'digital' ? 'digital' : 'physical')
          }
          options={[
            { value: 'physical', label: 'Produto físico' },
            { value: 'digital', label: 'Produto digital' },
          ]}
        />
      </FieldShell>
      <div class="grid gap-4 sm:grid-cols-[minmax(0,14rem)_auto] sm:items-start">
        <PricingField kind="product" editor={editor} actions={actions} />
        <PriceFields kind="product" values={editor.values} hidden={free} />
      </div>
      <div class="flex flex-col gap-1.5">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <label for="catalog-product-checkout" class="text-sm font-medium text-pz-ink">
            {linkLabel}
          </label>
          <label class="flex cursor-pointer items-center gap-2 text-[13px] text-pz-muted">
            <input
              type="checkbox"
              name="no_checkout_url"
              defaultChecked={editor.noCheckout}
              onChange={(event) => actions.onNoCheckout(event.currentTarget.checked)}
              class="h-4 w-4 accent-[var(--pz-primary)]"
            />
            {`O produto não possui ${linkLabel.toLocaleLowerCase('pt-BR')}`}
          </label>
        </div>
        <input
          id="catalog-product-checkout"
          type="url"
          name="checkout_url"
          maxLength={2048}
          placeholder="https://"
          defaultValue={editor.values.checkout_url}
          disabled={editor.noCheckout}
          class={cx(controlClass, 'h-11')}
        />
      </div>
      <label class="flex flex-col gap-1.5" hidden={!editor.noCheckout}>
        <span class="text-sm font-medium text-pz-ink">
          {productInstructionsLabel(free ? 'free' : 'paid')}
        </span>
        <textarea
          name="payment_instructions"
          maxLength={productPaymentInstructionsLimit}
          rows={3}
          defaultValue={editor.values.payment_instructions}
          disabled={!editor.noCheckout}
          class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
        />
      </label>
      {!digital && (
        <div class="flex items-center gap-1.5">
          <label class="flex cursor-pointer items-center gap-2 text-sm text-pz-ink">
            <input
              id="catalog-product-custom-delivery"
              type="checkbox"
              checked={editor.customDelivery}
              onChange={(event) => actions.onCustomDelivery(event.currentTarget.checked)}
              class="h-4 w-4 accent-[var(--pz-primary)]"
            />
            Este produto tem uma condição de entrega diferente
          </label>
          <HelpButton title="Condição de entrega" text={productHelp.physical} />
        </div>
      )}
      {/* Escondido e desativado (fora do envio) quando o físico segue as Configurações; o texto fica guardado. */}
      <FieldShell
        id="catalog-product-fulfillment"
        label={fulfillment}
        help={digital ? productHelp.digital : undefined}
        hidden={!showFulfillment}
      >
        <textarea
          id="catalog-product-fulfillment"
          name="fulfillment"
          maxLength={1000}
          rows={3}
          defaultValue={editor.values.fulfillment}
          disabled={!showFulfillment}
          placeholder={
            digital ? undefined : 'Ex.: Só retirada no local; feito sob encomenda em até 10 dias.'
          }
          class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
        />
      </FieldShell>
    </PanelSection>
  );
}

function ServiceFields({
  editor,
  actions,
  refs,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const paid = editor.pricing === 'paid';
  const free = editor.pricing === 'free';
  const details = paid && editor.advance;
  return (
    <>
      <PanelSection title="Atendimento">
        <div class="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <FieldShell id="catalog-service-duration" label="Duração em minutos">
            <FilteredInput
              id="catalog-service-duration"
              name="duration"
              inputMode="numeric"
              pattern="[0-9]{1,3}"
              maxLength={3}
              required
              placeholder="30"
              defaultValue={editor.values.duration}
              chars={/^[0-9]+$/}
              format={/^[0-9]{0,3}$/}
            />
          </FieldShell>
          <FieldShell id="catalog-service-modality" label="Modalidade">
            <SelectControl
              id="catalog-service-modality"
              name="modality"
              labelledBy="catalog-service-modality-label"
              required
              data-required-message="Selecione a modalidade do serviço."
              defaultValue={editor.values.modality}
              options={[
                { value: '', label: 'Selecione' },
                { value: 'presencial', label: 'Presencial' },
                { value: 'online', label: 'Online' },
                { value: 'ambos', label: 'Presencial e Online' },
              ]}
            />
          </FieldShell>
        </div>
      </PanelSection>
      <PanelSection title="Pagamento">
        <div class="grid gap-4 sm:grid-cols-[minmax(0,14rem)_auto] sm:items-start">
          <PricingField
            kind="service"
            editor={editor}
            actions={actions}
            help={editor.pricingHelp}
          />
          <PriceFields kind="service" values={editor.values} hidden={free} required={paid} />
        </div>
        <div
          class="flex flex-col gap-4 border-t border-pz-line pt-4"
          data-service-payment
          hidden={!paid}
        >
          <FieldShell
            id="catalog-service-advance"
            label="O pagamento deste serviço é feito de forma antecipada?"
            class="sm:max-w-md"
          >
            <SelectControl
              id="catalog-service-advance"
              name="advance_payment"
              labelledBy="catalog-service-advance-label"
              defaultValue={editor.advance ? 'yes' : 'no'}
              disabled={!paid}
              onChange={(event) => actions.onAdvance(event.currentTarget.value === 'yes')}
              options={[
                { value: 'no', label: 'Não' },
                { value: 'yes', label: 'Sim' },
              ]}
            />
          </FieldShell>
          <div class="flex flex-col gap-4" data-service-payment-details hidden={!details}>
            <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
              <legend class="mb-2 p-0 text-sm font-medium text-pz-ink">
                Formas de pagamento antecipado
              </legend>
              <div class="flex flex-wrap gap-x-5 gap-y-2">
                {servicePaymentMethods.map((method) => (
                  <label
                    key={method}
                    class="flex cursor-pointer items-center gap-2 text-sm text-pz-ink"
                  >
                    <input
                      type="checkbox"
                      name="payment_methods"
                      value={method}
                      defaultChecked={editor.paymentMethods.includes(method)}
                      disabled={!details}
                      class="h-4 w-4 accent-[var(--pz-primary)]"
                    />
                    {method}
                  </label>
                ))}
              </div>
            </fieldset>
            <label class="flex flex-col gap-1.5">
              <span class="text-sm font-medium text-pz-ink">
                Detalhe como funciona esse pagamento
              </span>
              <textarea
                name="payment_instructions"
                maxLength={servicePaymentInstructionsLimit}
                rows={3}
                placeholder="Ex.: cobramos 30% por Pix para reservar. O restante é pago no dia do atendimento."
                defaultValue={editor.values.payment_instructions}
                disabled={!details}
                class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
              />
            </label>
          </div>
        </div>
      </PanelSection>
      {editor.professionals && (
        <fieldset class="m-0 flex min-w-0 flex-col gap-3 rounded-xl border border-pz-line bg-pz-panel p-5">
          <legend class="float-left mb-1 w-full p-0 text-base font-semibold text-pz-ink">
            Profissionais que atendem
          </legend>
          <div id="catalogProfessionals" class="flex flex-col gap-2.5">
            {editor.professionals.length ? (
              editor.professionals.map((pro) => (
                <label
                  key={pro.id}
                  class="flex cursor-pointer items-center gap-2.5 text-sm text-pz-ink"
                >
                  <input
                    type="checkbox"
                    name="professional"
                    value={String(pro.id)}
                    defaultChecked={pro.checked}
                    ref={(el) => {
                      if (!refs) return;
                      if (el) refs.professionalInputs.set(pro.id, el);
                      else if (refs.professionalInputs.get(pro.id)?.isConnected === false)
                        refs.professionalInputs.delete(pro.id);
                    }}
                    class="h-4 w-4 accent-[var(--pz-primary)]"
                  />
                  {pro.name}
                </label>
              ))
            ) : (
              <p class="m-0 text-sm text-pz-muted">
                Nenhum profissional cadastrado ainda. Cadastre quem faz este serviço: sem isso, a IA
                não consegue agendá-lo.
              </p>
            )}
          </div>
          {editor.agenda ? (
            <Button
              id="catalogCreateProfessional"
              variant="ghost"
              class="-ml-2 self-start"
              onClick={(event) => actions.onCreateProfessional(event.currentTarget)}
            >
              Cadastrar profissional
            </Button>
          ) : (
            <p class="m-0 text-[13px] text-pz-muted">
              Habilite a Agenda em Configurações para cadastrar profissionais.
            </p>
          )}
        </fieldset>
      )}
    </>
  );
}

function EditorFields({
  editor,
  actions,
  refs,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const help = editor.kind === 'service' ? serviceHelp : productHelp;
  const id = (name: string) => `catalog-${editor.kind}-${name}`;
  return (
    <div class="flex flex-col gap-5">
      <PanelSection title="Informações">
        <FieldShell id={id('name')} label="Nome" help={help.name}>
          <input
            id={id('name')}
            type="text"
            name="name"
            maxLength={120}
            required
            defaultValue={editor.values.name}
            class={cx(controlClass, 'h-11 sm:max-w-md')}
          />
        </FieldShell>
        <FieldShell id={id('note')} label="Descrição" help={help.description}>
          <textarea
            id={id('note')}
            name="note"
            rows={3}
            maxLength={1000}
            defaultValue={editor.values.note}
            class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
          />
        </FieldShell>
      </PanelSection>
      {editor.kind === 'product' ? (
        <ProductFields editor={editor} actions={actions} />
      ) : (
        <ServiceFields editor={editor} actions={actions} refs={refs} />
      )}
    </div>
  );
}

/** O formulário fica sempre montado; cada abertura recomeça os campos (`session`). */
function Editor({
  editor,
  actions,
  refs,
}: {
  editor?: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  return (
    <section
      id="catalogEditor"
      aria-labelledby="catalogEditorHeading"
      hidden={!editor}
      class="mx-auto flex w-full max-w-3xl flex-col gap-5"
    >
      <h2
        id="catalogEditorHeading"
        ref={(el) => {
          if (refs) refs.editorHeading = el;
        }}
        tabindex={-1}
        class="m-0 text-[28px] font-semibold leading-tight tracking-tight text-pz-ink focus:outline-none"
      >
        {editor?.title}
      </h2>
      <form
        id="catalogForm"
        ref={(el) => {
          if (refs) refs.form = el;
        }}
        class="flex flex-col gap-5"
        onInput={actions.onDirty}
        onChange={actions.onDirty}
        onSubmit={(event) => {
          event.preventDefault();
          actions.onSubmit();
        }}
      >
        {editor && (
          <EditorFields key={editor.session} editor={editor} actions={actions} refs={refs} />
        )}
        <p
          id="catalogError"
          ref={(el) => {
            if (refs) refs.error = el;
          }}
          role="alert"
          tabindex={-1}
          hidden={!editor?.error}
          class="m-0 rounded-lg bg-pz-danger-soft px-4 py-3 text-sm text-pz-danger focus:outline-none"
        >
          {editor?.error}
        </p>
        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-pz-line pt-4">
          <Button id="cancelCatalogEdit" variant="ghost" onClick={actions.onCancel}>
            Cancelar
          </Button>
          <Button
            id="saveCatalogItem"
            type="submit"
            variant="primary"
            disabled={editor?.writing}
            buttonRef={(el) => {
              if (refs) refs.saveButton = el;
            }}
          >
            Salvar
          </Button>
        </div>
      </form>
    </section>
  );
}

/** Catálogo do negócio: listas de produtos e serviços e o cadastro de cada item. */
export function CatalogScreen({
  state,
  actions,
  refs,
}: {
  state: CatalogScreenState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  return (
    <div class="flex flex-col gap-5">
      <nav
        id="catalogTabs"
        aria-label="Catálogo"
        hidden={Boolean(state.editor)}
        class="flex gap-1 border-b border-pz-line"
      >
        <CatalogTabs section={state.section} />
      </nav>
      <Button
        id="catalogReturn"
        variant="ghost"
        class="-ml-2 self-start"
        hidden={!state.returnVisible}
        onClick={actions.onReturn}
      >
        Voltar à regra
      </Button>
      <Directory state={state} actions={actions} refs={refs} />
      <Editor editor={state.editor} actions={actions} refs={refs} />
    </div>
  );
}
