import {
  bookingSteps,
  productSteps,
  qualificationSteps,
  ruleMeeting,
  type ResolvedRule,
} from '../rules';
import type { BotConfig, Tenant } from '../shared/types';
import {
  businessAttendanceId,
  isVerticalId,
  type RegisteredAttendance,
  type VerticalId,
  type VerticalToolExecutor,
} from '../shared/vertical-contract';
import { getVertical } from './verticals-registry';

function composeToolExecutors(
  executors: readonly VerticalToolExecutor[],
): VerticalToolExecutor | undefined {
  if (!executors.length) return undefined;
  return async (toolName, args, ctx) => {
    for (const execute of executors) {
      const outcome = await execute(toolName, args, ctx);
      if (outcome) return outcome;
    }
    return null;
  };
}

export function registeredAttendance(
  tenant: Tenant,
  rule: ResolvedRule | null,
  config: BotConfig,
  allowCatalogActions: boolean,
): RegisteredAttendance | undefined {
  if (!rule) return;
  const vertical = tenant.vertical;
  if (!vertical) return;
  const definition = getVertical(vertical);
  const primary = definition.usesChannelRules
    ? qualificationSteps(rule)
    : vertical === 'agenda'
      ? rule.id === businessAttendanceId && bookingSteps(rule)
      : vertical === 'store'
        ? rule.id === businessAttendanceId && productSteps(rule)
        : rule.id === businessAttendanceId;
  if (!primary) return;
  const niche = definition.nicheTemplates.find((template) => template.id === tenant.niche_template);
  const meeting = Boolean(ruleMeeting(rule));
  const isTeam = config.team_structure === 'team';
  const canBook = Boolean(
    tenant.agenda_ready_at && tenant.schedule_mode && tenant.schedule_mode !== 'request',
  );

  // Verticais ativas: vertical principal + complementos de outras verticais ligados ao negócio.
  const activeAddonVerticals = (tenant.addons ?? []).filter(
    (addon): addon is VerticalId => isVerticalId(addon) && addon !== vertical,
  );
  const toolVerticals = new Set<VerticalId>([vertical, ...activeAddonVerticals]);
  if (meeting || allowCatalogActions) toolVerticals.add('agenda');
  if (allowCatalogActions) toolVerticals.add('store');

  const activeVerticalList = [...toolVerticals];
  const definitions = activeVerticalList.map((id) => getVertical(id));
  const allAiTools = definitions.flatMap((def) => def.aiTools);

  const addonInstructions = activeAddonVerticals.map((addonId) => {
    const addonDef = getVertical(addonId);
    const addonConfig = tenant.addon_attendance_snapshots?.[addonId] ?? {};
    return addonDef.buildPromptInstructions({
      isTeam,
      vocabulary: addonDef.vocabulary,
      attendanceConfig: { ...addonConfig, canBook },
    });
  });

  const extraTools = allAiTools
    .filter((tool): tool is typeof tool & { schema: NonNullable<typeof tool.schema> } =>
      Boolean(tool.schema),
    )
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.schema,
    }));

  const executors = definitions
    .map((def) => def.executeTool)
    .filter((fn): fn is VerticalToolExecutor => typeof fn === 'function');

  return {
    vertical,
    activeVerticals: activeVerticalList,
    instructions: definition.buildPromptInstructions({
      isTeam,
      vocabulary: { ...definition.vocabulary, ...niche?.vocabularyOverride },
      attendanceConfig: {
        ...rule.steps,
        meeting,
        canBook,
      },
    }),
    ...(addonInstructions.length ? { addonInstructions } : {}),
    toolNames: allAiTools.map((tool) => tool.name),
    silentToolNames: allAiTools.filter((tool) => tool.silent === true).map((tool) => tool.name),
    ...(extraTools.length ? { extraTools } : {}),
    executeTool: composeToolExecutors(executors),
  };
}
