import { signal } from '@preact/signals';

export const emptyCheckout = {
  open: false,
  title: '',
  cycleLabel: '',
  summary: '',
  effective: '',
  status: '',
  showElement: false,
  canSubmit: false,
  submitLabel: 'Concluir pagamento',
};
export const checkoutDialog = signal({ ...emptyCheckout });
export const emptyPaymentMethod = { open: false, status: '', showElement: false, canSubmit: false };
export const paymentMethodDialog = signal({ ...emptyPaymentMethod });
