import type { FunnelDefinition } from './funnel-contract';

export function attendanceAction(text: string, name: 'TRANSFERIR' | 'OFERECER_REUNIAO' | 'AGENDAR' | 'CONFIRMAR' | 'CRM') {
  const match = new RegExp(`<<<${name}:\\s*([\\s\\S]*?)>>>`, 'i').exec(text);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(match[1]);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export function hasQualifiedLead(funnel: FunnelDefinition | null | undefined, action: Record<string, unknown> | null) {
  return funnel?.objective_type !== 'qualify_handoff' || action?.qualified === true;
}
export type SimulationAction = "handoff" | "schedule" | "confirm";
