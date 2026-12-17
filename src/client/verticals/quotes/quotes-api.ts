import { quoteRoutes } from '../../../shared/quotes-contract';
import type { RouteRequest } from '../../../shared/api-contract';
import { callApi } from '../../core/api-client';

export const quotesApi = {
  listQuotes: () =>
    callApi(quoteRoutes.list, { fallbackError: 'Não consegui carregar os orçamentos agora.' }),

  act: (id: string, body: RouteRequest<typeof quoteRoutes.act>['body']) =>
    callApi(quoteRoutes.act, {
      params: { id },
      body,
      fallbackError: 'Não consegui atualizar o orçamento.',
    }),

  getAttendance: () =>
    callApi(quoteRoutes.attendance, {
      fallbackError: 'Não consegui carregar os ajustes de orçamento.',
    }),

  saveAttendance: (body: RouteRequest<typeof quoteRoutes.saveAttendance>['body']) =>
    callApi(quoteRoutes.saveAttendance, {
      body,
      fallbackError: 'Não consegui salvar os ajustes de orçamento.',
    }),

  savePix: (body: RouteRequest<typeof quoteRoutes.savePix>['body']) =>
    callApi(quoteRoutes.savePix, { body, fallbackError: 'Não foi possível salvar o Pix.' }),
};
