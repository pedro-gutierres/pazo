import {
  GROWTH_ADDONS,
  type GrowthAddonDefinition,
  type GrowthAddonId,
  VERTICAL_IDS,
  type VerticalDefinition,
  type VerticalId,
} from '../../shared/vertical-contract';
import { agendaVertical } from '../../verticals/agenda';
import { consultiveVertical } from '../../verticals/consultive';
import {
  advanceOrderStatus,
  createManualOrder,
  getOrdersAttendanceState,
  listMenuOptionGroups,
  listOrdersDeliveryZones,
  listWorkspaceOrders,
  eraseOrdersBusiness,
  ordersVertical,
  removeMenuOptionGroup,
  removeOrdersDeliveryZone,
  saveMenuOptionGroup,
  saveOrdersAttendanceConfig,
  saveOrdersDeliveryZone,
  saveOrdersHours,
  saveOrdersPix,
  seedOrdersAttendanceStatement,
  orderPaymentSubject,
  settleOrderCharge,
} from '../../verticals/orders';
import {
  applyQuoteAction,
  getQuotesAttendanceState,
  listWorkspaceQuotes,
  eraseQuotesBusiness,
  quotesVertical,
  runQuoteFollowUps,
  saveQuotesAttendanceConfig,
  saveQuotesPix,
  seedQuotesAttendanceStatement,
  quotePaymentSubject,
  settleQuoteCharge,
} from '../../verticals/quotes';
import { eraseStoreBusiness, storeVertical } from '../../verticals/store';

export const VERTICALS_REGISTRY: Record<VerticalId, VerticalDefinition> = {
  agenda: agendaVertical,
  consultive: consultiveVertical,
  store: storeVertical,
  orders: ordersVertical,
  quotes: quotesVertical,
};

export const ordersOperations = {
  getAttendanceState: getOrdersAttendanceState,
  saveAttendanceConfig: saveOrdersAttendanceConfig,
  savePix: saveOrdersPix,
  saveHours: saveOrdersHours,
  listDeliveryZones: listOrdersDeliveryZones,
  saveDeliveryZone: saveOrdersDeliveryZone,
  removeDeliveryZone: removeOrdersDeliveryZone,
  listOptionGroups: listMenuOptionGroups,
  saveOptionGroup: saveMenuOptionGroup,
  removeOptionGroup: removeMenuOptionGroup,
  listOrders: listWorkspaceOrders,
  createManualOrder,
  advanceOrderStatus,
  settleOrderCharge,
  paymentSubject: orderPaymentSubject,
  seedAttendanceStatement: seedOrdersAttendanceStatement,
};

export const quotesOperations = {
  getAttendanceState: getQuotesAttendanceState,
  saveAttendanceConfig: saveQuotesAttendanceConfig,
  savePix: saveQuotesPix,
  listQuotes: listWorkspaceQuotes,
  applyAction: applyQuoteAction,
  runFollowUps: runQuoteFollowUps,
  settleCharge: settleQuoteCharge,
  paymentSubject: quotePaymentSubject,
  seedAttendanceStatement: seedQuotesAttendanceStatement,
};

/** O que cada vertical apaga de um negócio excluído de vez. */
export const verticalBusinessErasers = [
  eraseOrdersBusiness,
  eraseQuotesBusiness,
  eraseStoreBusiness,
] as const;

export function getVertical(id: VerticalId): VerticalDefinition {
  return VERTICALS_REGISTRY[id];
}

export function listVerticals(): readonly VerticalDefinition[] {
  return VERTICAL_IDS.map((id) => VERTICALS_REGISTRY[id]);
}

export function getGrowthAddon(id: GrowthAddonId): GrowthAddonDefinition {
  return GROWTH_ADDONS[id];
}

export function listRegisteredGrowthAddons(): readonly GrowthAddonDefinition[] {
  return Object.values(GROWTH_ADDONS);
}
