import type { PartialInputHTMLAttributes } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  type CatalogCurrency,
  catalogCurrencies,
  formatCatalogPrice,
  parseCatalogPriceToCents,
  productFulfillmentLabel,
  productInstructionsLabel,
  productLinkLabel,
  productPaymentInstructionsLimit,
  servicePaymentInstructionsLimit,
  servicePaymentMethods,
} from '../../catalog/catalog-contract';
import {
  Button,
  controlClass,
  cx,
  FieldShell,
  HelpButton,
  PanelSection,
  SelectControl,
} from '../components';
import {
  type CatalogEditorState,
  type CatalogScreenActions,
  type CatalogScreenRefs,
  type OfferForm,
  orderItemHelp,
  productHelp,
} from './catalog-types';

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

const DEPOSIT_PERCENTS = [20, 30, 50, 100] as const;

/** Opções de sinal: nada antes, uma parte ou tudo antes (mantém um valor salvo fora da lista). */
function depositOptions(current: number) {
  const percents = [...new Set([...DEPOSIT_PERCENTS, ...(current > 0 ? [current] : [])])].sort(
    (a, b) => a - b,
  );
  return [
    { value: '0', label: 'Não, paga no dia' },
    ...percents.map((percent) => ({
      value: String(percent),
      label: percent >= 100 ? 'Sim, o valor todo' : `Sim, ${percent}% de sinal`,
    })),
  ];
}

export function PriceFields({
  kind,
  values,
  hidden,
  required,
  currency: showCurrency = true,
  onPriceInput,
}: {
  kind: OfferForm;
  values: Record<string, string>;
  hidden?: boolean;
  required?: boolean;
  /** Pedidos são sempre em reais: sem a escolha da moeda. */
  currency?: boolean;
  onPriceInput?: (value: string) => void;
}) {
  const price = `catalog-${kind}-price`;
  const currency = `catalog-${kind}-currency`;
  return (
    <div
      class={cx('grid gap-3', showCurrency && 'grid-cols-[minmax(0,10rem)_6.5rem]')}
      data-catalog-price
      hidden={hidden}
    >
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
          onInput={(event) => onPriceInput?.(event.currentTarget.value)}
        />
      </FieldShell>
      {showCurrency && (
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
      )}
    </div>
  );
}

function PricingField({
  kind,
  editor,
  actions,
  help,
}: {
  kind: OfferForm;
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
          ...(kind === 'service' ? [] : [{ value: '', label: 'Selecione' }]),
          { value: 'paid', label: 'Pago' },
          { value: 'free', label: 'Gratuito' },
          ...(kind === 'service' ? [{ value: '', label: 'A combinar' }] : []),
        ]}
      />
    </FieldShell>
  );
}

export function ProductFields({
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
          {!editor.requiresCheckoutLink && (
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
          )}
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

export function ServiceFields({
  editor,
  actions,
  refs,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
  refs?: CatalogScreenRefs;
}) {
  const paid = editor.pricing === 'paid';
  const _free = editor.pricing === 'free';
  const details = paid && editor.deposit > 0;
  const priceKey = `${editor.session}:${editor.values.price ?? ''}`;
  const lastPriceKey = useRef(priceKey);
  const [livePrice, setLivePrice] = useState(editor.values.price ?? '');
  if (lastPriceKey.current !== priceKey) {
    lastPriceKey.current = priceKey;
    if (livePrice !== (editor.values.price ?? '')) setLivePrice(editor.values.price ?? '');
  }
  const parsedCents = parseCatalogPriceToCents(livePrice);
  const depositCents =
    details && parsedCents && parsedCents > 0
      ? Math.round((parsedCents * editor.deposit) / 100)
      : null;
  return (
    <>
      <PanelSection title="Pagamento">
        <div class="grid gap-4 sm:grid-cols-[minmax(0,14rem)_auto] sm:items-start">
          <PricingField
            kind="service"
            editor={editor}
            actions={actions}
            help={editor.pricingHelp}
          />
          <PriceFields
            kind="service"
            values={editor.values}
            hidden={!paid}
            required={paid}
            onPriceInput={setLivePrice}
          />
        </div>
        {!paid && editor.deposit > 0 && (
          <p
            id="catalogServiceDepositClearedNotice"
            role="status"
            class="m-0 rounded-lg bg-pz-attention-soft p-3 text-[13px] text-pz-attention"
          >
            Serviços gratuitos ou sem preço fixo não cobram sinal; o sinal anterior será removido ao
            salvar.
          </p>
        )}
        <div
          class="flex flex-col gap-4 border-t border-pz-line pt-4"
          data-service-payment
          hidden={!paid}
        >
          <FieldShell
            id="catalog-service-deposit"
            label="Cobra antes para reservar o horário?"
            class="sm:max-w-md"
          >
            <SelectControl
              id="catalog-service-deposit"
              name="deposit_percent"
              labelledBy="catalog-service-deposit-label"
              defaultValue={String(editor.deposit)}
              disabled={!paid}
              onChange={(event) => actions.onDeposit(Number(event.currentTarget.value) || 0)}
              options={depositOptions(editor.deposit)}
            />
          </FieldShell>
          {details && depositCents !== null && (
            <p id="catalogServiceDepositPreview" class="m-0 text-[13px] text-pz-muted">
              Prévia do sinal ({editor.deposit}%):{' '}
              <strong class="font-medium text-pz-ink">
                {formatCatalogPrice({
                  price_cents: depositCents,
                  currency: (editor.values.currency || 'BRL') as CatalogCurrency,
                })}
              </strong>
            </p>
          )}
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
          <FieldShell
            id="catalog-service-return"
            label="Chamar de volta depois de quantos dias?"
            class="sm:col-span-2 sm:max-w-xs"
          >
            <FilteredInput
              id="catalog-service-return"
              name="return_after_days"
              inputMode="numeric"
              pattern="[0-9]{1,3}"
              maxLength={3}
              placeholder="Deixe vazio se não tem retorno"
              defaultValue={editor.values.return_after_days ?? ''}
              chars={/^[0-9]+$/}
              format={/^[0-9]{0,3}$/}
            />
          </FieldShell>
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

/** Item de pedido (cardápio ou produto da loja de bairro): preço e as opções do item. */
export function OrderItemFields({
  editor,
  actions,
}: {
  editor: CatalogEditorState;
  actions: CatalogScreenActions;
}) {
  const byOption = editor.priceType === 'by_option';
  return (
    <PanelSection title="Preço">
      <div class="grid gap-4 sm:grid-cols-[minmax(0,14rem)_auto] sm:items-start">
        <FieldShell
          id="catalog-order_item-price-type"
          label="Como cobra"
          help={orderItemHelp.priceType}
          helpSymbol="i"
        >
          <SelectControl
            id="catalog-order_item-price-type"
            name="price_type"
            labelledBy="catalog-order_item-price-type-label"
            defaultValue={editor.priceType ?? 'fixed'}
            onChange={(event) =>
              actions.onPriceType(event.currentTarget.value === 'by_option' ? 'by_option' : 'fixed')
            }
            options={[
              { value: 'fixed', label: 'Preço fixo' },
              { value: 'by_option', label: 'Pelas opções' },
            ]}
          />
        </FieldShell>
        <PriceFields
          kind="order_item"
          values={editor.values}
          hidden={byOption}
          required={!byOption}
          currency={false}
        />
      </div>
    </PanelSection>
  );
}
