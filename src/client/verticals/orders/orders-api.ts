import type {
  DeliveryZoneInput,
  ManualOrderInput,
  OptionGroupInput,
  OrderDeliveryZone,
  OrderOptionGroup,
  OrderRecord,
  OrdersAttendanceConfig,
  OrdersAttendanceInput,
  OrderStatus,
} from '../../../shared/orders-contract';
import { apiJson } from '../../core/fetch';

const jsonHeaders = { 'content-type': 'application/json' };

export const ordersApi = {
  listOrders(status?: OrderStatus) {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiJson<{ orders: OrderRecord[]; total: number }>(
      `/api/orders${query}`,
      undefined,
      'Não consegui carregar os pedidos agora.',
    );
  },

  createOrder(input: ManualOrderInput) {
    return apiJson<{ order: OrderRecord }>(
      '/api/orders',
      { method: 'POST', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui anotar o pedido.',
    );
  },

  advanceStatus(orderId: string, status: OrderStatus) {
    return apiJson<{ order: OrderRecord }>(
      `/api/orders/${encodeURIComponent(orderId)}/status`,
      { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify({ status }) },
      'Não consegui atualizar o status do pedido.',
    );
  },

  resolvePayment(chargeId: string, confirm: boolean, value?: number) {
    return apiJson<{ ok: boolean }>(
      '/api/payments/charges',
      {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ id: chargeId, confirm, ...(value != null ? { value } : {}) }),
      },
      'Não consegui atualizar o pagamento agora.',
    );
  },

  getAttendance() {
    return apiJson<{
      attendance: OrdersAttendanceConfig;
      configured: boolean;
      zones: OrderDeliveryZone[];
    }>('/api/orders/attendance', undefined, 'Não consegui carregar os ajustes de pedidos.');
  },

  saveAttendance(input: OrdersAttendanceInput) {
    return apiJson<{ attendance: OrdersAttendanceConfig }>(
      '/api/orders/attendance',
      { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui salvar os ajustes de pedidos.',
    );
  },

  listZones() {
    return apiJson<{ zones: OrderDeliveryZone[] }>(
      '/api/orders/zones',
      undefined,
      'Não consegui carregar os bairros de entrega.',
    );
  },

  createZone(input: DeliveryZoneInput) {
    return apiJson<{ zone: OrderDeliveryZone }>(
      '/api/orders/zones',
      { method: 'POST', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui adicionar o bairro de entrega.',
    );
  },

  updateZone(zoneId: string, input: DeliveryZoneInput) {
    return apiJson<{ zone: OrderDeliveryZone }>(
      `/api/orders/zones/${encodeURIComponent(zoneId)}`,
      { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui atualizar o bairro de entrega.',
    );
  },

  deleteZone(zoneId: string) {
    return apiJson<{ ok: true }>(
      `/api/orders/zones/${encodeURIComponent(zoneId)}`,
      { method: 'DELETE' },
      'Não consegui remover o bairro de entrega.',
    );
  },

  listOptionGroups(catalogItemId?: string) {
    const query = catalogItemId ? `?catalog_item_id=${encodeURIComponent(catalogItemId)}` : '';
    return apiJson<{ groups: OrderOptionGroup[] }>(
      `/api/orders/options${query}`,
      undefined,
      'Não consegui carregar as opções do cardápio.',
    );
  },

  createOptionGroup(input: OptionGroupInput) {
    return apiJson<{ group: OrderOptionGroup }>(
      '/api/orders/options',
      { method: 'POST', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui salvar o grupo de opções.',
    );
  },

  updateOptionGroup(groupId: string, input: OptionGroupInput) {
    return apiJson<{ group: OrderOptionGroup }>(
      `/api/orders/options/${encodeURIComponent(groupId)}`,
      { method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(input) },
      'Não consegui atualizar o grupo de opções.',
    );
  },

  deleteOptionGroup(groupId: string) {
    return apiJson<{ ok: true }>(
      `/api/orders/options/${encodeURIComponent(groupId)}`,
      { method: 'DELETE' },
      'Não consegui remover o grupo de opções.',
    );
  },
};
