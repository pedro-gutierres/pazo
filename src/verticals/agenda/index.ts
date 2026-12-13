import * as v from 'valibot';
import {
  copyAgendaSelectionStatement,
  agendaCatalogReferenceSql,
  agendaConfiguredSql,
  agendaSelectionJsonSql,
  upsertAgendaServiceDetailStatement,
  writeAgendaAttendanceSelection,
} from '../../agenda';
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
  if (ctx.attendanceConfig.canBook === false)
    return 'Ajude a escolher o serviço e oriente o contato a confirmar a disponibilidade com a equipe.';
  const scope = ctx.isTeam
    ? 'Mostre os horários livres da equipe e agende com uma pessoa disponível que faça o serviço.'
    : 'Mostre os horários livres e agende o atendimento diretamente na agenda.';
  return `Conduza o cliente até escolher um ${ctx.vocabulary.catalogItemSingular} e confirmar data e horário. ${scope}`;
}

export const agendaVertical: VerticalDefinition = {
  ...VERTICAL_CLIENT_REGISTRY.agenda,
  attendanceSchema: agendaAttendanceSchema,
  aiTools: [
    { name: 'consultar_horarios', description: 'Consulta horários livres na agenda.' },
    { name: 'agendar_horario', description: 'Cria um agendamento na agenda.' },
    { name: 'confirmar_agendamento', description: 'Confirma um agendamento existente.' },
  ],
  buildPromptInstructions: buildAgendaPromptInstructions,
  readinessItems: ['catalog_services', 'people_schedules', 'channel_connected'],
  catalog: {
    buildDetailStatements: (db, tenantId, item, revision) => [
      upsertAgendaServiceDetailStatement(db, tenantId, item.id, revision, {
        duration: item.duration ?? null,
        modality: item.modality ?? null,
        depositPercent: item.deposit_percent ?? 0,
        paymentMethods: item.payment_methods ?? null,
        paymentInstructions: item.payment_instructions ?? null,
        returnAfterDays: item.return_after_days ?? null,
      }),
    ],
    referencingSql: () => agendaCatalogReferenceSql,
  },
  attendance: {
    copySelection: copyAgendaSelectionStatement,
    selectionSql: agendaSelectionJsonSql,
    configuredSql: agendaConfiguredSql,
    writeSelectionStatement: (db, input) => {
      const parsed = v.parse(agendaAttendanceSchema, input.selection);
      return writeAgendaAttendanceSelection(db, {
        tenantId: input.tenantId,
        attendanceId: input.attendanceId,
        serviceIds: parsed.service_ids,
        delayTolerance: parsed.delay_tolerance?.trim() || null,
        allowCatalogActions: parsed.allow_catalog_actions,
        version: input.version,
        previous: input.previous,
        expectedCatalog: input.expectedCatalog,
      });
    },
  },
};
