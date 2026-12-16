import {
  type AppointmentService,
  getAppointmentById,
  matchingServiceSnapshot,
  type AiAgendaAction,
  currentAiWindow,
} from './appointments-repo';
import { appointmentEnd } from '../shared/dates';
import { settledAppointmentStatusesSql } from './attendance-sql';
import { whatsappConversation } from '../channels';
import { replacementAccount } from './agenda-delivery-repo';

export async function updateAppointmentDetails(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    status?: string;
    notes?: string | null;
    scheduledAt?: string;
    professionalId?: number | null;
    professionalName?: string | null;
    service?: AppointmentService & {
      professionalId: number;
      previousProfessionalId: number | null;
      previousScheduledAt: string;
    };
  },
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let paramIdx = 1;

  if (typeof updates.status !== 'undefined') {
    sets.push(`status = ?${paramIdx++}`);
    bindings.push(updates.status);
    if (updates.status === 'confirmed') {
      sets.push(`confirmed_at = COALESCE(confirmed_at,datetime('now'))`);
      sets.push(`confirmed_by = CASE WHEN confirmed_at IS NULL THEN 'human' ELSE confirmed_by END`);
    }
  }
  if (typeof updates.notes !== 'undefined') {
    sets.push(`notes = ?${paramIdx++}`);
    bindings.push(updates.notes);
  }
  if (typeof updates.scheduledAt !== 'undefined') {
    const current = await getAppointmentById(db, tenantId, id);
    if (!current) return false;
    sets.push(`scheduled_at = ?${paramIdx++}`, `ends_at = ?${paramIdx++}`);
    bindings.push(
      updates.scheduledAt.replace('T', ' '),
      appointmentEnd(updates.scheduledAt, current.duration ?? '30 min'),
    );
  }
  if (typeof updates.professionalId !== 'undefined') {
    sets.push(`professional_id = ?${paramIdx++}`);
    bindings.push(updates.professionalId);
  }
  if (typeof updates.professionalName !== 'undefined') {
    sets.push(`professional_name = ?${paramIdx++}`);
    bindings.push(updates.professionalName);
  }

  if (!sets.length) return true;
  const tenant = `?${paramIdx + 1}`;
  let sql = `UPDATE appointments SET ${sets.join(', ')} WHERE id = ?${paramIdx++} AND tenant_id = ?${paramIdx++}`;
  bindings.push(id, tenantId);
  // A situação só muda enquanto o resultado do atendimento não foi registrado, mesmo que o
  // "Para confirmar" grave entre a leitura da rota e esta gravação.
  if (typeof updates.status !== 'undefined')
    sql += ` AND status NOT IN ${settledAppointmentStatusesSql}`;
  if (updates.service) {
    sql +=
      ' AND ' +
      matchingServiceSnapshot(tenant, `?${paramIdx++}`, `?${paramIdx++}`, `?${paramIdx++}`);
    sql += ` AND professional_id IS ?${paramIdx++} AND service_id IS ?${paramIdx++} AND scheduled_at IS ?${paramIdx++}`;
    bindings.push(
      updates.service.professionalId,
      updates.service.catalogSnapshot,
      updates.service.scope,
      updates.service.previousProfessionalId,
      updates.service.id,
      updates.service.previousScheduledAt,
    );
  }
  return Boolean(
    (
      await db
        .prepare(sql)
        .bind(...bindings)
        .run()
    ).meta.changes,
  );
}

export async function updateAppointmentStatus(
  db: D1Database,
  tenantId: string,
  id: number,
  status: string,
  confirmedBy?: 'human' | 'ai',
): Promise<void> {
  if (status === 'confirmed') {
    await db
      .prepare(
        `UPDATE appointments SET status=?1,confirmed_at=coalesce(confirmed_at,datetime('now')),
          confirmed_by=CASE WHEN confirmed_at IS NULL THEN ?2 ELSE confirmed_by END WHERE id=?3 AND tenant_id=?4`,
      )
      .bind(status, confirmedBy || 'human', id, tenantId)
      .run();
  } else {
    await db
      .prepare('UPDATE appointments SET status = ?1 WHERE id = ?2 AND tenant_id = ?3')
      .bind(status, id, tenantId)
      .run();
  }
}

export async function confirmUpcomingAppointmentForContact(
  db: D1Database,
  tenantId: string,
  contactPhone: string,
  phoneNumberId?: string,
  aiAction?: AiAgendaAction,
): Promise<boolean> {
  if (aiAction) {
    const existing = await db
      .prepare('SELECT id FROM appointments WHERE tenant_id=?1 AND ai_confirmation_key=?2')
      .bind(tenantId, aiAction.key)
      .first<number>('id');
    if (existing) return true;
    const result = await db
      .prepare(`UPDATE appointments SET status='confirmed',confirmed_at=coalesce(confirmed_at,datetime('now')),
        confirmed_by=CASE WHEN confirmed_at IS NULL THEN 'ai' ELSE confirmed_by END,ai_confirmation_key=?4
      WHERE tenant_id=?1 AND id=(SELECT a.id FROM appointments a
        WHERE a.tenant_id=?1 AND a.origin_channel=?7
        AND EXISTS (SELECT 1 FROM conversations c
          WHERE c.id=?3 AND c.tenant_id=a.tenant_id AND c.channel=a.origin_channel
          AND ((c.channel='instagram' AND a.origin_conversation_id=c.id)
            OR (c.channel='whatsapp' AND (a.contact_phone=?2 OR a.contact_id=c.contact_id)
              AND (a.origin_conversation_id=c.id
                OR (a.origin_conversation_id IS NULL AND a.manual_channel_account_id=c.channel_account_id)
                OR c.channel_account_id=${replacementAccount}))))
        AND status='scheduled' AND (?7='instagram' OR date(scheduled_at)=date('now','-3 hours','+1 day'))
        AND (?7='whatsapp' OR scheduled_at>=datetime('now','-3 hours'))
        ORDER BY scheduled_at,id LIMIT 1)
      AND ${currentAiWindow('?3', '?5', '?6', '?8', '?9')}`)
      .bind(
        tenantId,
        contactPhone,
        aiAction.conversationId,
        aiAction.key,
        aiAction.triggerMessageId,
        aiAction.lease,
        aiAction.channel,
        aiAction.ruleId,
        aiAction.ruleVersion,
      )
      .run();
    return result.meta.changes > 0;
  }
  if (!phoneNumberId?.trim()) return false;
  const origin = await whatsappConversation(db, tenantId, contactPhone, phoneNumberId);
  const row = await db
    .prepare(
      `SELECT a.id FROM appointments a
       WHERE tenant_id=?1 AND contact_phone=?2 AND origin_channel='whatsapp' AND status='scheduled'
         AND (origin_conversation_id=?3 OR (origin_conversation_id IS NULL AND manual_channel_account_id=?4)
           OR ?4=${replacementAccount})
       ORDER BY scheduled_at ASC LIMIT 1`,
    )
    .bind(tenantId, contactPhone, origin.conversationId, origin.accountId)
    .first<{ id: number }>();
  if (row) {
    await updateAppointmentStatus(db, tenantId, row.id, 'confirmed', 'ai');
    return true;
  }
  return false;
}
