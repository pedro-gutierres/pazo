import type { FunnelDefinition } from '../funnels/contract';

export type SimulationAction = 'handoff' | 'schedule' | 'confirm';

export function hasQualifiedLead(funnel: FunnelDefinition | null | undefined, input: { qualified?: unknown } | null | undefined) {
  return funnel?.objective_type !== 'qualify_handoff' || input?.qualified === true;
}
