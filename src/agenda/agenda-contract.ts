import * as v from 'valibot';
import { AppError } from '../shared/errors';
import type { ProfessionalRecord } from '../shared/types';

const optionalText = v.optional(v.string());
const optionalNullableText = v.optional(v.nullable(v.string()));
const optionalId = v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)));
const numericId = v.union([v.number(), v.string()]);
const optionalProfessionalId = v.optional(v.nullable(numericId));

const professionalFields = {
  name: optionalText,
  croCrm: optionalNullableText,
  startHour: optionalText,
  endHour: optionalText,
  breakStart: optionalNullableText,
  breakEnd: optionalNullableText,
  dailyHoursJson: optionalNullableText,
  catalogScope: v.optional(
    v.object({ mode: v.picklist(['all', 'only']), ids: v.array(v.string()) }),
  ),
  color: optionalText,
  active: v.optional(v.boolean()),
  roles: v.optional(v.array(v.picklist(['resource', 'handoff']))),
};

export const createProfessionalBody = v.object({
  ...professionalFields,
  startHour: optionalNullableText,
  endHour: optionalNullableText,
  workingDays: v.optional(v.array(v.union([v.number(), v.string()]))),
});
export type CreateProfessionalInput = v.InferOutput<typeof createProfessionalBody>;

export const updateProfessionalBody = v.object({
  ...professionalFields,
  id: optionalId,
  workingDays: v.optional(v.array(v.number())),
  expectedCatalogScope: v.optional(v.object({ scope: v.nullable(v.string()) })),
});
export type UpdateProfessionalInput = v.InferOutput<typeof updateProfessionalBody>;

export const agendaDeleteBody = v.object({ id: optionalId });

/** Situações que a criação grava. */
const newAppointmentStatus = v.optional(v.picklist(['scheduled', 'confirmed']));
/**
 * Situações que a edição grava. "Concluído" e "Não compareceu" entram só pelo "Para confirmar",
 * que também registra a venda e move o lead.
 */
const editableAppointmentStatus = v.optional(v.picklist(['scheduled', 'confirmed', 'canceled']));

export const createAppointmentBody = v.object({
  contactName: optionalText,
  contactPhone: optionalText,
  serviceId: optionalText,
  scheduledAt: optionalText,
  status: newAppointmentStatus,
  notes: optionalText,
  professionalId: optionalProfessionalId,
  conversationId: optionalNullableText,
  channelAccountId: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1))),
});
export type CreateAppointmentInput = v.InferOutput<typeof createAppointmentBody>;

export const updateAppointmentBody = v.object({
  id: optionalId,
  status: editableAppointmentStatus,
  notes: optionalNullableText,
  scheduledAt: optionalText,
  professionalId: optionalProfessionalId,
});
export type UpdateAppointmentInput = v.InferOutput<typeof updateAppointmentBody>;

export const attendanceOutcomeBody = v.object({
  id: v.optional(numericId),
  outcome: optionalText,
  value: v.optional(v.nullable(v.number())),
});
export type AttendanceOutcomeInput = v.InferOutput<typeof attendanceOutcomeBody>;

/** Corpo de POST /api/agenda/blocks. No modo solo, o profissional pode faltar. */
export const agendaBlockBody = v.object({
  professionalId: optionalProfessionalId,
  /** Bloqueia todos os profissionais ativos (ex.: fechar o dia). */
  everyone: v.optional(v.boolean()),
  startsAt: optionalText,
  endsAt: optionalText,
});
export type AgendaBlockInput = v.InferOutput<typeof agendaBlockBody>;

/** Corpo de POST /api/onboarding/agenda: como a agenda será usada. */
export const agendaModeBody = v.object({
  mode: optionalText,
  maintenanceAcknowledged: v.optional(v.boolean()),
});
export type AgendaModeInput = v.InferOutput<typeof agendaModeBody>;

/** Dia no formato AAAA-MM-DD, como a Agenda guarda as datas. */
const isoDay = v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/));

/** Período pedido pela Agenda do painel: `from` entra, `to` não entra. */
export const appointmentRangeQuery = v.object({ from: isoDay, to: isoDay });
export type AppointmentRange = v.InferOutput<typeof appointmentRangeQuery>;

/** Maior período que a Agenda pede de uma vez (o painel pede um ou dois meses). */
export const maxAppointmentRangeDays = 400;

export class AppointmentRangeError extends AppError {
  constructor() {
    super(400, 'INVALID_APPOINTMENT_RANGE', 'Escolha um período válido da Agenda.');
  }
}

/** Lê o período da Agenda (`?from=AAAA-MM-DD&to=AAAA-MM-DD`) e recusa datas inválidas ou longas. */
export function parseAppointmentRange(params: URLSearchParams): AppointmentRange {
  const parsed = v.safeParse(appointmentRangeQuery, {
    from: params.get('from'),
    to: params.get('to'),
  });
  if (!parsed.success) throw new AppointmentRangeError();
  const { from, to } = parsed.output;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(days) || days < 1 || days > maxAppointmentRangeDays)
    throw new AppointmentRangeError();
  return { from, to };
}

const hmTime = v.pipe(v.string(), v.regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/));
const positiveIdParam = v.pipe(
  v.string(),
  v.regex(/^[1-9]\d*$/),
  v.transform(Number),
  v.safeInteger(),
  v.minValue(1),
);

/** Consulta de conflito do modal de novo agendamento (`GET /api/appointments/conflict`). */
export const appointmentConflictQuery = v.object({
  date: isoDay,
  time: hmTime,
  serviceId: v.pipe(v.string(), v.trim(), v.minLength(1)),
  professionalId: positiveIdParam,
  excludeId: v.optional(positiveIdParam),
});
export type AppointmentConflictQuery = v.InferOutput<typeof appointmentConflictQuery>;

export type AppointmentConflictResponse =
  | { conflict: false }
  | {
      conflict: true;
      reason?: string;
      contactName?: string;
      startStr?: string;
      endStr?: string;
    };

export function parseAppointmentConflictQuery(params: URLSearchParams): AppointmentConflictQuery {
  const exclude = params.get('excludeId');
  const parsed = v.safeParse(appointmentConflictQuery, {
    date: params.get('date'),
    time: params.get('time'),
    serviceId: params.get('serviceId'),
    professionalId: params.get('professionalId'),
    excludeId: exclude === null || exclude === '' ? undefined : exclude,
  });
  if (!parsed.success)
    throw new AppError(
      400,
      'INVALID_APPOINTMENT_CONFLICT_QUERY',
      'Informe data, horário, serviço e profissional válidos para verificar disponibilidade.',
    );
  return parsed.output;
}

export type AppointmentStatus =
  | 'awaiting_payment'
  | 'scheduled'
  | 'confirmed'
  | 'canceled'
  | 'completed'
  | 'no_show';

export interface AppointmentItem {
  id: number;
  tenant_id: string;
  contact_name: string;
  contact_phone?: string | null;
  professional_id?: number | null;
  professional_name?: string | null;
  service_name?: string | null;
  scheduled_at: string;
  ends_at?: string | null;
  status: AppointmentStatus;
  notes?: string | null;
  duration?: string | null;
  created_at?: string;
  service_id?: string | null;
  confirmed_by?: string | null;
  created_by_name?: string | null;
  origin_conversation_id?: string | null;
  origin_channel?: string | null;
  payment_status?: string | null;
}

export interface AppointmentsListResponse {
  appointments: AppointmentItem[];
  truncated: boolean;
}

export interface ProfessionalsListResponse {
  professionals: ProfessionalRecord[];
  services?: Array<{
    id: string;
    name: string;
    duration?: string;
    professionalIds: number[];
  }>;
}
