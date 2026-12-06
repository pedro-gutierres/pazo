import {
  bookingSteps,
  productSteps,
  qualificationSteps,
  ruleMeeting,
  type ResolvedRule,
} from '../rules';
import type { BotConfig, Tenant } from '../shared/types';
import type { RegisteredAttendance, VerticalId } from '../shared/vertical-contract';
import { businessAttendanceId } from './attendance-selection-contract';
import { getVertical } from './verticals-registry';

export function registeredAttendance(
  tenant: Tenant,
  rule: ResolvedRule | null,
  config: BotConfig,
  allowCatalogActions: boolean,
): RegisteredAttendance | undefined {
  if (!rule) return;
  const vertical = tenant.vertical;
  const primary =
    (vertical === 'agenda' && rule.id === businessAttendanceId && bookingSteps(rule)) ||
    (vertical === 'store' && rule.id === businessAttendanceId && productSteps(rule)) ||
    (vertical === 'consultive' && qualificationSteps(rule));
  if (!vertical || !primary) return;

  const definition = getVertical(vertical);
  const niche = definition.nicheTemplates.find((template) => template.id === tenant.niche_template);
  const meeting = Boolean(ruleMeeting(rule));
  const toolVerticals = new Set<VerticalId>([vertical]);
  if (meeting || allowCatalogActions) toolVerticals.add('agenda');
  if (allowCatalogActions) toolVerticals.add('store');
  return {
    instructions: definition.buildPromptInstructions({
      isTeam: config.team_structure === 'team',
      vocabulary: { ...definition.vocabulary, ...niche?.vocabularyOverride },
      attendanceConfig: {
        ...rule.steps,
        meeting,
        canBook: Boolean(
          tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request',
        ),
      },
    }),
    toolNames: [...toolVerticals].flatMap((id) => getVertical(id).aiTools.map((tool) => tool.name)),
  };
}
