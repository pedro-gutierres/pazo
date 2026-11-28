import type { RuleDefinition } from '../rules/contract';

export type SimulationAction = 'handoff' | 'schedule' | 'confirm';

export function hasQualifiedLead(
  rule: RuleDefinition | null | undefined,
  input: { qualified?: unknown } | null | undefined,
) {
  return rule?.objective_type !== 'qualify_handoff' || input?.qualified === true;
}
