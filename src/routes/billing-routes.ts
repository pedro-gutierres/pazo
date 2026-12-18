import {
  acceptNewOffer,
  type BillingOwner,
  billingRoutes,
  changeMainPaymentMethod,
  checkoutPlan,
  confirmPaymentMethodChange,
  confirmPlanCheckout,
  deletePaymentMethod,
  getBillingPayments,
  getBillingSummary,
  openStripePortal,
  previewNewOffer,
  previewPlan,
  selectFreePlan,
  setPlanRenewal,
  startPaymentMethodChange,
  undoScheduledChange,
} from '../billing';
import type { ApiRoute, RouteReply } from '../shared/api-contract';
import { AppError } from '../shared/errors';
import type { DispatchContext } from './dispatcher';
import { requireBillingOwner } from './route-auth';
import { matchRoute, readRouteBody, routeResponse, unmatchedRoute } from './route-io';

const reply = <R extends ApiRoute>(route: R, data: RouteReply<R>) =>
  routeResponse(route, data, 200, { 'Cache-Control': 'no-store' });

export async function handleBillingRoutes({
  request,
  env,
  url,
  portal,
}: DispatchContext): Promise<Response> {
  const routes = billingRoutes;
  // Só o titular chega até aqui; para os demais, nem os endereços da cobrança aparecem.
  const { tenant, user } = await requireBillingOwner(request, env, portal);
  const unmatched = unmatchedRoute(routes, request, url);
  if (unmatched) return unmatched;
  const owner: BillingOwner = { env, tenant, userId: tenant.owner_user_id ?? user.id };

  if (matchRoute(routes.summary, request, url))
    return reply(routes.summary, await getBillingSummary(env, tenant, owner.userId));
  if (matchRoute(routes.payments, request, url))
    return reply(routes.payments, await getBillingPayments(env, tenant));
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    throw new AppError(415, undefined, 'Envie os dados em JSON.');

  if (matchRoute(routes.preview, request, url)) {
    const body = await readRouteBody(routes.preview, request);
    return reply(routes.preview, await previewPlan(owner, body));
  }
  if (matchRoute(routes.checkout, request, url)) {
    const body = await readRouteBody(routes.checkout, request);
    return reply(routes.checkout, await checkoutPlan(owner, body, url));
  }
  if (matchRoute(routes.confirm, request, url)) {
    const { session_id } = await readRouteBody(routes.confirm, request);
    return reply(routes.confirm, await confirmPlanCheckout(owner, session_id));
  }
  if (matchRoute(routes.confirmPaymentMethod, request, url)) {
    const { setup_intent_id } = await readRouteBody(routes.confirmPaymentMethod, request);
    return reply(
      routes.confirmPaymentMethod,
      await confirmPaymentMethodChange(owner, setup_intent_id),
    );
  }
  if (matchRoute(routes.setMainPaymentMethod, request, url)) {
    const { id } = await readRouteBody(routes.setMainPaymentMethod, request);
    return reply(routes.setMainPaymentMethod, await changeMainPaymentMethod(owner, id));
  }
  if (matchRoute(routes.removePaymentMethod, request, url)) {
    const { id } = await readRouteBody(routes.removePaymentMethod, request);
    return reply(routes.removePaymentMethod, await deletePaymentMethod(owner, id));
  }
  if (matchRoute(routes.setRenewal, request, url)) {
    const { enabled } = await readRouteBody(routes.setRenewal, request);
    return reply(routes.setRenewal, await setPlanRenewal(owner, enabled));
  }
  if (matchRoute(routes.previewOffer, request, url)) {
    const { id } = await readRouteBody(routes.previewOffer, request);
    return reply(routes.previewOffer, await previewNewOffer(owner, id));
  }
  if (matchRoute(routes.acceptOffer, request, url)) {
    const body = await readRouteBody(routes.acceptOffer, request);
    return reply(routes.acceptOffer, await acceptNewOffer(owner, body));
  }

  if (matchRoute(routes.selectFree, request, url))
    return reply(routes.selectFree, await selectFreePlan(owner));
  if (matchRoute(routes.startPaymentMethod, request, url))
    return reply(routes.startPaymentMethod, await startPaymentMethodChange(owner));
  if (matchRoute(routes.undoChange, request, url))
    return reply(routes.undoChange, await undoScheduledChange(owner));
  return reply(routes.openPortal, await openStripePortal(env, tenant, url));
}
