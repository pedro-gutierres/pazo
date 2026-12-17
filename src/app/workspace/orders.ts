import { ordersOperations } from '../runtime/verticals-registry';

// Fachada da camada de composição (`src/app/`) para a vertical Pedidos (`orders`).
// Rotas HTTP e outros coordenadores de `src/app/` importam daqui, mantendo `verticals-registry.ts`
// como o único ponto de importação de `src/verticals/`.

export const getOrdersAttendanceState = ordersOperations.getAttendanceState;
export const saveOrdersAttendanceConfig = ordersOperations.saveAttendanceConfig;
export const listOrdersDeliveryZones = ordersOperations.listDeliveryZones;
export const saveOrdersDeliveryZone = ordersOperations.saveDeliveryZone;
export const removeOrdersDeliveryZone = ordersOperations.removeDeliveryZone;
export const listMenuOptionGroups = ordersOperations.listOptionGroups;
export const saveMenuOptionGroup = ordersOperations.saveOptionGroup;
export const removeMenuOptionGroup = ordersOperations.removeOptionGroup;
export const listWorkspaceOrders = ordersOperations.listOrders;
export const createManualOrder = ordersOperations.createManualOrder;
export const advanceOrderStatus = ordersOperations.advanceOrderStatus;
export const settleOrderCharge = ordersOperations.settleOrderCharge;
export const seedOrdersAttendanceStatement = ordersOperations.seedAttendanceStatement;
export const saveOrdersPix = ordersOperations.savePix;
