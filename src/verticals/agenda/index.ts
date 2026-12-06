import * as v from 'valibot';
import {
  VERTICAL_CLIENT_REGISTRY,
  type VerticalDefinition,
  type VerticalPromptContext,
} from '../../shared/vertical-contract';

export const agendaAttendanceSchema = v.object({
  service_ids: v.optional(v.array(v.string()), []),
  delay_tolerance: v.optional(v.string()),
  allow_catalog_actions: v.optional(v.boolean(), false),
  schedule_mode: v.optional(
    v.picklist(['pazo', 'dedicated', 'external_manual', 'request']),
    'pazo',
  ),
  confirm_eve: v.optional(v.boolean(), true),
});

export type AgendaAttendanceConfig = v.InferOutput<typeof agendaAttendanceSchema>;

function buildAgendaPromptInstructions(ctx: VerticalPromptContext): string {
  const scope = ctx.isTeam
    ? 'Mostre os horários livres da equipe e agende com uma pessoa disponível que faça o serviço.'
    : 'Mostre os horários livres e agende o atendimento diretamente na agenda.';
  return `Conduza o cliente até escolher um ${ctx.vocabulary.catalogItemSingular} e confirmar data e horário. ${scope}`;
}

export const agendaVertical: VerticalDefinition = {
  ...VERTICAL_CLIENT_REGISTRY.agenda,
  attendanceSchema: agendaAttendanceSchema,
  aiTools: [
    { name: 'list_available_slots', description: 'Consulta horários livres na agenda.' },
    { name: 'book_appointment', description: 'Cria um agendamento na agenda.' },
    { name: 'reschedule_appointment', description: 'Remarca um agendamento existente.' },
    { name: 'cancel_appointment', description: 'Cancela um agendamento existente.' },
  ],
  buildPromptInstructions: buildAgendaPromptInstructions,
  readinessItems: ['catalog_services', 'people_schedules', 'channel_connected'],
};
