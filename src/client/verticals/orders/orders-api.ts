import {
  orderRoutes,
  orderSettingsRoutes,
  type OrderStatus,
} from '../../../shared/orders-contract';
import type { RouteRequest } from '../../../shared/api-contract';
import { callApi } from '../../core/api-client';

type Body<Route extends keyof typeof orderSettingsRoutes> =
  RouteRequest<(typeof orderSettingsRoutes)[Route]> extends { body: infer Input } ? Input : never;

export const ordersApi = {
  listOrders: () =>
    callApi(orderRoutes.list, { fallbackError: 'Não consegui carregar os pedidos agora.' }),

  createOrder: (body: RouteRequest<typeof orderRoutes.create>['body']) =>
    callApi(orderRoutes.create, { body, fallbackError: 'Não consegui anotar o pedido.' }),

  advanceStatus: (id: string, status: OrderStatus) =>
    callApi(orderRoutes.setStatus, {
      params: { id },
      body: { status },
      fallbackError: 'Não consegui atualizar o status do pedido.',
    }),

  getAttendance: () =>
    callApi(orderSettingsRoutes.attendance, {
      fallbackError: 'Não consegui carregar os ajustes de pedidos.',
    }),

  saveAttendance: (body: Body<'saveAttendance'>) =>
    callApi(orderSettingsRoutes.saveAttendance, {
      body,
      fallbackError: 'Não consegui salvar os ajustes de pedidos.',
    }),

  savePix: (body: Body<'savePix'>) =>
    callApi(orderSettingsRoutes.savePix, {
      body,
      fallbackError: 'Não foi possível salvar o Pix.',
    }),

  listZones: () =>
    callApi(orderSettingsRoutes.listZones, {
      fallbackError: 'Não consegui carregar os bairros de entrega.',
    }),

  createZone: (body: Body<'createZone'>) =>
    callApi(orderSettingsRoutes.createZone, {
      body,
      fallbackError: 'Não consegui adicionar o bairro de entrega.',
    }),

  deleteZone: (id: string) =>
    callApi(orderSettingsRoutes.removeZone, {
      params: { id },
      fallbackError: 'Não consegui remover o bairro de entrega.',
    }),

  listOptionGroups: (catalogItemId: string) =>
    callApi(orderSettingsRoutes.listOptions, {
      query: { catalog_item_id: catalogItemId },
      fallbackError: 'Não consegui carregar as opções do cardápio.',
    }),

  createOptionGroup: (body: Body<'createOptions'>) =>
    callApi(orderSettingsRoutes.createOptions, {
      body,
      fallbackError: 'Não consegui salvar o grupo de opções.',
    }),

  updateOptionGroup: (id: string, body: Body<'updateOptions'>) =>
    callApi(orderSettingsRoutes.updateOptions, {
      params: { id },
      body,
      fallbackError: 'Não consegui atualizar o grupo de opções.',
    }),

  deleteOptionGroup: (id: string) =>
    callApi(orderSettingsRoutes.removeOptions, {
      params: { id },
      fallbackError: 'Não consegui remover o grupo de opções.',
    }),
};
