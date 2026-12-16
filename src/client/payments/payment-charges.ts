import { paymentRoutes } from '../../payments/charges-contract';
import { callApi } from '../core/api-client';

/** Confirma ou descarta um pagamento que o cliente disse ter feito. `value` é em reais. */
export function resolveCharge(id: string, confirm: boolean, value?: number) {
  return callApi(paymentRoutes.resolveCharge, {
    body: { id, confirm, value },
    fallbackError: 'Não consegui atualizar o pagamento agora.',
  });
}
