export function attendanceAction(text: string, name: 'TRANSFERIR' | 'AGENDAR' | 'CONFIRMAR' | 'CRM') {
  const match = new RegExp(`<<<${name}:\\s*([\\s\\S]*?)>>>`, 'i').exec(text);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(match[1]);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}


export type SimulationAction = "handoff" | "schedule" | "confirm";
