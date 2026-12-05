// Aba Plano: o estado e o desenho ficam em billing/overview.ts; as janelas de pagamento, em
// billing/checkout.ts e billing/payment-method.ts.
import { registerScreen } from '../core/screens';
import { loadBilling } from './billing-overview';

registerScreen('plan', () => loadBilling());

// Ao voltar da Stripe pelo botão "voltar", a página sai do cache sem recarregar os dados.
window.addEventListener('pageshow', (event) => {
  if (event.persisted && document.body.dataset.view === 'plan') void loadBilling();
});
