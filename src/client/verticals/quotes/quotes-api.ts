import type {
  QuoteActionInput,
  QuoteRecord,
  QuotesAttendanceConfig,
  QuotesAttendanceInput,
} from '../../../shared/quotes-contract';
import { apiJson } from '../../core/fetch';

const jsonHeaders = { 'content-type': 'application/json' };

export type QuoteDelivery =
  | 'sent'
  | 'window_closed'
  | 'not_connected'
  | 'failed'
  | 'no_conversation';

export interface QuoteActionResponse {
  quote: QuoteRecord;
  delivery?: QuoteDelivery;
  message?: string;
}

export const quotesApi = {
  listQuotes() {
    return apiJson<{ quotes: QuoteRecord[]; total: number }>(
      '/api/quotes',
      undefined,
      'Não consegui carregar os orçamentos agora.',
    );
  },

  act(quoteId: string, input: QuoteActionInput) {
    return apiJson<QuoteActionResponse>(
      `/api/quotes/${encodeURIComponent(quoteId)}`,
      { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui atualizar o orçamento.',
    );
  },

  resolvePayment(chargeId: string, confirm: boolean) {
    return apiJson<{ ok: boolean }>(
      '/api/payments/charges',
      {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ id: chargeId, confirm }),
      },
      'Não consegui atualizar o pagamento agora.',
    );
  },

  getAttendance() {
    return apiJson<{ attendance: QuotesAttendanceConfig; configured: boolean }>(
      '/api/quotes/attendance',
      undefined,
      'Não consegui carregar os ajustes de orçamento.',
    );
  },

  saveAttendance(input: QuotesAttendanceInput) {
    return apiJson<{ attendance: QuotesAttendanceConfig }>(
      '/api/quotes/attendance',
      { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui salvar os ajustes de orçamento.',
    );
  },
};
