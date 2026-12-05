// Depois de uma transferência, a IA volta sozinha se ninguém da equipe responder ao contato
// em 12 h. Pausa manual e pausa técnica (falha de envio) nunca voltam sozinhas.
export const aiAutoResumeHours = 12;

export function aiResumeAt(now: number) {
  return new Date(now + aiAutoResumeHours * 3_600_000).toISOString();
}

const teamReplied = `EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=conversations.id
  AND m.tenant_id=conversations.tenant_id AND m.direction='out'
  AND (m.status='human' OR m.wa_origin='business_app')
  AND julianday(m.created_at)>=julianday(coalesce(conversations.handoff_at,'')))`;

export async function resumeUnansweredHandoffs(db: D1Database, now = Date.now()) {
  const at = new Date(now).toISOString();
  const due = `ai_resume_at IS NOT NULL AND julianday(ai_resume_at)<=julianday(?1)`;
  const [resumed] = await db.batch([
    db
      .prepare(`UPDATE conversations SET ai_paused=0,handoff_reason=NULL,handoff_at=NULL,ai_resume_at=NULL,
        ai_auto_resumed_at=?1,reply_epoch=reply_epoch+1,updated_at=datetime('now')
      WHERE ${due} AND ai_paused=1 AND NOT ${teamReplied}`)
      .bind(at),
    // A equipe assumiu (ou a pausa já saiu): a conversa fica como está.
    db.prepare(`UPDATE conversations SET ai_resume_at=NULL WHERE ${due}`).bind(at),
  ]);
  return { resumed: resumed?.meta.changes ?? 0 };
}
