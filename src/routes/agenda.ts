import type { AppointmentService } from '../agenda';
import {
  bookableCatalogServices,
  professionalOffersService,
  catalogServices,
  type ProfessionalScope,
} from '../catalog/catalog';
import { tenantConfig } from '../account/access';
import type { Env, ProfessionalRecord } from '../shared/types';
import {
  getUserById,
  listAppointments,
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
} from '../db';
import { requireSession } from '../account/api-auth';
import type { RequestPortalContext } from '../account/portal-host';
import { runDayBeforeConfirmations } from '../agenda/confirmations';
import {
  AttendanceOutcomeError,
  attendanceOutcomes,
  pendingAttendance,
  recordAttendanceOutcome,
} from '../agenda/attendance-outcome';
import { validReais } from '../crm/tracking-repo';
import { ensureSoloProfessionalId } from '../agenda/solo';
import { jsonResponse } from '../shared/http';
import { startIntegrationDeliveries } from '../crm/integration-deliveries';

function readCatalogScope(
  value: unknown,
  services: ReturnType<typeof catalogServices>,
): ProfessionalScope | Response | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object')
    return jsonResponse({ error: 'Vínculo de serviços inválido.' }, 400);
  const { mode, ids } = value as Partial<ProfessionalScope>;
  if (
    (mode !== 'all' && mode !== 'only') ||
    !Array.isArray(ids) ||
    ids.some((id) => typeof id !== 'string')
  ) {
    return jsonResponse({ error: 'Selecione apenas serviços deste negócio.' }, 400);
  }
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
      try {
        const body = (await request.json()) as {
          name?: string;
          croCrm?: string;
          workingDays?: number[];
          startHour?: string;
          endHour?: string;
          breakStart?: string | null;
          breakEnd?: string | null;
          catalogScope?: unknown;
          color?: string;
          active?: boolean;
        };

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

        const workingDays = Array.isArray(body.workingDays)
          ? body.workingDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          : [1, 2, 3, 4, 5];
        if (workingDays.length === 0) {
          return jsonResponse({ error: 'Selecione pelo menos 1 dia de atendimento.' }, 400);
        }

        const catalogScope = readCatalogScope(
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
        console.error('Erro em POST /api/professionals:', String(err));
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
      try {
        const body = (await request.json()) as {
          id?: number;
          name?: string;
          croCrm?: string | null;
          workingDays?: number[];
          startHour?: string;
          endHour?: string;
          breakStart?: string | null;
          breakEnd?: string | null;
          catalogScope?: unknown;
          expectedCatalogScope?: { scope: string | null };
          color?: string;
          active?: boolean;
        };
        if (!body.id) {
          return jsonResponse({ error: 'id obrigatório' }, 400);
        }

        if (Array.isArray(body.workingDays) && body.workingDays.length === 0) {
          return jsonResponse({ error: 'Selecione pelo menos 1 dia de atendimento.' }, 400);
        }

        const catalogScope = readCatalogScope(
          body.catalogScope,
          catalogServices(tenantConfig(auth.tenant)),
        );
        if (catalogScope instanceof Response) return catalogScope;
        const expected = body.expectedCatalogScope;
        if (
          expected !== undefined &&
          (!expected || (expected.scope !== null && typeof expected.scope !== 'string'))
        ) {
          return jsonResponse({ error: 'Vínculo de serviços inválido.' }, 400);
        }
        const startHour =
          typeof body.startHour === 'string' ? body.startHour.trim() : body.startHour;
        const endHour = typeof body.endHour === 'string' ? body.endHour.trim() : body.endHour;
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
        console.error('Erro em PATCH /api/professionals:', String(err));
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
      try {
        const body = (await request.json().catch(() => ({}))) as { id?: number };
        const id = body.id || parseInt(url.searchParams.get('id') || '0', 10);
        if (!id) {
          return jsonResponse({ error: 'id obrigatório' }, 400);
        }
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
        console.error('Erro em DELETE /api/professionals:', String(err));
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
      const appointments = await listAppointments(env.DB, tenantId);
      return jsonResponse({ appointments });
    }

    if (request.method === 'POST') {
      try {
        const body = (await request.json()) as {
          patientName?: string;
          patient_name?: string;
          contactWaId?: string;
          contact_wa_id?: string;
          phone?: string;
          name?: string;
          serviceId?: string;
          scheduledAt?: string;
          scheduled_at?: string;
          status?: string;
          notes?: string;
          professionalId?: number | string | null;
          professional_id?: number | string | null;
          conversationId?: string;
          conversation_id?: string;
        };

        const pName = body.patientName || body.patient_name || body.name || 'Paciente sem nome';
        const pPhone = body.contactWaId || body.contact_wa_id || body.phone || '';
        const pSched = body.scheduledAt || body.scheduled_at || 'A combinar';
        const pStatus = body.status || 'pre_agendado';
        const pNotes = body.notes || '';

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
        let profId = Number(body.professionalId ?? body.professional_id);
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

        const originConversationId = body.conversationId || body.conversation_id;
        if (originConversationId && typeof originConversationId !== 'string') {
          return jsonResponse({ error: 'Conversa inválida.' }, 400);
        }
        const res = originConversationId
          ? await createAppointmentFromConversation(
              env.DB,
              tenantId,
              originConversationId,
              pName,
              service.name,
              pSched,
              pStatus,
              pNotes,
              service.duration,
              professional.id,
              professional.name,
              actor,
              assignment,
            )
          : await createAppointment(
              env.DB,
              tenantId,
              pPhone,
              pName,
              service.name,
              pSched,
              pStatus,
              pNotes,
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
        console.error('Erro em POST /api/appointments:', String(err));
        return jsonResponse({ error: 'Erro ao criar agendamento.' }, 500);
      }
    }

    if (request.method === 'PATCH') {
      try {
        const body = (await request.json()) as {
          id: number;
          status?: string;
          notes?: string;
          scheduledAt?: string;
          professionalId?: number | string | null;
        };
        if (!body.id) {
          return jsonResponse({ error: 'id obrigatório' }, 400);
        }

        const existing = await getAppointmentById(env.DB, tenantId, body.id);
        if (!existing) {
          return jsonResponse({ error: 'Agendamento não encontrado.' }, 404);
        }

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
          (existing.status === 'cancelado' && targetStatus !== 'cancelado');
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
          if (targetStatus !== 'cancelado') {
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
        if (body.status === 'confirmado') startIntegrationDeliveries(env, ctx, tenantId);
        return jsonResponse({ success: true });
      } catch (err) {
        if (/APPOINTMENT_CONFLICT|VALID_APPOINTMENT_REQUIRED/.test(String(err)))
          return jsonResponse({ error: 'Horário indisponível ou profissional inválido.' }, 409);
        console.error('Erro em PATCH /api/appointments:', String(err));
        return jsonResponse({ error: 'Erro ao atualizar agendamento.' }, 500);
      }
    }

    if (request.method === 'DELETE') {
      try {
        const body = (await request.json().catch(() => ({}))) as { id?: number };
        const id = body.id || parseInt(url.searchParams.get('id') || '0', 10);
        if (!id) {
          return jsonResponse({ error: 'id obrigatório' }, 400);
        }
        if (!(await deleteAppointment(env.DB, tenantId, id)))
          return jsonResponse({ error: 'Agendamento não encontrado.' }, 404);
        return jsonResponse({ success: true });
      } catch (err) {
        console.error('Erro em DELETE /api/appointments:', String(err));
        return jsonResponse({ error: 'Erro ao excluir agendamento.' }, 500);
      }
    }

    return jsonResponse({ error: 'Método não permitido' }, 405);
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
    let body: { id?: unknown; outcome?: unknown; value?: unknown } | null = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const id = Number(body?.id);
    const outcome = attendanceOutcomes.find((item) => item === body?.outcome);
    if (!Number.isSafeInteger(id) || id <= 0 || !outcome)
      return jsonResponse({ error: 'Escolha o que aconteceu com o atendimento.' }, 400);
    const hasValue = body?.value !== undefined && body.value !== null;
    const valueCents = hasValue ? validReais(body?.value) : null;
    if (hasValue && valueCents === null)
      return jsonResponse({ error: 'Informe um valor positivo em reais.' }, 400);
    const user = await getUserById(env.DB, auth.session.userId);
    try {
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
    } catch (error) {
      if (error instanceof AttendanceOutcomeError)
        return jsonResponse({ error: error.message }, error.status);
      throw error;
    }
  }

  // DISPARO MANUAL DAS CONFIRMAÇÕES DE VÉSPERA (RESTRITO AO NEGÓCIO LOGADO)
  if (url.pathname === '/api/appointments/run-confirmations' && request.method === 'POST') {
    const auth = await requireSession(request, env, portal);
    if ('response' in auth) return auth.response;

    try {
      const result = await runDayBeforeConfirmations(env, auth.session.tenantId);
      return jsonResponse({ success: true, ...result });
    } catch (err) {
      console.error('Erro em /api/appointments/run-confirmations:', String(err));
      return jsonResponse({ error: 'Erro ao disparar confirmações.' }, 500);
    }
  }

  return null;
}
