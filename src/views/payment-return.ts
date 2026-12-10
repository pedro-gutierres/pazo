import { PAZO_UI_SCRIPT } from './brand';
import { pub, publicHead } from './public-page';

export type PaymentReturnResult = 'success' | 'failure' | 'pending';

/** Endereço público de cada volta (o mesmo que vai em `config.online` da order). */
export const PAYMENT_RETURN_PATHS: Readonly<Record<string, PaymentReturnResult>> = {
  '/pagamento/concluido': 'success',
  '/pagamento/nao-concluido': 'failure',
  '/pagamento/pendente': 'pending',
};

const TEXTS: Record<PaymentReturnResult, { title: string; lead: string }> = {
  success: {
    title: 'Pagamento feito!',
    lead: 'A confirmação chega na conversa. Pode fechar esta página.',
  },
  failure: {
    title: 'O pagamento não foi concluído',
    lead: 'Volte para a conversa e peça um novo link.',
  },
  pending: {
    title: 'Falta pouco',
    lead: 'Assim que o pagamento for aprovado, a confirmação chega na conversa.',
  },
};

/** Página para onde o cliente volta depois de pagar pelo link do Mercado Pago. */
export function paymentReturnHtml(result: PaymentReturnResult): string {
  const text = TEXTS[result];
  return `${publicHead(`${text.title} | Pazo`)}
<body class="${pub.body}">
<main class="${pub.main}">
  <div class="${pub.intro}">
    <h1 class="${pub.title}">${text.title}</h1>
    <p class="${pub.lead}">${text.lead}</p>
  </div>
</main>
${PAZO_UI_SCRIPT}</body></html>`;
}
