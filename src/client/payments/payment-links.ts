import { integrationRoutes } from '../../integrations/integrations-contract';
import { showToast } from '../core/feedback';
import { paymentRoutes } from '../../payments/charges-contract';
import { callApi } from '../core/api-client';

// Link de pagamento mandado pelo painel (pedidos e orçamentos), com o Mercado Pago ligado.

/** O botão "Mandar link" só aparece com o Mercado Pago conectado. */
export async function paymentLinksAvailable(): Promise<boolean> {
  try {
    const data = await callApi(integrationRoutes.list);
    return data.integrations.some(
      (item) => item.provider === 'mercadopago' && item.status === 'connected',
    );
  } catch {
    return false;
  }
}

export function sendPaymentLink(subjectType: 'order' | 'quote', subjectId: string) {
  return callApi(paymentRoutes.sendLink, {
    body: { subject_type: subjectType, subject_id: subjectId },
    fallbackError: 'Não deu para mandar o link agora.',
  });
}

/** A conversa está fechada há mais de 24 h: o link vai para a área de transferência. */
export async function copyPaymentLink(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    showToast(
      'O cliente não escreve há mais de um dia. Copiei o link para você mandar.',
      'emerald',
    );
  } catch {
    showToast(`Mande este link ao cliente: ${url}`, 'emerald');
  }
}
