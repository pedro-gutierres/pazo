import type { ComponentChildren } from 'preact';
import type { BillingInvoice, SavedPaymentMethod } from '../../billing/billing-contract';
import { pz } from '../../shared/pz-classes';
import { Badge, type BadgeTone, cx } from '../components';
import { AddRow, listClass, RowMenu, rowClass, rowLinkClass } from '../components/row-list';
import type { BillingScreenActions, BillingScreenState } from './billing-types';
import { planDay, planMoney } from './format';

const brands: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'Amex',
  elo: 'Elo',
  hipercard: 'Hipercard',
  diners: 'Diners',
  discover: 'Discover',
};

const brandName = (method: SavedPaymentMethod) =>
  method.kind === 'link' ? 'Link' : (brands[method.brand ?? ''] ?? 'Cartão');

export const methodName = (method: SavedPaymentMethod) =>
  method.last4 ? `${brandName(method)} final ${method.last4}` : brandName(method);

/** Validade do cartão; vale até o último dia do mês impresso. */
export function cardExpiry(method: SavedPaymentMethod, now = new Date()) {
  if (!method.exp_month || !method.exp_year) return null;
  const expired = now >= new Date(method.exp_year, method.exp_month, 1);
  const date = `${String(method.exp_month).padStart(2, '0')}/${String(method.exp_year).slice(-2)}`;
  return { expired, text: expired ? `Venceu em ${date}` : `Vence em ${date}` };
}

function CardRow({
  method,
  actions,
}: {
  method: SavedPaymentMethod;
  actions: BillingScreenActions;
}) {
  const expiry = cardExpiry(method);
  const items = [
    ...(method.main
      ? []
      : [{ label: 'Usar como principal', onSelect: () => actions.setMainCard(method) }]),
    ...(method.removable ? [{ label: 'Remover', onSelect: () => actions.removeCard(method) }] : []),
  ];
  return (
    <li class={cx(rowClass, 'gap-4')} data-payment-method={method.id}>
      <span
        aria-hidden="true"
        class="grid h-9 w-[4.5rem] shrink-0 place-items-center rounded-md border border-pz-line bg-pz-soft text-[10px] font-semibold text-pz-ink"
      >
        {brandName(method)}
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class="m-0 text-sm font-medium tabular-nums text-pz-ink">
          <span class="sr-only">{methodName(method)}</span>
          <span aria-hidden="true">
            {method.last4 ? `•••• ${method.last4}` : brandName(method)}
          </span>
        </p>
        {expiry && (
          <p class={cx('m-0 text-[13px]', expiry.expired ? 'text-pz-danger' : 'text-pz-muted')}>
            {expiry.text}
          </p>
        )}
      </div>
      {method.main && <Badge>Principal</Badge>}
      {items.length > 0 && (
        <RowMenu
          id={`payment-method-${method.id}`}
          label={`Opções de ${methodName(method)}`}
          items={items}
        />
      )}
    </li>
  );
}

const invoiceStates: Record<BillingInvoice['status'], { label: string; tone: BadgeTone }> = {
  paid: { label: 'Paga', tone: 'success' },
  open: { label: 'Em aberto', tone: 'attention' },
  uncollectible: { label: 'Não paga', tone: 'danger' },
};

function InvoiceRow({ invoice }: { invoice: BillingInvoice }) {
  const state = invoiceStates[invoice.status];
  const day = planDay(invoice.created_at);
  return (
    <li
      class={cx(rowClass, 'min-h-[60px] gap-3', invoice.url && rowLinkClass)}
      data-invoice={invoice.id}
    >
      {invoice.url ? (
        <a
          href={invoice.url}
          target="_blank"
          rel="noopener noreferrer"
          class="min-w-0 flex-1 text-sm text-pz-ink no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
          aria-label={`Abrir a fatura de ${day}`}
        >
          {day}
        </a>
      ) : (
        <span class="min-w-0 flex-1 text-sm text-pz-ink">{day}</span>
      )}
      <span class="text-sm tabular-nums text-pz-ink">{planMoney(invoice.amount)}</span>
      <Badge tone={state.tone}>{state.label}</Badge>
    </li>
  );
}

function Column({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <section id={id} class="flex min-w-0 flex-col gap-3" aria-labelledby={id + 'Title'}>
      <div class="flex min-h-6 items-center justify-between gap-3">
        <h3 id={id + 'Title'} class="m-0 text-base font-semibold text-pz-ink">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

const Placeholder = () => (
  <div class={`${pz.panel} flex flex-col gap-4 p-5`} aria-hidden="true">
    <span class="h-4 w-2/3 animate-pulse rounded bg-pz-soft motion-reduce:animate-none" />
    <span class="h-4 w-1/2 animate-pulse rounded bg-pz-soft motion-reduce:animate-none" />
  </div>
);

const Empty = ({ children }: { children: ComponentChildren }) => (
  <p class={`${pz.panel} m-0 p-5 text-sm text-pz-muted`}>{children}</p>
);

const textLink =
  'rounded text-[13px] font-medium text-pz-ink underline underline-offset-4 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

/** Cartões salvos e últimas faturas, lado a lado. */
export function PaymentsSection({
  state,
  actions,
}: {
  state: BillingScreenState;
  actions: BillingScreenActions;
}) {
  const { payments } = state;
  if (payments.status === 'failed')
    return (
      <section
        id="billingPaymentsFailed"
        class={`${pz.panel} flex flex-wrap items-center justify-between gap-3 p-5`}
        role="status"
      >
        <p class="m-0 text-sm text-pz-ink">Não consegui abrir seus cartões e faturas agora.</p>
        <button type="button" class={pz.secondary} onClick={actions.reloadPayments}>
          Tentar de novo
        </button>
      </section>
    );
  const data =
    payments.status === 'ready'
      ? payments.data
      : payments.status === 'none'
        ? { methods: [], invoices: [] }
        : null;
  return (
    <div
      id="billingPayments"
      class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2"
      aria-busy={!data}
    >
      <Column id="billingCards" title="Pagamento">
        {payments.status === 'none' ? (
          <Empty>O cartão entra quando você escolher um plano pago.</Empty>
        ) : data ? (
          <ul class={listClass}>
            {data.methods.map((method) => (
              <CardRow key={method.id} method={method} actions={actions} />
            ))}
            <AddRow
              id="billingAddCard"
              label="Adicionar cartão"
              onClick={() => actions.addCard()}
            />
          </ul>
        ) : (
          <Placeholder />
        )}
      </Column>
      <Column
        id="billingInvoices"
        title="Faturas"
        aside={
          state.data?.can_open_portal && (
            <button
              id="billingPortal"
              type="button"
              class={textLink}
              disabled={state.openingPortal || state.failed}
              onClick={actions.openPortal}
            >
              Ver todas
            </button>
          )
        }
      >
        {!data ? (
          <Placeholder />
        ) : data.invoices.length ? (
          <ul class={listClass}>
            {data.invoices.map((invoice) => (
              <InvoiceRow key={invoice.id} invoice={invoice} />
            ))}
          </ul>
        ) : (
          <Empty>Nenhuma fatura ainda.</Empty>
        )}
      </Column>
    </div>
  );
}
