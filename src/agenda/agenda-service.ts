import { getUserById, tenantConfig } from '../account';
import { bookableCatalogServices, catalogServices, professionalOffersService } from '../catalog';
import { validReais } from '../crm';
import { AppError } from '../shared/errors';
import type { ProfessionalRecord, Tenant } from '../shared/types';
import type {
  AppointmentConflictQuery,
  AppointmentRange,
  AttendanceOutcomeInput,
  CreateAppointmentInput,
  UpdateAppointmentInput,
} from './agenda-contract';
import { attendanceOutcomes } from './agenda-contract';
import { updateAppointmentDetails } from './appointment-updates-repo';
import {
  type AppointmentService,
  createAppointment,
  createAppointmentFromConversation,
  deleteAppointment,
  getAppointmentById,
  listAppointmentsBetween,
} from './appointments-repo';
import { pendingAttendance, recordAttendanceOutcome } from './attendance-outcome';
import { settledAppointmentStatuses } from './attendance-sql';
import { checkAppointmentConflict, describeAppointmentConflict } from './availability';
import { getProfessionalById } from './professionals-repo';
import { ensureSoloProfessionalId } from './solo';

export type CreateAgendaAppointmentResult =
  | { success: true; id?: number }
  | { success: false; conflict: true; error?: string };

export type UpdateAgendaAppointmentResult =
  | { success: true; confirmed: boolean }
  | { success: false; conflict: true; error: string };

function appointmentServiceSnapshot(
  serviceId: string,
  catalogSnapshot: string,
  professional: ProfessionalRecord,
): AppointmentService {
  return {
    id: serviceId,
    catalogSnapshot,
    scope: professional.catalog_scope_json ?? null,
  };
}

export async function listAgendaAppointments(
  db: D1Database,
  tenantId: string,
  range: AppointmentRange,
) {
  return listAppointmentsBetween(db, tenantId, range);
}

export async function createAgendaAppointment(params: {
  db: D1Database;
  tenant: Tenant;
  userId: number;
  input: CreateAppointmentInput;
}): Promise<CreateAgendaAppointmentResult> {
  const { db, tenant, userId, input } = params;
  const contactName = input.contactName?.trim() ?? '';
  if (!contactName) {
    throw new AppError(400, undefined, 'Informe o nome do contato.');
  }
  const scheduledAt = input.scheduledAt?.trim() ?? '';
  if (!scheduledAt) {
    throw new AppError(400, undefined, 'Informe a data e o horário do agendamento.');
  }
  const contactPhone = input.contactPhone?.trim() ?? '';
  const status = input.status || 'scheduled';
  const notes = input.notes || '';

  const config = tenantConfig(tenant);
  const service = bookableCatalogServices(tenant.catalog).find(
    (item) => item.id === input.serviceId,
  );
  if (!service) {
    const serviceId = input.serviceId;
    if (
      typeof serviceId === 'string' &&
      serviceId.trim() &&
      !catalogServices(tenant.catalog).some((item) => item.id === serviceId)
    ) {
      throw new AppError(404, undefined, 'Serviço não encontrado.');
    }
    throw new AppError(400, undefined, 'Selecione um serviço cadastrado com duração.');
  }

  let profId = Number(input.professionalId);
  if ((!Number.isSafeInteger(profId) || profId <= 0) && config.team_structure === 'solo') {
    profId = (await ensureSoloProfessionalId(db, tenant.id)) ?? 0;
  }
  if (!Number.isSafeInteger(profId) || profId <= 0) {
    throw new AppError(400, undefined, 'Selecione um profissional.');
  }
  const professional = await getProfessionalById(db, tenant.id, profId);
  if (!professional) throw new AppError(404, undefined, 'Profissional não encontrado.');
  if (!professional.active || !professionalOffersService(professional, service.id)) {
    throw new AppError(
      400,
      undefined,
      'Selecione um profissional ativo habilitado para este serviço.',
    );
  }

  const assignment = appointmentServiceSnapshot(service.id, tenant.catalog_snapshot, professional);
  const actor = (await getUserById(db, userId))?.name || null;

  const originConversationId = input.conversationId;
  if (originConversationId && input.channelAccountId !== undefined)
    throw new AppError(400, undefined, 'O número já vem da conversa.');
  const res = originConversationId
    ? await createAppointmentFromConversation(
        db,
        tenant.id,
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
        db,
        tenant.id,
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
        input.channelAccountId,
      );

  if (res.notFound) {
    throw new AppError(404, undefined, res.message || 'Conversa não encontrada neste negócio.');
  }
  if (!res.success && res.conflict) {
    return { success: false, conflict: true, error: res.message };
  }
  return { success: true, id: res.id };
}

export async function updateAgendaAppointment(params: {
  db: D1Database;
  tenant: Tenant;
  input: UpdateAppointmentInput;
}): Promise<UpdateAgendaAppointmentResult> {
  const { db, tenant, input } = params;
  if (!input.id) {
    throw new AppError(400, undefined, 'id obrigatório');
  }

  const existing = await getAppointmentById(db, tenant.id, input.id);
  if (!existing) {
    throw new AppError(404, undefined, 'Agendamento não encontrado.');
  }

  if (input.status !== undefined && settledAppointmentStatuses.includes(existing.status)) {
    throw new AppError(
      409,
      undefined,
      'O resultado deste atendimento já foi registrado. A situação não muda mais por aqui.',
    );
  }

  const targetStatus = input.status ?? existing.status;
  const targetSched = input.scheduledAt ?? existing.scheduled_at;
  const nextProfId = input.professionalId === undefined ? undefined : Number(input.professionalId);
  if (nextProfId !== undefined && (!Number.isSafeInteger(nextProfId) || nextProfId <= 0)) {
    throw new AppError(400, undefined, 'Selecione um profissional.');
  }

  const reassigned = nextProfId !== undefined && nextProfId !== existing.professional_id;
  const rescheduled =
    input.scheduledAt !== undefined ||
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
    const service = bookableCatalogServices(tenant.catalog).find(
      (item) => item.id === existing.service_id,
    );
    const targetProfId = nextProfId ?? existing.professional_id;
    if (targetProfId) professional = await getProfessionalById(db, tenant.id, targetProfId);
    if (targetProfId && !professional) {
      throw new AppError(404, undefined, 'Profissional não encontrado.');
    }
    if (!service || !professional?.active || !professionalOffersService(professional, service.id)) {
      throw new AppError(
        400,
        undefined,
        'Selecione um profissional ativo habilitado para este serviço.',
      );
    }
    assignment = {
      ...appointmentServiceSnapshot(service.id, tenant.catalog_snapshot, professional),
      professionalId: professional.id,
      previousProfessionalId: existing.professional_id ?? null,
      previousScheduledAt: existing.scheduled_at,
    };
    if (targetStatus !== 'canceled') {
      const check = await checkAppointmentConflict(
        db,
        tenant.id,
        targetSched,
        existing.duration,
        input.id,
        professional.id,
      );
      if (check.conflict) {
        return {
          success: false,
          conflict: true,
          error: check.reason || 'Conflito de horário na grade.',
        };
      }
    }
  }

  try {
    const updated = await updateAppointmentDetails(db, tenant.id, input.id, {
      status: input.status,
      notes: input.notes,
      scheduledAt: input.scheduledAt,
      professionalId: reassigned ? professional?.id : undefined,
      professionalName: reassigned ? professional?.name : undefined,
      service: assignment,
    });
    if (!updated) {
      throw new AppError(409, undefined, 'O agendamento mudou. Atualize e tente novamente.');
    }
    return { success: true, confirmed: input.status === 'confirmed' };
  } catch (err) {
    if (/APPOINTMENT_CONFLICT|VALID_APPOINTMENT_REQUIRED/.test(String(err))) {
      throw new AppError(409, undefined, 'Horário indisponível ou profissional inválido.');
    }
    throw err;
  }
}

export async function removeAgendaAppointment(
  db: D1Database,
  tenantId: string,
  id: number | undefined,
): Promise<{ success: true }> {
  if (!id) throw new AppError(400, undefined, 'id obrigatório');
  if (!(await deleteAppointment(db, tenantId, id))) {
    throw new AppError(404, undefined, 'Agendamento não encontrado.');
  }
  return { success: true };
}

export async function checkAgendaConflict(
  db: D1Database,
  tenant: Tenant,
  query: AppointmentConflictQuery,
) {
  return describeAppointmentConflict(db, tenant.id, tenant.catalog, query);
}

export async function listPendingAgendaAttendance(db: D1Database, tenant: Tenant) {
  return pendingAttendance(db, tenant.id, tenant.catalog);
}

export async function submitAttendanceOutcome(params: {
  db: D1Database;
  tenant: Tenant;
  userId: number;
  input: AttendanceOutcomeInput;
}) {
  const { db, tenant, userId, input } = params;
  const id = Number(input.id);
  const outcome = attendanceOutcomes.find((item) => item === input.outcome);
  if (!Number.isSafeInteger(id) || id <= 0 || !outcome) {
    throw new AppError(400, undefined, 'Escolha o que aconteceu com o atendimento.');
  }
  const hasValue = input.value !== undefined && input.value !== null;
  const valueCents = hasValue ? validReais(input.value) : null;
  if (hasValue && valueCents === null) {
    throw new AppError(400, undefined, 'Informe um valor positivo em reais.');
  }
  const user = await getUserById(db, userId);
  return recordAttendanceOutcome(db, {
    tenantId: tenant.id,
    catalog: tenant.catalog,
    actor: { id: userId, name: user?.name || 'Equipe' },
    id,
    outcome,
    valueCents,
  });
}
