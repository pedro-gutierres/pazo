import {
  type AppointmentService,
  describeAppointmentConflict,
  settledAppointmentStatuses,
} from '../agenda';
import {
  agendaDeleteBody,
  attendanceOutcomeBody,
  createAppointmentBody,
  createProfessionalBody,
  parseAppointmentConflictQuery,
  updateAppointmentBody,
  updateProfessionalBody,
  parseAppointmentRange,
} from '../agenda/agenda-contract';
import {
  bookableCatalogServices,
  professionalOffersService,
  catalogServices,
  type ProfessionalScope,
} from '../catalog/catalog';
import { tenantConfig } from '../account/access';
import type { Env, ProfessionalRecord } from '../shared/types';
import { getUserById } from '../account';
import {
  listAppointmentsBetween,
  getAppointmentById,
  checkAppointmentConflict,
  createAppointment,
  createAppointmentFromConversation,
  updateAppointmentDetails,
  deleteAppointment,
  listProfessionals,
  getProfessionalById,
  createProfessional,
  updateProfessional,
  deleteProfessional,
} from '../agenda';
import { requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { runDayBeforeConfirmations } from '../agenda/confirmations';
import {
  attendanceOutcomes,
  pendingAttendance,
  recordAttendanceOutcome,
} from '../agenda/attendance-outcome';
import { validReais } from '../crm/tracking-repo';
import { ensureSoloProfessionalId } from '../agenda/solo';
import { AppError } from '../shared/errors';
import { jsonResponse, readJsonBody, readOptionalJsonBody } from '../shared/http';
import { startIntegrationDeliveries } from '../crm/integration-deliveries';
import { logError } from '../shared/log';

const agendaBodyLimit = 32 * 1024;

async function readDeleteId(request: Request, url: URL) {
  const body = await readOptionalJsonBody(request, agendaDeleteBody, agendaBodyLimit);
  const query = url.searchParams.get('id');
  const id = body?.id ?? (query && /^\d+$/.test(query) ? Number(query) : 0);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(400, undefined, 'id obrigatório');
  return id;
}

function resolveCatalogScope(
  scope: ProfessionalScope | undefined,
  services: ReturnType<typeof catalogServices>,
): ProfessionalScope | Response | undefined {
  if (!scope) return;
  const { mode, ids } = scope;
  if (ids.some((id) => !services.some((service) => service.id === id)))
    return jsonResponse({ error: 'Selecione apenas serviços deste negócio.' }, 404);
  return { mode, ids: [...new Set(ids)] };
}

const professionalTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;

function normalizeProfessionalTime(value: string | null | undefined) {
  return typeof value === 'string' ? value.trim() || null : value;
}

function professionalHoursError(
  start: unknown,
  end: unknown,
  breakStart: unknown,
  breakEnd: unknown,
) {
  if (
    typeof start !== 'string' ||
    typeof end !== 'string' ||
    !professionalTime.test(start) ||
    !professionalTime.test(end) ||
    start >= end
  ) {
    return 'Informe um horário de atendimento válido, com início anterior ao fim.';
  }
  if (breakStart === null && breakEnd === null) return;
  if (breakStart === null || breakEnd === null) return 'Informe o início e o fim do almoço.';
  if (
    typeof breakStart !== 'string' ||
    typeof breakEnd !== 'string' ||
    !professionalTime.test(breakStart) ||
    !professionalTime.test(breakEnd) ||
    breakStart >= breakEnd
  ) {
    return 'Informe um intervalo de almoço válido, com início anterior ao fim.';
  }
  if (breakStart < start || breakEnd > end)
    return 'O intervalo de almoço deve ficar dentro do horário de atendimento.';
}

function appointmentServiceSnapshot(
  serviceId: string,
  config: string,
  professional: ProfessionalRecord,
): AppointmentService {
  return {
    id: serviceId,
    config,
    scope: professional.catalog_scope_json ?? null,
  };
}

export async function handleAgendaRoutes(
  request: Request,
  env: Env,
  url: URL,
  ctx?: ExecutionContext,
  portal?: RequestPortalContext,
): Promise<Response | null> {
  // -------------------------------------------------------------------------
  // APIS DE PROFISSIONAIS (DO NEGÓCIO LOGADO)
  // -------------------------------------------------------------------------
  if (url.pathname === '/api/professionals') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;
    const tenantId = auth.session.tenantId;
    if (request.method === 'GET') {
      const activeOnly = url.searchParams.get('active_only') === '1';
      const professionals = await listProfessionals(env.DB, tenantId, activeOnly);
      if (activeOnly) return jsonResponse({ professionals });
      const config = tenantConfig(auth.tenant);
      const services = bookableCatalogServices(config).map(({ id, name, duration }) => ({
        id,
        name,
        duration,
        professionalIds: professionals
          .filter(
            (professional) =>
              professional.active && professionalOffersService(professional, config, id),
          )
          .map((professional) => professional.id),
      }));
      return jsonResponse({ professionals, services });
    }

    if (request.method === 'POST') {
      if (tenantConfig(auth.tenant).team_structure === 'solo') {
        return jsonResponse(
          {
            error:
              'Este negócio está configurado como atendimento individual. Altere seus dados em Configurações do Negócio ou mude para equipe.',
          },
          409,
        );
      }
      const body = await readJsonBody(request, createProfessionalBody, agendaBodyLimit);
      try {
        const name = body.name?.trim();
        if (!name) {
          return jsonResponse({ error: 'Nome do profissional é obrigatório.' }, 400);
        }

        const startHour = normalizeProfessionalTime(body.startHour) ?? '08:00';
        const endHour = normalizeProfessionalTime(body.endHour) ?? '18:00';
        const breakStart = normalizeProfessionalTime(body.breakStart) ?? null;
        const breakEnd = normalizeProfessionalTime(body.breakEnd) ?? null;
        const hoursError = professionalHoursError(startHour, endHour, breakStart, breakEnd);
        if (hoursError) return jsonResponse({ error: hoursError }, 400);

        const workingDays = body.workingDays
          ? body.workingDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          : [1, 2, 3, 4, 5];
        if (workingDays.length === 0) {
          return jsonResponse({ error: 'Selecione pelo menos 1 dia de atendimento.' }, 400);
        }

        const catalogScope = resolveCatalogScope(
          body.catalogScope,
          catalogServices(tenantConfig(auth.tenant)),
        );
        if (catalogScope instanceof Response) return catalogScope;
        const id = await createProfessional(env.DB, tenantId, {
          name,
          croCrm: body.croCrm,
          workingDays,
          startHour,
          endHour,
          breakStart,
          breakEnd,
          catalogScope,
          color: body.color,
          active: body.active,
        });
        return jsonResponse({ success: true, id });
      } catch (err) {
        logError('API_ROUTE_FAILED', {
          tenant_id: tenantId,
          error: err,
          details: { method: 'POST', route: '/api/professionals' },
        });
        return jsonResponse({ error: 'Erro ao cadastrar profissional.' }, 500);
      }
    }

    if (request.method === 'PATCH') {
      if (tenantConfig(auth.tenant).team_structure === 'solo') {
        return jsonResponse(
          {
            error:
              'Este negócio está configurado como atendimento individual. Altere seus dados e horários em Configurações do Negócio.',
          },
          409,
        );
      }
      const body = await readJsonBody(request, updateProfessionalBody, agendaBodyLimit);
      try {
        if (!body.id) {
          return jsonResponse({ error: 'id obrigatório' }, 400);
        }

        if (body.workingDays?.length === 0) {
          return jsonResponse({ error: 'Selecione pelo menos 1 dia de atendimento.' }, 400);
        }

        const catalogScope = resolveCatalogScope(
          body.catalogScope,
          catalogServices(tenantConfig(auth.tenant)),
        );
        if (catalogScope instanceof Response) return catalogScope;
        const expected = body.expectedCatalogScope;
        const startHour = body.startHour?.trim();
        const endHour = body.endHour?.trim();
        const breakStart = normalizeProfessionalTime(body.breakStart);
        const breakEnd = normalizeProfessionalTime(body.breakEnd);
        let expectedHours: ProfessionalRecord | null = null;
        if ([startHour, endHour, breakStart, breakEnd].some((value) => value !== undefined)) {
          expectedHours = await getProfessionalById(env.DB, tenantId, body.id);
          if (!expectedHours) return jsonResponse({ error: 'Profissional não encontrado.' }, 404);
          const hoursError = professionalHoursError(
            startHour === undefined ? expectedHours.start_hour : startHour,
            endHour === undefined ? expectedHours.end_hour : endHour,
            breakStart === undefined ? expectedHours.break_start : breakStart,
            breakEnd === undefined ? expectedHours.break_end : breakEnd,
          );
          if (hoursError) return jsonResponse({ error: hoursError }, 400);
        }
        const updated = await updateProfessional(env.DB, tenantId, body.id, {
          ...body,
          startHour,
          endHour,
          breakStart,
          breakEnd,
          catalogScope,
          expectedHours: expectedHours ?? undefined,
        });
        if (!updated) {
          if (
            (expected || expectedHours) &&
            (await getProfessionalById(env.DB, tenantId, body.id))
          ) {
            return jsonResponse(
              { error: 'O cadastro deste profissional mudou. Reabra o cadastro antes de salvar.' },
              409,
            );
          }
          return jsonResponse({ error: 'Profissional não encontrado.' }, 404);
        }
        return jsonResponse({ success: true });
      } catch (err) {
        logError('API_ROUTE_FAILED', {
          tenant_id: tenantId,
          error: err,
          details: { method: 'PATCH', route: '/api/professionals' },
        });
        return jsonResponse({ error: 'Erro ao atualizar profissional.' }, 500);
      }
    }

    if (request.method === 'DELETE') {
      if (tenantConfig(auth.tenant).team_structure === 'solo') {
        return jsonResponse(
          {
            error:
              'Este negócio está configurado como atendimento individual. Mude para equipe em Configurações do Negócio para gerenciar profissionais.',
          },
          409,
        );
      }
      const id = await readDeleteId(request, url);
      try {
        if (!(await deleteProfessional(env.DB, tenantId, id)))
          return jsonResponse({ error: 'Profissional não encontrado.' }, 404);
        return jsonResponse({ success: true });
      } catch (err) {
        if (String(err).includes('PROFESSIONAL_IN_USE'))
          return jsonResponse(
            {
              error:
                'Este profissional possui consultas ou bloqueios. Reorganize os horários antes de remover; você também pode pausá-lo.',
            },
            409,
          );
        logError('API_ROUTE_FAILED', {
          tenant_id: tenantId,
          error: err,
          details: { method: 'DELETE', route: '/api/professionals' },
        });
        return jsonResponse({ error: 'Erro ao excluir profissional.' }, 500);
      }
    }

    return jsonResponse({ error: 'Método não permitido' }, 405);
  }

  // -------------------------------------------------------------------------
  // APIS DO CRM DE AGENDAMENTOS E PRÉ-AGENDAMENTOS (AUTENTICADAS)
  // -------------------------------------------------------------------------
  if (url.pathname === '/api/appointments') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;
    const tenantId = auth.session.tenantId;

    if (request.method === 'GET') {
      const range = parseAppointmentRange(url.searchParams);
      return jsonResponse(await listAppointmentsBetween(env.DB, tenantId, range));
    }

    if (request.method === 'POST') {
      const body = await readJsonBody(request, createAppointmentBody, agendaBodyLimit);
      try {
        const contactName = body.contactName?.trim() ?? '';
        if (!contactName) {
          return jsonResponse({ error: 'Informe o nome do contato.' }, 400);
        }
        const scheduledAt = body.scheduledAt?.trim() ?? '';
        if (!scheduledAt) {
          return jsonResponse({ error: 'Informe a data e o horário do agendamento.' }, 400);
        }
        const contactPhone = body.contactPhone?.trim() ?? '';
        const status = body.status || 'scheduled';
        const notes = body.notes || '';

        const config = tenantConfig(auth.tenant);
        const service = bookableCatalogServices(config).find((item) => item.id === body.serviceId);
        if (!service) {
          const serviceId = body.serviceId;
          if (
            typeof serviceId === 'string' &&
            serviceId.trim() &&
            !catalogServices(config).some((item) => item.id === serviceId)
          ) {
            return jsonResponse({ error: 'Serviço não encontrado.' }, 404);
          }
          return jsonResponse({ error: 'Selecione um serviço cadastrado com duração.' }, 400);
        }
        let profId = Number(body.professionalId);
        if ((!Number.isSafeInteger(profId) || profId <= 0) && config.team_structure === 'solo') {
          profId = (await ensureSoloProfessionalId(env.DB, tenantId)) ?? 0;
        }
        if (!Number.isSafeInteger(profId) || profId <= 0)
          return jsonResponse({ error: 'Selecione um profissional.' }, 400);
        const professional = await getProfessionalById(env.DB, tenantId, profId);
        if (!professional) return jsonResponse({ error: 'Profissional não encontrado.' }, 404);
        if (!professional.active || !professionalOffersService(professional, config, service.id)) {
          return jsonResponse(
            { error: 'Selecione um profissional ativo habilitado para este serviço.' },
            400,
          );
        }
        const assignment = appointmentServiceSnapshot(
          service.id,
          auth.tenant.bot_config,
          professional,
        );
        const actor = (await getUserById(env.DB, auth.session.userId))?.name || null;

        const originConversationId = body.conversationId;
        const res = originConversationId
          ? await createAppointmentFromConversation(
              env.DB,
              tenantId,
              originConversationId,
              contactName,
              service.name,
              scheduledAt,
              status,
              notes,
              service.duration,
              professional.id,
              professional.name,
              actor,
              assignment,
            )
          : await createAppointment(
              env.DB,
              tenantId,
              contactPhone,
              contactName,
              service.name,
              scheduledAt,
              status,
              notes,
              service.duration,
              professional.id,
              professional.name,
              actor,
              undefined,
              undefined,
              assignment,
            );

        if (res.notFound) return jsonResponse({ error: res.message }, 404);
        if (!res.success && res.conflict) {
          return jsonResponse({ error: res.message, conflict: true }, 409);
        }

        if (res.success) startIntegrationDeliveries(env, ctx, tenantId);
        return jsonResponse({ success: true, id: res.id });
      } catch (err) {
        logError('API_ROUTE_FAILED', {
          tenant_id: tenantId,
          error: err,
          details: { method: 'POST', route: '/api/appointments' },
        });
        return jsonResponse({ error: 'Erro ao criar agendamento.' }, 500);
      }
    }

    if (request.method === 'PATCH') {
      const body = await readJsonBody(request, updateAppointmentBody, agendaBodyLimit);
      try {
        if (!body.id) {
          return jsonResponse({ error: 'id obrigatório' }, 400);
        }

        const existing = await getAppointmentById(env.DB, tenantId, body.id);
        if (!existing) {
          return jsonResponse({ error: 'Agendamento não encontrado.' }, 404);
        }

        if (body.status !== undefined && settledAppointmentStatuses.includes(existing.status))
          return jsonResponse(
            {
              error:
                'O resultado deste atendimento já foi registrado. A situação não muda mais por aqui.',
            },
            409,
          );
        const targetStatus = body.status ?? existing.status;
        const targetSched = body.scheduledAt ?? existing.scheduled_at;
        const nextProfId =
          body.professionalId === undefined ? undefined : Number(body.professionalId);
        if (nextProfId !== undefined && (!Number.isSafeInteger(nextProfId) || nextProfId <= 0)) {
          return jsonResponse({ error: 'Selecione um profissional.' }, 400);
        }
        const reassigned = nextProfId !== undefined && nextProfId !== existing.professional_id;
        const rescheduled =
          body.scheduledAt !== undefined ||
          (existing.status === 'canceled' && targetStatus !== 'canceled');
        let professional: ProfessionalRecord | null = null;
        let assignment:
          | (AppointmentService & {
              professionalId: number;
              previousProfessionalId: number | null;
              previousScheduledAt: string;
            })
          | undefined;
        if (reassigned || rescheduled) {
          const config = tenantConfig(auth.tenant);
          const service = bookableCatalogServices(config).find(
            (item) => item.id === existing.service_id,
          );
          const targetProfId = nextProfId ?? existing.professional_id;
          if (targetProfId)
            professional = await getProfessionalById(env.DB, tenantId, targetProfId);
          if (targetProfId && !professional)
            return jsonResponse({ error: 'Profissional não encontrado.' }, 404);
          if (
            !service ||
            !professional?.active ||
            !professionalOffersService(professional, config, service.id)
          ) {
            return jsonResponse(
              { error: 'Selecione um profissional ativo habilitado para este serviço.' },
              400,
            );
          }
          assignment = {
            ...appointmentServiceSnapshot(service.id, auth.tenant.bot_config, professional),
            professionalId: professional.id,
            previousProfessionalId: existing.professional_id ?? null,
            previousScheduledAt: existing.scheduled_at,
          };
          if (targetStatus !== 'canceled') {
            const check = await checkAppointmentConflict(
              env.DB,
              tenantId,
              targetSched,
              existing.duration,
              body.id,
              professional.id,
            );
            if (check.conflict) {
              return jsonResponse(
                { error: check.reason || 'Conflito de horário na grade.', conflict: true },
                409,
              );
            }
          }
        }

        const updated = await updateAppointmentDetails(env.DB, tenantId, body.id, {
          status: body.status,
          notes: body.notes,
          scheduledAt: body.scheduledAt,
          professionalId: reassigned ? professional?.id : undefined,
          professionalName: reassigned ? professional?.name : undefined,
          service: assignment,
        });
        if (!updated)
          return jsonResponse({ error: 'O agendamento mudou. Atualize e tente novamente.' }, 409);
        if (body.status === 'confirmed') startIntegrationDeliveries(env, ctx, tenantId);
        return jsonResponse({ success: true });
      } catch (err) {
        if (/APPOINTMENT_CONFLICT|VALID_APPOINTMENT_REQUIRED/.test(String(err)))
          return jsonResponse({ error: 'Horário indisponível ou profissional inválido.' }, 409);
        logError('API_ROUTE_FAILED', {
          tenant_id: tenantId,
          error: err,
          details: { method: 'PATCH', route: '/api/appointments' },
        });
        return jsonResponse({ error: 'Erro ao atualizar agendamento.' }, 500);
      }
    }

    if (request.method === 'DELETE') {
      const id = await readDeleteId(request, url);
      try {
        if (!(await deleteAppointment(env.DB, tenantId, id)))
          return jsonResponse({ error: 'Agendamento não encontrado.' }, 404);
        return jsonResponse({ success: true });
      } catch (err) {
        logError('API_ROUTE_FAILED', {
          tenant_id: tenantId,
          error: err,
          details: { method: 'DELETE', route: '/api/appointments' },
        });
        return jsonResponse({ error: 'Erro ao excluir agendamento.' }, 500);
      }
    }

    return jsonResponse({ error: 'Método não permitido' }, 405);
  }

  // VERIFICAÇÃO DE DISPONIBILIDADE PARA O MODAL DE NOVO AGENDAMENTO
  if (url.pathname === '/api/appointments/conflict') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;
    if (request.method !== 'GET') return jsonResponse({ error: 'Método não permitido' }, 405);
    const query = parseAppointmentConflictQuery(url.searchParams);
    return jsonResponse(
      await describeAppointmentConflict(
        env.DB,
        auth.session.tenantId,
        tenantConfig(auth.tenant),
        query,
      ),
    );
  }

  // CONFIRMAÇÃO DE ATENDIMENTO: O QUE JÁ PASSOU ESPERA "ACONTECEU E FOI PAGO?"
  if (url.pathname === '/api/appointments/attendance') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;
    const tenantId = auth.session.tenantId;
    const config = tenantConfig(auth.tenant);
    if (request.method === 'GET')
      return jsonResponse(await pendingAttendance(env.DB, tenantId, config));
    if (request.method !== 'POST') return jsonResponse({ error: 'Método não permitido' }, 405);
    const body = await readJsonBody(request, attendanceOutcomeBody, agendaBodyLimit);
    const id = Number(body.id);
    const outcome = attendanceOutcomes.find((item) => item === body.outcome);
    if (!Number.isSafeInteger(id) || id <= 0 || !outcome)
      return jsonResponse({ error: 'Escolha o que aconteceu com o atendimento.' }, 400);
    const hasValue = body.value !== undefined && body.value !== null;
    const valueCents = hasValue ? validReais(body.value) : null;
    if (hasValue && valueCents === null)
      return jsonResponse({ error: 'Informe um valor positivo em reais.' }, 400);
    const user = await getUserById(env.DB, auth.session.userId);
    const result = await recordAttendanceOutcome(env.DB, {
      tenantId,
      config,
      actor: { id: auth.session.userId, name: user?.name || 'Equipe' },
      id,
      outcome,
      valueCents,
    });
    if (result.sale) startIntegrationDeliveries(env, ctx, tenantId);
    return jsonResponse({ ok: true, ...result });
  }

  // DISPARO MANUAL DAS CONFIRMAÇÕES DE VÉSPERA (RESTRITO AO NEGÓCIO LOGADO)
  if (url.pathname === '/api/appointments/run-confirmations' && request.method === 'POST') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;

    try {
      const result = await runDayBeforeConfirmations(env, auth.session.tenantId);
      return jsonResponse({ success: true, ...result });
    } catch (err) {
      logError('API_ROUTE_FAILED', {
        tenant_id: auth.session.tenantId,
        error: err,
        details: { method: 'POST', route: '/api/appointments/run-confirmations' },
      });
      return jsonResponse({ error: 'Erro ao disparar confirmações.' }, 500);
    }
  }

  return null;
}
