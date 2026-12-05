import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { cx } from '../components';
import { pz } from '../../views/inbox/pz-classes';
import { checkoutDialog, paymentMethodDialog } from './dialog-state';
import { closeBillingCheckoutModal, submitBillingCheckout } from './checkout';
import { closePaymentMethodModal, submitPaymentMethodModal } from './payment-method';

interface PaymentDialogProps {
  kind: 'checkout' | 'payment-method';
  open: boolean;
  title: string;
  badge?: string;
  status: string;
  showElement: boolean;
  submitLabel: string;
  canSubmit: boolean;
  close: () => void;
  submit: () => void;
  children?: ComponentChildren;
}

/**
 * Janela da Stripe. O elemento de pagamento é montado pela Stripe dentro de
 * `#billingPaymentElement`/`#billingSetupElement`; o Preact não mexe nos filhos que não criou.
 */
function PaymentDialog(props: PaymentDialogProps) {
  const checkout = props.kind === 'checkout';
  const prefix = checkout ? 'billingCheckout' : 'billingPaymentMethod';
  const element = checkout ? 'billingPaymentElement' : 'billingSetupElement';
  const { open, close } = props;
  const card = useRef<HTMLDivElement>(null);
  // A janela recebe o foco ao abrir: o Esc e o Tab passam a valer dentro dela.
  useEffect(() => {
    if (open) card.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    <div
      id={prefix + 'Modal'}
      role="dialog"
      aria-modal="true"
      aria-labelledby={prefix + 'Title'}
      class={cx(
        'fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs',
        !open && 'hidden',
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
    >
      <div ref={card} tabIndex={-1} class={`${pz.dialogCard} max-w-lg focus:outline-none`}>
        <div class={pz.dialogHead}>
          <div class="flex min-w-0 items-center gap-2.5">
            <h3 id={prefix + 'Title'} class={`${pz.dialogTitle} truncate`}>
              {props.title}
            </h3>
            {checkout && (
              <span
                id="billingCheckoutCycleBadge"
                class={cx(
                  'inline-flex h-[22px] shrink-0 items-center rounded bg-pz-soft px-2 text-xs font-medium text-pz-muted',
                  !props.badge && 'hidden',
                )}
              >
                {props.badge}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label={checkout ? 'Fechar pagamento' : 'Fechar atualização de cartão'}
            data-billing-close={props.kind}
            class={pz.iconButton}
            onClick={close}
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </button>
        </div>
        <div class={pz.dialogBody}>
          {props.children}
          <p
            id={prefix + 'Status'}
            class="m-0 text-[13px] text-pz-muted empty:hidden"
            role="status"
          >
            {props.status}
          </p>
          <div id={element + 'Wrap'} class={cx(!props.showElement && 'hidden')}>
            <div id={element} class="min-h-[140px]" />
          </div>
          <div class={pz.dialogFoot}>
            <button
              type="button"
              data-billing-close={props.kind}
              class={pz.secondary}
              onClick={close}
            >
              Cancelar
            </button>
            <button
              type="button"
              id={prefix + 'Submit'}
              class={pz.primary}
              disabled={!props.canSubmit}
              onClick={props.submit}
            >
              {props.submitLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const closeCheckout = () => closeBillingCheckoutModal();
const submitCheckout = () => void submitBillingCheckout();
const closePaymentMethod = () => closePaymentMethodModal();
const submitPaymentMethod = () => void submitPaymentMethodModal();

/** As duas janelas de pagamento, desenhadas a partir dos sinais de `dialog-state.ts`. */
export function BillingDialogs() {
  const checkout = checkoutDialog.value;
  const method = paymentMethodDialog.value;
  return (
    <>
      <PaymentDialog
        kind="checkout"
        open={checkout.open}
        title={checkout.title}
        badge={checkout.cycleLabel}
        status={checkout.status}
        showElement={checkout.showElement}
        submitLabel={checkout.submitLabel}
        canSubmit={checkout.canSubmit}
        close={closeCheckout}
        submit={submitCheckout}
      >
        <div
          id="billingCheckoutSummaryBox"
          class={cx(
            'flex flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3.5',
            !checkout.summary && 'hidden',
          )}
        >
          <p id="billingCheckoutSummary" class="m-0 text-sm font-semibold text-pz-ink">
            {checkout.summary}
          </p>
          <p id="billingCheckoutEffective" class="m-0 text-[13px] text-pz-muted">
            {checkout.effective}
          </p>
        </div>
      </PaymentDialog>
      <PaymentDialog
        kind="payment-method"
        open={method.open}
        title="Atualizar meio de pagamento"
        status={method.status}
        showElement={method.showElement}
        submitLabel="Salvar cartão"
        canSubmit={method.canSubmit}
        close={closePaymentMethod}
        submit={submitPaymentMethod}
      />
    </>
  );
}
