import type { WorkspaceIntegration } from '../../integrations/integrations-contract';
import { showToast } from '../core/feedback';
import { apiJson } from '../core/fetch';

// Link de pagamento mandado pelo painel (pedidos e orçamentos), com o Mercado Pago ligado.

/** O botão "Mandar link" só aparece com o Mercado Pago conectado. */
export async function paymentLinksAvailable(): Promise<boolean> {
  try {
    const data = await apiJson<{ integrations: WorkspaceIntegration[] }>('/api/integrations');
    return data.integrations.some(
      (item) => item.provider === 'mercadopago' && item.status === 'connected',
    );
  } catch {
    return false;
  }
}

export function sendPaymentLink(subjectType: 'order' | 'quote', subjectId: string) {
  return apiJson<{ url: string; sent: boolean }>(
    '/api/payments/link',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subject_type: subjectType,
        subject_id: subjectId,
      }),
    },
    'Não deu para mandar o link agora.',
  );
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
