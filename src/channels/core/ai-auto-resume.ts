import { resumeUnansweredHandoffsAt } from './ai-auto-resume-repo';

// Depois de uma transferência, a IA volta sozinha se ninguém da equipe responder ao contato
// em 12 h. Pausa manual e pausa técnica (falha de envio) nunca voltam sozinhas.
export const aiAutoResumeHours = 12;

export function aiResumeAt(now: number) {
  return new Date(now + aiAutoResumeHours * 3_600_000).toISOString();
}

export async function resumeUnansweredHandoffs(db: D1Database, now = Date.now()) {
  const resumed = await resumeUnansweredHandoffsAt(db, new Date(now).toISOString());
  return { resumed };
}
