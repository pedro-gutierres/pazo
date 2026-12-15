import { whatsappContactPhone } from '../channels';
import { catalogItemsJsonSql } from '../catalog';
import { ensureContact } from '../contacts';
import { profileAllowCatalogSql, profileRuleIdSql, ruleCanScheduleSql } from '../rules';
import { presetHasVerticalSql } from '../shared/business-presets';
import { businessAttendanceId } from '../shared/vertical-contract';
import { checkAppointmentConflict } from './availability';
import { appointmentEnd } from '../shared/dates';

export type AppointmentStatus =
  | 'awaiting_payment'
  | 'scheduled'
  | 'confirmed'
  | 'completed'
  | 'no_show'
  | 'canceled';

export interface AppointmentRecord {
  service_id: string | null;
  id: number;
  tenant_id: string;
  contact_id?: string | null;
  contact_phone: string | null;
  origin_conversation_id?: string | null;
  origin_channel?: string | null;
  contact_name: string;
  service_name: string | null;
  scheduled_at: string;
  ends_at?: string | null;
  status: AppointmentStatus;
  payment_status?: 'pending' | 'paid' | null;
  duration?: string;
  notes: string | null;
  professional_id?: number | null;
  professional_name?: string | null;
  confirmed_at?: string;
  confirmed_by?: 'human' | 'ai' | string;
  created_at: string;
}

export async function getAppointmentById(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<AppointmentRecord | null> {
  return db
    .prepare('SELECT * FROM appointments WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId)
    .first<AppointmentRecord>();
}

/** Quantos agendamentos a Agenda do painel recebe por período antes de avisar que cortou. */
export const appointmentListLimit = 1000;

/**
 * Agendamentos do período visível na Agenda, do mais cedo para o mais tarde. Datas no formato
 * AAAA-MM-DD; `from` entra e `to` não entra. `truncated` avisa quando o período passou do limite.
 */
export async function listAppointmentsBetween(
  db: D1Database,
  tenantId: string,
  range: { from: string; to: string },
): Promise<{ appointments: AppointmentRecord[]; truncated: boolean }> {
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments
       WHERE tenant_id = ?1 AND scheduled_at >= ?2 AND scheduled_at < ?3
       ORDER BY scheduled_at ASC, id ASC LIMIT ?4`,
    )
    .bind(tenantId, range.from, range.to, appointmentListLimit + 1)
    .all<AppointmentRecord>();
  const rows = results || [];
  return {
    appointments: rows.slice(0, appointmentListLimit),
    truncated: rows.length > appointmentListLimit,
  };
}

export interface CreateAppointmentResult {
  success: boolean;
  id?: number;
  notFound?: true;
  conflict?: boolean;
  message?: string;
  outsideHours?: boolean;
}

export interface AiAgendaAction {
  key: string;
  conversationId: string;
  triggerMessageId: number;
  lease: string;
  channel: 'whatsapp' | 'instagram';
  ruleId: string;
  ruleVersion: string;
  catalog?: true;
}

export type AppointmentService = {
  id: string;
  catalogSnapshot: string;
  scope: string | null;
};

export const matchingServiceSnapshot = (
  tenant: string,
  professional: string,
  catalogSnapshot: string,
  scope: string,
) =>
  `(${catalogSnapshot} IS NULL OR EXISTS (SELECT 1 FROM tenants t
    JOIN business_people bp ON bp.tenant_id=t.id
    JOIN agenda_schedules s ON s.person_id=bp.id AND s.tenant_id=t.id
    WHERE t.id=${tenant} AND ${catalogItemsJsonSql('t.id')} IS ${catalogSnapshot} AND bp.id=${professional} AND bp.active=1
    AND s.catalog_scope_json IS ${scope}))`;

export const currentAiWindow = (
  conversation: string,
  trigger: string,
  token: string,
  ruleId: string,
  version: string,
  booking = false,
) => `EXISTS (SELECT 1 FROM conversations c JOIN channel_reply_runs r ON r.conversation_id=c.id
  WHERE c.id=${conversation} AND c.tenant_id=?1 AND c.ai_paused=0 AND c.reply_scheduled_for IS NOT NULL
    AND c.last_inbound_msg_id=${trigger} AND c.reply_epoch=r.reply_epoch
    AND r.trigger_message_id=${trigger} AND r.lease_token=${token} AND r.terminal=0
    AND EXISTS (SELECT 1 FROM tenants t LEFT JOIN agenda_config ac ON ac.tenant_id=t.id
      JOIN attendance_bindings ab ON ab.tenant_id=t.id AND ab.channel_account_id=c.channel_account_id
      LEFT JOIN agenda_attendance aa ON aa.tenant_id=t.id AND aa.attendance_id=ab.attendance_id
      WHERE t.id=?1 AND t.active=1 AND ac.agenda_ready_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM channel_accounts a WHERE a.id=c.channel_account_id AND a.tenant_id=t.id
        AND a.status='connected' AND a.ai_enabled=1)
      AND ac.schedule_mode IS NOT 'request'
      AND ${presetHasVerticalSql('t.preset_id', 'agenda')}
      AND ((
        ${ruleId}='${businessAttendanceId}' AND ${version}=CASE t.vertical
          WHEN 'agenda' THEN aa.updated_at
          WHEN 'store' THEN (SELECT s.updated_at FROM store_attendance s WHERE s.tenant_id=t.id
            AND s.attendance_id=ab.attendance_id)
        END AND (${
          booking
            ? `(?24=1 AND ?18 IS NOT NULL AND ?22 IS NOT NULL AND CASE t.vertical
                WHEN 'agenda' THEN aa.allow_catalog_actions
                WHEN 'store' THEN (SELECT s.allow_catalog_actions FROM store_attendance s WHERE s.tenant_id=t.id
                  AND s.attendance_id=ab.attendance_id)
              END=1)
              OR (?24=0 AND t.vertical='agenda'
                AND EXISTS (SELECT 1 FROM json_each(aa.service_ids_json) WHERE value=?18))`
            : "t.vertical='agenda'"
        }))
      OR (t.vertical='consultive' AND (${
        booking
          ? `(?24=1 AND ?18 IS NOT NULL AND ?22 IS NOT NULL
        AND ${profileAllowCatalogSql('ab.attendance_id', 't.id')}
        AND EXISTS (SELECT 1 FROM rules ru WHERE ru.tenant_id=t.id AND ru.id=${ruleId} AND ru.updated_at=${version}
          AND ru.id=${profileRuleIdSql('ab.attendance_id', 't.id')}))
        OR (?24=0 AND `
          : ''
      }${ruleCanScheduleSql({
        attendanceId: 'ab.attendance_id',
        tenant: 't',
        id: ruleId,
        version,
        ...(booking ? { service: '?18', professional: '?9' } : {}),
      })}${booking ? ')' : ''})))))`;

export function appointmentContactPhone(phone: string | null) {
  return whatsappContactPhone(phone?.replace(/[(). -]/g, ''));
}

export async function createAppointment(
  db: D1Database,
  tenantId: string,
  contactPhone: string | null,
  contactName: string,
  serviceName: string,
  scheduledAt: string,
  status: AppointmentStatus = 'scheduled',
  notes: string = '',
  duration: string = '30 min',
  professionalId: number | null = null,
  professionalName: string | null = null,
  createdByName: string | null = null,
  phoneNumberId?: string,
  aiAction?: AiAgendaAction,
  service?: AppointmentService,
  manualAccountId?: number,
): Promise<CreateAppointmentResult> {
  const ruleRevision = aiAction
    ? JSON.stringify(
        aiAction.catalog
          ? [aiAction.ruleId, aiAction.ruleVersion, service?.id]
          : [aiAction.ruleId, aiAction.ruleVersion],
      )
    : null;
  if (aiAction) {
    const existing = await db
      .prepare(
        'SELECT id,ai_rule_revision FROM appointments WHERE tenant_id=?1 AND ai_reply_key=?2',
      )
      .bind(tenantId, aiAction.key)
      .first<{ id: number; ai_rule_revision: string }>();
    if (existing)
      return existing.ai_rule_revision === ruleRevision
        ? { success: true, id: existing.id }
        : { success: false, conflict: true };
  }
  if (!professionalId)
    return {
      success: false,
      conflict: true,
      message: 'Escolha o profissional para validar o expediente.',
    };
  // Verificação centralizada de conflitos na grade (por profissional quando informado)
  const conflictCheck = await checkAppointmentConflict(
    db,
    tenantId,
    scheduledAt,
    duration,
    undefined,
    professionalId,
  );
  if (conflictCheck.conflict) {
    if (conflictCheck.reason) {
      return {
        success: false,
        conflict: true,
        message: conflictCheck.reason,
        outsideHours: conflictCheck.outsideHours,
      };
    }
    if (conflictCheck.conflictWith) {
      const c = conflictCheck.conflictWith;
      const profSuffix = c.professional_name ? ` com ${c.professional_name}` : '';
      return {
        success: false,
        conflict: true,
        message: `Conflito de horário! Já existe agendamento${profSuffix} para ${c.contact_name} (${c.service_name || 'Atendimento'}) em ${c.scheduled_at} (${c.duration || '30 min'}).`,
      };
    }
  }

  try {
    const phone = appointmentContactPhone(contactPhone);
    const explicit = manualAccountId !== undefined || phoneNumberId !== undefined;
    const accounts =
      aiAction || (!phone && !explicit)
        ? []
        : (
            await db
              .prepare(`SELECT id,channel FROM channel_accounts
      WHERE tenant_id=?1 AND status='connected'
        AND (?2 IS NULL OR (channel='whatsapp' AND external_account_id=?2))
        AND ((?3 IS NULL AND channel='whatsapp') OR id=?3)`)
              .bind(tenantId, phoneNumberId ?? null, manualAccountId ?? null)
              .all<{ id: number; channel: string }>()
          ).results;
    if (!aiAction && explicit && accounts.length !== 1)
      return {
        success: false,
        conflict: true,
        message: 'Escolha uma conta conectada.',
      };
    const account = accounts.length === 1 ? accounts[0] : undefined;
    const accountId = account?.id ?? null;
    const origin =
      phone && account?.channel === 'whatsapp'
        ? await db
            .prepare(`SELECT c.id FROM conversations c
    JOIN tenants t ON t.id=c.tenant_id JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=t.id
    WHERE c.tenant_id=?1 AND c.channel='whatsapp' AND c.external_contact_id=?2
      AND t.active=1 AND a.channel='whatsapp' AND a.status='connected'
      AND a.id=?3`)
            .bind(tenantId, phone, account.id)
            .first<string>('id')
        : null;
    const manualContactId =
      !aiAction && !origin && phone
        ? (await ensureContact(db, tenantId, { phone, name: contactName })).id
        : null;
    // Gatilhos na gravação: `appointment_insert_guard` valida conflito/profissional;
    // `crm_booking_stage` move a conversa de origem para Agendado; `tracking_appointment_created` emite eventos.
    const result = await db
      .prepare(
        `INSERT INTO appointments (tenant_id, contact_id, contact_phone, contact_name, service_name, scheduled_at, status, notes, duration, professional_id, professional_name, ends_at, created_by_name, origin_conversation_id, origin_channel, ai_reply_key,confirmed_at,confirmed_by,service_id,ai_rule_revision,manual_channel_account_id)
       SELECT ?1, COALESCE((SELECT c.contact_id FROM conversations c WHERE c.id=?13 AND c.tenant_id=?1), ?25), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
         CASE WHEN ?13 IS NOT NULL THEN (SELECT channel FROM conversations WHERE tenant_id=?1 AND id=?13)
           ELSE (SELECT channel FROM channel_accounts WHERE tenant_id=?1 AND id=?26) END, ?14,
         CASE WHEN ?6='confirmed' THEN datetime('now') END,CASE WHEN ?6='confirmed' THEN 'human' END,?18,?21,CASE WHEN ?13 IS NULL THEN ?26 END
       WHERE (?17 IS NULL OR EXISTS (SELECT 1 FROM conversations WHERE tenant_id=?1 AND id=?13 AND channel=?17))
         AND (?26 IS NULL OR EXISTS (SELECT 1 FROM channel_accounts WHERE tenant_id=?1 AND id=?26 AND status='connected'))
         AND (?15 IS NULL OR ${currentAiWindow('?13', '?15', '?16', '?19', '?20', true)})
         AND ${matchingServiceSnapshot('?1', '?9', '?22', '?23')}`,
      )
      .bind(
        tenantId,
        contactPhone,
        contactName,
        serviceName,
        scheduledAt.replace('T', ' '),
        status,
        notes,
        duration,
        professionalId,
        professionalName,
        appointmentEnd(scheduledAt, duration),
        createdByName,
        aiAction?.conversationId ?? origin,
        aiAction?.key ?? null,
        aiAction?.triggerMessageId ?? null,
        aiAction?.lease ?? null,
        aiAction?.channel ?? null,
        service?.id ?? null,
        aiAction?.ruleId ?? null,
        aiAction?.ruleVersion ?? null,
        ruleRevision,
        service?.catalogSnapshot ?? null,
        service?.scope ?? null,
        Number(aiAction?.catalog === true),
        manualContactId,
        accountId,
      )
      .run();
    if (!result.meta.changes)
      return {
        success: false,
        conflict: true,
        message: 'O serviço, o profissional ou a conversa mudou. Atualize e tente novamente.',
      };
    return { success: true, id: result.meta.last_row_id ?? 0 };
  } catch (error) {
    if (/APPOINTMENT_CONFLICT|VALID_APPOINTMENT_REQUIRED/.test(String(error)))
      return { success: false, conflict: true, message: 'O horário ficou indisponível.' };
    throw error;
  }
}

export async function createAppointmentFromConversation(
  db: D1Database,
  tenantId: string,
  conversationId: string,
  contactName: string,
  serviceName: string,
  scheduledAt: string,
  status: AppointmentStatus = 'scheduled',
  notes = '',
  duration = '30 min',
  professionalId: number | null = null,
  professionalName: string | null = null,
  createdByName: string | null = null,
  service?: AppointmentService,
): Promise<CreateAppointmentResult> {
  const conversation = await db
    .prepare(`SELECT channel,external_contact_id FROM conversations WHERE id=?1 AND tenant_id=?2`)
    .bind(conversationId, tenantId)
    .first<{ channel: string; external_contact_id: string }>();
  if (!conversation)
    return { success: false, notFound: true, message: 'Conversa não encontrada neste negócio.' };
  if (!professionalId)
    return {
      success: false,
      conflict: true,
      message: 'Escolha o profissional para validar o expediente.',
    };
  const conflict = await checkAppointmentConflict(
    db,
    tenantId,
    scheduledAt,
    duration,
    undefined,
    professionalId,
  );
  if (conflict.conflict)
    return {
      success: false,
      conflict: true,
      message: conflict.reason || 'O horário ficou indisponível.',
    };
  try {
    // Gatilhos na gravação: `appointment_insert_guard` valida conflito/profissional;
    // `crm_booking_stage` move a conversa de origem para Agendado; `tracking_appointment_created` emite eventos.
    const result = await db
      .prepare(`INSERT INTO appointments(tenant_id,contact_id,contact_phone,contact_name,service_name,scheduled_at,
      status,notes,duration,professional_id,professional_name,ends_at,created_by_name,origin_conversation_id,origin_channel,confirmed_at,confirmed_by,service_id)
      SELECT ?1,(SELECT c.contact_id FROM conversations c WHERE c.id=?13 AND c.tenant_id=?1),?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,
        CASE WHEN ?6='confirmed' THEN datetime('now') END,CASE WHEN ?6='confirmed' THEN 'human' END,?15
      WHERE ${matchingServiceSnapshot('?1', '?9', '?16', '?17')}`)
      .bind(
        tenantId,
        conversation.channel === 'whatsapp' ? conversation.external_contact_id : null,
        contactName,
        serviceName,
        scheduledAt.replace('T', ' '),
        status,
        notes,
        duration,
        professionalId,
        professionalName,
        appointmentEnd(scheduledAt, duration),
        createdByName,
        conversationId,
        conversation.channel,
        service?.id ?? null,
        service?.catalogSnapshot ?? null,
        service?.scope ?? null,
      )
      .run();
    if (!result.meta.changes)
      return {
        success: false,
        conflict: true,
        message: 'O serviço ou o profissional mudou. Atualize e tente novamente.',
      };
    return { success: true, id: result.meta.last_row_id ?? 0 };
  } catch (error) {
    if (/APPOINTMENT_CONFLICT|VALID_APPOINTMENT_REQUIRED/.test(String(error)))
      return { success: false, conflict: true, message: 'O horário ficou indisponível.' };
    throw error;
  }
}

export async function deleteAppointment(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM appointments WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId)
    .run();
  return result.meta.changes > 0;
}
