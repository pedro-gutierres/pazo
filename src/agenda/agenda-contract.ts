import * as v from 'valibot';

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
  catalogScope: v.optional(
    v.object({ mode: v.picklist(['all', 'only']), ids: v.array(v.string()) }),
  ),
  color: optionalText,
  active: v.optional(v.boolean()),
};

export const createProfessionalBody = v.object({
  ...professionalFields,
  startHour: optionalNullableText,
  endHour: optionalNullableText,
  workingDays: v.optional(v.array(v.union([v.number(), v.string()]))),
});

export const updateProfessionalBody = v.object({
  ...professionalFields,
  id: optionalId,
  workingDays: v.optional(v.array(v.number())),
  expectedCatalogScope: v.optional(v.object({ scope: v.nullable(v.string()) })),
});

export const agendaDeleteBody = v.object({ id: optionalId });

export const createAppointmentBody = v.object({
  patientName: optionalText,
  patient_name: optionalText,
  contactWaId: optionalText,
  contact_wa_id: optionalText,
  phone: optionalText,
  name: optionalText,
  serviceId: optionalText,
  scheduledAt: optionalText,
  scheduled_at: optionalText,
  status: optionalText,
  notes: optionalText,
  professionalId: optionalProfessionalId,
  professional_id: optionalProfessionalId,
  conversationId: optionalNullableText,
  conversation_id: optionalNullableText,
});

export const updateAppointmentBody = v.object({
  id: optionalId,
  status: optionalText,
  notes: optionalNullableText,
  scheduledAt: optionalText,
  professionalId: optionalProfessionalId,
});

export const attendanceOutcomeBody = v.object({
  id: v.optional(numericId),
  outcome: optionalText,
  value: v.optional(v.nullable(v.number())),
});

/** Corpo de POST /api/agenda/blocks. No modo solo, o profissional pode faltar. */
export const agendaBlockBody = v.object({
  professionalId: optionalProfessionalId,
  startsAt: optionalText,
  endsAt: optionalText,
});

/** Corpo de POST /api/onboarding/agenda: como a agenda será usada. */
export const agendaModeBody = v.object({
  mode: optionalText,
  maintenanceAcknowledged: v.optional(v.boolean()),
});
