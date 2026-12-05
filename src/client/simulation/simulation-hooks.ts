import type { ListedRule, RuleDefinition } from '../../rules/contract';

interface SimulationHooks {
  setDraft: (
    draft?: RuleDefinition & { name: string },
    onError?: (errors: Record<string, string>) => void,
  ) => void;
  refresh: () => void;
  pause: () => void;
  setRules: (rules: ListedRule[]) => void;
}

let hooks: SimulationHooks | undefined;

export function registerSimulationHooks(next: SimulationHooks) {
  hooks = next;
}

export const setAttendanceSimulationDraft = (...args: Parameters<SimulationHooks['setDraft']>) =>
  hooks?.setDraft(...args);
export const refreshAttendanceSimulation = () => hooks?.refresh();
export const pauseAttendanceSimulation = () => hooks?.pause();
export const refreshSimulationRules = (rules: ListedRule[]) => hooks?.setRules(rules);
