import * as v from 'valibot';
import { upsertAgendaServiceDetailStatement } from '../../agenda';
import {
  copyConsultiveProfileRuleStatement,
  consultiveCatalogReferenceSql,
  consultiveConfiguredSql,
} from '../../rules';
import {
  VERTICAL_CLIENT_REGISTRY,
  type VerticalDefinition,
  type VerticalPromptContext,
} from '../../shared/vertical-contract';

export const consultiveAttendanceSchema = v.object({
  qualification_questions: v.optional(v.array(v.string()), []),
  attendance_mode: v.optional(v.picklist(['chat', 'local_agenda_with_room_link']), 'chat'),
  whatsapp_phone: v.optional(v.string()),
  allow_catalog_actions: v.optional(v.boolean(), false),
});

export type ConsultiveAttendanceConfig = v.InferOutput<typeof consultiveAttendanceSchema>;

function buildConsultivePromptInstructions(ctx: VerticalPromptContext): string {
  const handoffTarget = ctx.isTeam
    ? 'a pessoa responsável na equipe'
    : 'o responsável pelo negócio';
  return ctx.attendanceConfig.meeting === true
    ? `Qualifique o ${ctx.vocabulary.customerSingular} antes de oferecer a reunião.`
    : `Qualifique o ${ctx.vocabulary.customerSingular} com as perguntas definidas e encaminhe para ${handoffTarget} quando estiver pronto.`;
}

export const consultiveVertical: VerticalDefinition = {
  ...VERTICAL_CLIENT_REGISTRY.consultive,
  attendanceSchema: consultiveAttendanceSchema,
  aiTools: [
    {
      name: 'registrar_evidencia_qualificacao',
      description: 'Registra evidência de qualificação do lead.',
      silent: true,
    },
    {
      name: 'oferecer_horario_reuniao',
      description: 'Sugere um horário de reunião ao lead qualificado.',
    },
  ],
  buildPromptInstructions: buildConsultivePromptInstructions,
  readinessItems: ['consultive_rule', 'channel_connected'],
  catalog: {
    buildDetailStatements: (db, tenantId, item, revision) =>
      !item.kind || item.kind === 'service'
        ? [
            upsertAgendaServiceDetailStatement(db, tenantId, item.id, revision, {
              duration: item.duration ?? null,
              modality: item.modality ?? null,
              depositPercent: item.deposit_percent ?? 0,
              paymentMethods: item.payment_methods ?? null,
              paymentInstructions: item.payment_instructions ?? null,
              returnAfterDays: item.return_after_days ?? null,
            }),
          ]
        : [],
    referencingSql: () => consultiveCatalogReferenceSql,
  },
  attendance: {
    copySelection: copyConsultiveProfileRuleStatement,
    selectionSql: () => 'NULL',
    configuredSql: consultiveConfiguredSql,
  },
};
