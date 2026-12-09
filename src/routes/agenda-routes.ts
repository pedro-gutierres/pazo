import type { RequestPortalContext } from '../account';
import { refreshCalendarBusyForDay } from '../app/integrations-calendar';
import { requireSession } from '../app/workspace-session';
import { canStillOperate } from '../app/workspace-readiness';
import {
  agendaBlockBody,
  agendaDeleteBody,
  attendanceOutcomeBody,
  checkAgendaConflict,
  createAgendaAppointment,
  createAgendaBlock,
  createAppointmentBody,
  createProfessionalBody,
  listAgendaAppointments,
  listAgendaBlocks,
  listPendingAgendaAttendance,
  listProfessionalsDirectory,
  modifyProfessional,
  parseAppointmentConflictQuery,
  parseAppointmentRange,
  registerProfessional,
  removeAgendaAppointment,
  removeAgendaBlock,
  removeProfessional,
  runDayBeforeConfirmations,
  submitAttendanceOutcome,
  updateAgendaAppointment,
  updateAppointmentBody,
  updateProfessionalBody,
  type AppointmentConflictResponse,
  type AppointmentsListResponse,
  type ProfessionalsListResponse,
} from '../agenda';
import { startIntegrationDeliveries } from '../crm';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody, readOptionalJsonBody } from '../shared/http';
import { logError, resolveRequestId } from '../shared/log';
import type { Env } from '../shared/types';

const agendaBodyLimit = 32 * 1024;

async function readDeleteId(request: Request, url: URL) {
  const body = await readOptionalJsonBody(request, agendaDeleteBody, agendaBodyLimit);
  const query = url.searchParams.get('id');
  const id = body?.id ?? (query && /^\d+$/.test(query) ? Number(query) : 0);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(400, undefined, 'id obrigatório');
  return id;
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
  if (url.pathname === '/api/professionals') {
    const auth = await requireSession(request, env, portal);
    const { tenantId } = auth.session;

    if (request.method === 'GET') {
      const activeOnly = url.searchParams.get('active_only') === '1';
      return jsonResponse(
        (await listProfessionalsDirectory(
          env.DB,
          auth.tenant,
          activeOnly,
        )) satisfies ProfessionalsListResponse,
      );
    }
    if (!auth.canManageWorkspace)
      return jsonResponse({ error: 'Acesso exclusivo à administração do negócio.' }, 403);
    if (request.method === 'POST') {
      const body = await readJsonBody(request, createProfessionalBody, agendaBodyLimit);
      return guardRoute(tenantId, request, url, 'Erro ao cadastrar profissional.', async () =>
        jsonResponse(await registerProfessional(env.DB, auth.tenant, body)),
      );
    }
    if (request.method === 'PATCH') {
      const body = await readJsonBody(request, updateProfessionalBody, agendaBodyLimit);
      return guardRoute(tenantId, request, url, 'Erro ao atualizar profissional.', async () =>
        jsonResponse(await modifyProfessional(env.DB, auth.tenant, body)),
      );
    }
    if (request.method === 'DELETE') {
      const id = await readDeleteId(request, url);
      return guardRoute(tenantId, request, url, 'Erro ao excluir profissional.', async () =>
        jsonResponse(await removeProfessional(env.DB, auth.tenant, id)),
      );
    }
    return jsonResponse({ error: 'Método não permitido' }, 405);
  }

  if (url.pathname === '/api/appointments') {
    const auth = await requireSession(request, env, portal);
    const { tenantId } = auth.session;

    if (request.method === 'GET') {
      const range = parseAppointmentRange(url.searchParams);
      return jsonResponse(
        (await listAgendaAppointments(env.DB, tenantId, range)) satisfies AppointmentsListResponse,
      );
    }
    if (request.method === 'POST') {
      const body = await readJsonBody(request, createAppointmentBody, agendaBodyLimit);
      return guardRoute(tenantId, request, url, 'Erro ao criar agendamento.', async () => {
        await refreshCalendarBusyForDay(env, tenantId, body.scheduledAt, true);
        const result = await createAgendaAppointment({
          db: env.DB,
          tenant: auth.tenant,
          userId: auth.session.userId,
          input: body,
        });
        if (!result.success) return jsonResponse({ error: result.error, conflict: true }, 409);
        startIntegrationDeliveries(env, ctx, tenantId);
        return jsonResponse({ success: true, id: result.id });
      });
    }
    if (request.method === 'PATCH') {
      const body = await readJsonBody(request, updateAppointmentBody, agendaBodyLimit);
      return guardRoute(tenantId, request, url, 'Erro ao atualizar agendamento.', async () => {
        await refreshCalendarBusyForDay(env, tenantId, body.scheduledAt, true);
        const result = await updateAgendaAppointment({
          db: env.DB,
          tenant: auth.tenant,
          input: body,
        });
        if (!result.success) return jsonResponse({ error: result.error, conflict: true }, 409);
        if (result.confirmed) startIntegrationDeliveries(env, ctx, tenantId);
        return jsonResponse({ success: true });
      });
    }
    if (request.method === 'DELETE') {
      const id = await readDeleteId(request, url);
      return guardRoute(tenantId, request, url, 'Erro ao excluir agendamento.', async () =>
        jsonResponse(await removeAgendaAppointment(env.DB, tenantId, id)),
      );
    }
    return jsonResponse({ error: 'Método não permitido' }, 405);
  }

  if (url.pathname === '/api/appointments/conflict') {
    const auth = await requireSession(request, env, portal);
    if (request.method !== 'GET') return jsonResponse({ error: 'Método não permitido' }, 405);
    const query = parseAppointmentConflictQuery(url.searchParams);
    await refreshCalendarBusyForDay(env, auth.session.tenantId, query.date, false);
    return jsonResponse(
      (await checkAgendaConflict(env.DB, auth.tenant, query)) satisfies AppointmentConflictResponse,
    );
  }

  if (url.pathname === '/api/appointments/attendance') {
    const auth = await requireSession(request, env, portal);
    if (request.method === 'GET') {
      return jsonResponse(await listPendingAgendaAttendance(env.DB, auth.tenant));
    }
    if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido' }, 405);
    const body = await readJsonBody(request, attendanceOutcomeBody, agendaBodyLimit);
    const result = await submitAttendanceOutcome({
      db: env.DB,
      tenant: auth.tenant,
      userId: auth.session.userId,
      input: body,
    });
    if (result.sale) startIntegrationDeliveries(env, ctx, auth.session.tenantId);
    return jsonResponse({ ok: true, ...result });
  }

  if (url.pathname === '/api/appointments/run-confirmations' && request.method === 'POST') {
    const auth = await requireSession(request, env, portal);
    const { tenantId } = auth.session;
    return guardRoute(tenantId, request, url, 'Erro ao disparar confirmações.', async () =>
      jsonResponse({
        success: true,
        ...(await runDayBeforeConfirmations(env, canStillOperate, tenantId)),
      }),
    );
  }

  if (url.pathname === '/api/agenda/blocks') {
    const auth = await requireSession(request, env, portal);
    if (request.method === 'GET') {
      return jsonResponse(await listAgendaBlocks(env.DB, auth.tenant.id));
    }
    if (request.method === 'DELETE') {
      if (!auth.canManageWorkspace || auth.tenant.active !== 1) {
        return jsonResponse(
          { error: 'Inicie a preparação da agenda com o acesso do responsável.' },
          403,
        );
      }
      const body = await readJsonBody(request, agendaDeleteBody, agendaBodyLimit);
      return jsonResponse(
        await removeAgendaBlock(env.DB, auth.tenant, auth.canManageWorkspace, body.id),
      );
    }
    if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido.' }, 405);
    if (!auth.canManageWorkspace || auth.tenant.active !== 1) {
      return jsonResponse(
        { error: 'Inicie a preparação da agenda com o acesso do responsável.' },
        403,
      );
    }
    const body = await readJsonBody(request, agendaBlockBody, agendaBodyLimit);
    return jsonResponse(
      await createAgendaBlock(env.DB, auth.tenant, auth.canManageWorkspace, body),
      201,
    );
  }

  return null;
}
