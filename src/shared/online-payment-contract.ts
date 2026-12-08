// Cobrança online: a porta que `src/app/` entrega às ferramentas da IA quando o negócio tem um
// serviço de pagamento ligado (hoje, o Mercado Pago). Quem cobra não sabe qual serviço é: pede um
// link para o assunto e recebe o link, o valor e até quando ele vale.

export type OnlinePaymentSubject = 'order' | 'quote' | 'appointment';

export interface OnlinePaymentRequest {
  subjectType: OnlinePaymentSubject;
  subjectId: string;
  /** O que o cliente vê no pagamento (ex.: "Pedido #12", "Sinal · Corte"). */
  subjectName: string;
  amountCents: number;
  contactId: string | null;
  conversationId: string | null;
}

/** O que o dono do assunto diz para cobrar de novo (botão "Mandar link" do painel). */
export interface PaymentSubjectInfo {
  subjectName: string;
  amountCents: number;
  contactId: string | null;
  conversationId: string | null;
}

export interface OnlinePaymentLink {
  url: string;
  amountCents: number;
  /** Fim da validade em ISO-8601 (UTC). */
  expiresAt: string;
  /** Quanto tempo o link vale, já em palavras para a IA repetir ("30 minutos", "24 horas"). */
  validFor: string;
}

export interface OnlinePaymentPort {
  /** Validade do link deste assunto, em minutos (o pedido vale menos que sinal e orçamento). */
  validityMinutes(subjectType: OnlinePaymentSubject): number;
  /** Cria (ou reaproveita) a cobrança do assunto e devolve o link. `null` quando não deu. */
  requestLink(input: OnlinePaymentRequest): Promise<OnlinePaymentLink | null>;
}

/** O que a IA recebe junto do resultado da ferramenta para mandar ao cliente. */
export function onlinePaymentPayload(link: OnlinePaymentLink) {
  return {
    payment_link: link.url,
    payment_valid_for: link.validFor,
    payment_instruction:
      'Mande o link de pagamento exatamente como veio. Diga que aceita Pix e cartão e que a confirmação chega sozinha aqui na conversa. Não peça comprovante.',
  };
}

/** Validade em palavras curtas. */
export function paymentValidityLabel(minutes: number): string {
  if (minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return days === 1 ? '24 horas' : `${days} dias`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? '1 hora' : `${hours} horas`;
  }
  return `${minutes} minutos`;
}
