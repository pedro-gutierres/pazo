import type { RequestPortalContext } from '../account';
import {
  agendaBlockRoutes,
  appointmentRoutes,
  checkAgendaConflict,
  createAgendaAppointment,
  createAgendaBlock,
  listAgendaAppointments,
  listAgendaBlocks,
  listPendingAgendaAttendance,
  listProfessionalsDirectory,
  modifyProfessional,
  parseAppointmentConflictQuery,
  parseAppointmentRange,
  professionalRoutes,
  registerProfessional,
  removeAgendaAppointment,
  removeAgendaBlock,
  removeProfessional,
  runDayBeforeConfirmations,
  submitAttendanceOutcome,
  updateAgendaAppointment,
} from '../agenda';
import { refreshCalendarBusyForDay } from '../app/integrations/integrations-calendar';
import { canStillOperate, loadCommercialAccess } from '../app/workspace/workspace-readiness';
import { startIntegrationDeliveries } from '../crm';
import { AppError } from '../shared/errors';
import { jsonResponse } from '../shared/http';
import { logError, resolveRequestId } from '../shared/log';
import type { Env } from '../shared/types';
import {
  assertModuleEnabled,
  requireWorkspaceAuth,
  requireWorkspaceManager,
  type WorkspaceRouteContext,
} from './route-auth';
import {
  matchRoute,
  readRouteBody,
  readRouteQuery,
  routeResponse,
  unmatchedRoute,
} from './route-io';

/** Um pedido já autorizado, com tudo que as três partes da Agenda usam. */
interface AgendaCall {
  request: Request;
  env: Env;
  url: URL;
  ctx: ExecutionContext | undefined;
  auth: WorkspaceRouteContext;
}

async function guardRoute(
  tenantId: string,
  request: Request,
  url: URL,
  fallbackError: string,
  action: () => Promise<Response>,
) {
  try {
    return await action();
  } catch (err) {
    if (err instanceof AppError) throw err;
    logError('API_ROUTE_FAILED', {
      request_id: resolveRequestId(request),
      tenant_id: tenantId,
      error: err,
      details: { method: request.method, route: url.pathname },
    });
    return jsonResponse({ error: fallbackError }, 500);
  }
}

export async function handleAgendaRoutes(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  const people = url.pathname === professionalRoutes.list.path;
  const blocks = url.pathname === agendaBlockRoutes.list.path;
  const unmatched = unmatchedRoute(
    people ? professionalRoutes : blocks ? agendaBlockRoutes : appointmentRoutes,
    request,
    url,
  );
  if (unmatched) return unmatched;
  const manage =
    url.pathname === appointmentRoutes.runConfirmations.path ||
    (request.method !== 'GET' && (people || blocks));
  const auth = manage
    ? await requireWorkspaceManager(request, env, portal)
    : await requireWorkspaceAuth(request, env, portal);
  if (!people) assertModuleEnabled(auth.access.modules.agenda, 'A Agenda está desativada.');
  const call = { request, env, url, ctx, auth };
  if (people) return handleProfessionals(call);
  return blocks ? handleBlocks(call) : handleAppointments(call);
}

async function handleProfessionals({ request, env, url, auth }: AgendaCall) {
  const { tenant } = auth;
  if (matchRoute(professionalRoutes.list, request, url)) {
    const activeOnly = readRouteQuery(professionalRoutes.list, url).active_only === '1';
    return routeResponse(
      professionalRoutes.list,
      await listProfessionalsDirectory(env.DB, tenant, activeOnly),
    );
  }
  if (matchRoute(professionalRoutes.create, request, url)) {
    const body = await readRouteBody(professionalRoutes.create, request);
    return guardRoute(tenant.id, request, url, 'Erro ao cadastrar profissional.', async () =>
      routeResponse(professionalRoutes.create, await registerProfessional(env.DB, tenant, body)),
    );
  }
  if (matchRoute(professionalRoutes.update, request, url)) {
    const body = await readRouteBody(professionalRoutes.update, request);
    return guardRoute(tenant.id, request, url, 'Erro ao atualizar profissional.', async () =>
      routeResponse(professionalRoutes.update, await modifyProfessional(env.DB, tenant, body)),
    );
  }
  const { id } = await readRouteBody(professionalRoutes.remove, request);
  return guardRoute(tenant.id, request, url, 'Erro ao excluir profissional.', async () =>
    routeResponse(professionalRoutes.remove, await removeProfessional(env.DB, tenant, id)),
  );
}

async function handleBlocks({ request, env, url, auth }: AgendaCall) {
  const { tenant, canManageWorkspace } = auth;
  if (matchRoute(agendaBlockRoutes.list, request, url))
    return routeResponse(agendaBlockRoutes.list, await listAgendaBlocks(env.DB, tenant.id));
  if (matchRoute(agendaBlockRoutes.remove, request, url)) {
    const { id } = await readRouteBody(agendaBlockRoutes.remove, request);
    const removed = await removeAgendaBlock(env.DB, tenant, canManageWorkspace, id);
    return routeResponse(agendaBlockRoutes.remove, removed);
  }
  const body = await readRouteBody(agendaBlockRoutes.create, request);
  const created = await createAgendaBlock(env.DB, tenant, canManageWorkspace, body);
  return routeResponse(agendaBlockRoutes.create, created, 201);
}

async function handleAppointments({ request, env, url, ctx, auth }: AgendaCall) {
  const { tenant } = auth;
  const { userId } = auth.session;
  const tenantId = tenant.id;

  if (matchRoute(appointmentRoutes.list, request, url)) {
    const range = parseAppointmentRange(url.searchParams);
    const list = await listAgendaAppointments(env.DB, tenantId, range);
    return routeResponse(appointmentRoutes.list, list);
  }
  if (matchRoute(appointmentRoutes.create, request, url)) {
    const input = await readRouteBody(appointmentRoutes.create, request);
    return guardRoute(tenantId, request, url, 'Erro ao criar agendamento.', async () => {
      await refreshCalendarBusyForDay(env, tenantId, input.scheduledAt, true);
      const result = await createAgendaAppointment({ db: env.DB, tenant, userId, input });
      if (!result.success) return jsonResponse({ error: result.error, conflict: true }, 409);
      startIntegrationDeliveries(env, ctx, tenantId);
      return routeResponse(appointmentRoutes.create, { success: true, id: result.id });
    });
  }
  if (matchRoute(appointmentRoutes.update, request, url)) {
    const input = await readRouteBody(appointmentRoutes.update, request);
    return guardRoute(tenantId, request, url, 'Erro ao atualizar agendamento.', async () => {
      await refreshCalendarBusyForDay(env, tenantId, input.scheduledAt, true);
      const result = await updateAgendaAppointment({ db: env.DB, tenant, input });
      if (!result.success) return jsonResponse({ error: result.error, conflict: true }, 409);
      if (result.confirmed) startIntegrationDeliveries(env, ctx, tenantId);
      return routeResponse(appointmentRoutes.update, { success: true });
    });
  }
  if (matchRoute(appointmentRoutes.remove, request, url)) {
    const { id } = await readRouteBody(appointmentRoutes.remove, request);
    return guardRoute(tenantId, request, url, 'Erro ao excluir agendamento.', async () =>
      routeResponse(appointmentRoutes.remove, await removeAgendaAppointment(env.DB, tenantId, id)),
    );
  }
  if (matchRoute(appointmentRoutes.checkConflict, request, url)) {
    const query = parseAppointmentConflictQuery(url.searchParams);
    await refreshCalendarBusyForDay(env, tenantId, query.date, false);
    const conflict = await checkAgendaConflict(env.DB, tenant, query);
    return routeResponse(appointmentRoutes.checkConflict, conflict);
  }
  if (matchRoute(appointmentRoutes.listAttendance, request, url)) {
    const lists = await listPendingAgendaAttendance(env.DB, tenant);
    return routeResponse(appointmentRoutes.listAttendance, lists);
  }
  if (matchRoute(appointmentRoutes.answerAttendance, request, url)) {
    const input = await readRouteBody(appointmentRoutes.answerAttendance, request);
    const result = await submitAttendanceOutcome({ db: env.DB, tenant, userId, input });
    if (result.sale) startIntegrationDeliveries(env, ctx, tenantId);
    return routeResponse(appointmentRoutes.answerAttendance, { ok: true, ...result });
  }
  if (!(await loadCommercialAccess(env.DB, tenant, 'whatsapp')).can_operate)
    throw new AppError(
      403,
      'FORBIDDEN',
      'Ative o atendimento automático para enviar confirmações.',
    );
  return guardRoute(tenantId, request, url, 'Erro ao disparar confirmações.', async () =>
    routeResponse(appointmentRoutes.runConfirmations, {
      success: true,
      ...(await runDayBeforeConfirmations(env, canStillOperate, tenantId)),
    }),
  );
}
