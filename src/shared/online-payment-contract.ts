// Cobrança online: a porta que `src/app/` entrega às ferramentas da IA quando o negócio tem um
// serviço de pagamento ligado (hoje, o Mercado Pago). Quem cobra não sabe qual serviço é: pede um
// link para o assunto e recebe o link, o valor e até quando ele vale.

export type OnlinePaymentSubject = 'order' | 'quote' | 'appointment';

/** Um item do que se cobra (ex.: cada produto do pedido e a entrega), em centavos. */
export interface PaymentItem {
  title: string;
  description?: string | null;
  quantity: number;
  unitCents: number;
}

export interface OnlinePaymentRequest {
  subjectType: OnlinePaymentSubject;
  subjectId: string;
  /** O que o cliente vê no pagamento (ex.: "Pedido #12", "Sinal · Corte"). */
  subjectName: string;
  amountCents: number;
  contactId: string | null;
  conversationId: string | null;
  /** Itens que somam `amountCents`; se não somarem, o serviço recebe um item só com o nome. */
  items?: PaymentItem[];
}

/** O que o dono do assunto diz para cobrar de novo (botão "Mandar link" do painel). */
export interface PaymentSubjectInfo {
  subjectName: string;
  amountCents: number;
  contactId: string | null;
  conversationId: string | null;
  items?: PaymentItem[];
}

export interface OnlinePaymentLink {
  url: string;
  amountCents: number;
  /** Fim da validade em ISO-8601 (UTC). */
  expiresAt: string;
  /** Quanto tempo o link vale, já em palavras para a IA repetir ("30 minutos", "24 horas"). */
  validFor: string;
}

/** Pix direto: o Mercado Pago exige o e-mail que o próprio cliente passou. */
export interface OnlinePaymentPixRequest extends OnlinePaymentRequest {
  payerEmail: string;
  /** Nome que o cliente deu no pedido (vai como primeiro nome do pagador). */
  payerName?: string | null;
}

export interface OnlinePaymentPix {
  /** Código copia e cola: vai sozinho numa mensagem, nunca pela IA. */
  code: string;
  amountCents: number;
  expiresAt: string;
  validFor: string;
}

export interface OnlinePaymentPort {
  /** Validade do link deste assunto, em minutos (o pedido vale menos que sinal e orçamento). */
  validityMinutes(subjectType: OnlinePaymentSubject): number;
  /** Cria (ou reaproveita) a cobrança do assunto e devolve o link. `null` quando não deu. */
  requestLink(input: OnlinePaymentRequest): Promise<OnlinePaymentLink | null>;
  /** Cria (ou reaproveita) a cobrança do assunto e o Pix direto. `null` quando não deu. */
  requestPix(input: OnlinePaymentPixRequest): Promise<OnlinePaymentPix | null>;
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

/** O que a IA recebe com o Pix: o código não vai junto (sai sozinho, logo depois da resposta). */
export function onlinePixPayload(pix: OnlinePaymentPix) {
  return {
    payment_valid_for: pix.validFor,
    payment_instruction: `O código Pix copia e cola vai sozinho numa mensagem logo depois da sua. Não escreva o código. Diga que vale ${pix.validFor}, que é só copiar e pagar no app do banco e que a confirmação chega sozinha aqui. Não peça comprovante.`,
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
