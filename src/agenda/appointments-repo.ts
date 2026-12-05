import { ruleCanScheduleSql } from '../rules/repository';
import { checkAppointmentConflict, agendaLocalMinute } from './availability';
import { appointmentEnd } from '../shared/dates';

export interface AppointmentRecord {
  service_id: string | null;
  id: number;
  tenant_id: string;
  contact_wa_id: string | null;
  origin_conversation_id?: string | null;
  origin_channel?: string;
  patient_name: string;
  procedure: string | null;
  scheduled_at: string;
  status: 'agendado' | 'pre_agendado' | 'confirmado' | 'concluido' | 'nao_compareceu' | 'cancelado';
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
  channel?: 'whatsapp' | 'instagram';
  ruleId: string;
  ruleVersion: string;
  catalog?: true;
}

export type AppointmentService = {
  id: string;
  config: string;
  scope: string | null;
};

export const matchingServiceSnapshot = (
  tenant: string,
  professional: string,
  config: string,
  scope: string,
) =>
  `(${config} IS NULL OR EXISTS (SELECT 1 FROM tenants t JOIN professionals p ON p.tenant_id=t.id
    WHERE t.id=${tenant} AND t.bot_config IS ${config} AND p.id=${professional} AND p.active=1
    AND p.catalog_scope_json IS ${scope}))`;

export const currentAiWindow = (
  conversation: string,
  trigger: string,
  token: string,
  ruleId: string,
  version: string,
  booking = false,
) => `EXISTS (SELECT 1 FROM conversations c JOIN whatsapp_reply_runs r ON r.conversation_id=c.id
  WHERE c.id=${conversation} AND c.tenant_id=?1 AND c.ai_paused=0 AND c.reply_scheduled_for IS NOT NULL
    AND c.last_inbound_msg_id=${trigger} AND c.reply_epoch=r.reply_epoch
    AND r.trigger_message_id=${trigger} AND r.lease_token=${token} AND r.terminal=0
    AND EXISTS (SELECT 1 FROM tenants t WHERE t.id=?1 AND t.active=1 AND t.agenda_ready_at IS NOT NULL
      AND ((c.channel='whatsapp' AND t.whatsapp_ai_enabled=1) OR (c.channel='instagram' AND EXISTS (
        SELECT 1 FROM channel_accounts a WHERE a.id=c.channel_account_id AND a.tenant_id=t.id
          AND a.status='connected' AND a.ai_enabled=1)))
      AND t.schedule_mode IS NOT 'request'
      AND COALESCE(json_extract(t.modules_json,'$.agenda'),1)=1
      AND (${
        booking
          ? `(?24=1 AND ?18 IS NOT NULL AND ?22 IS NOT NULL
        AND json_type(t.bot_config,'$.channels.' || c.channel || '.allow_catalog_actions')='true'
        AND EXISTS (SELECT 1 FROM rules ru WHERE ru.tenant_id=t.id AND ru.id=${ruleId} AND ru.updated_at=${version}
          AND ru.id=json_extract(t.bot_config,'$.channels.' || c.channel || '.rule_id')))
        OR (?24=0 AND `
          : ''
      }${ruleCanScheduleSql({
        channel: 'c.channel',
        tenant: 't',
        id: ruleId,
        version,
        ...(booking ? { service: '?18', professional: '?9' } : {}),
      })}${booking ? ')' : ''})))`;

export async function createAppointment(
  db: D1Database,
  tenantId: string,
  contactWaId: string | null,
  patientName: string,
  procedure: string,
  scheduledAt: string,
  status: string = 'agendado',
  notes: string = '',
  duration: string = '30 min',
  professionalId: number | null = null,
  professionalName: string | null = null,
  createdByName: string | null = null,
  phoneNumberId?: string,
  aiAction?: AiAgendaAction,
  service?: AppointmentService,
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
        message: `Conflito de horário! Já existe consulta agendada${profSuffix} para ${c.patient_name} (${c.procedure || 'Consulta'}) em ${c.scheduled_at} (${c.duration || '30 min'}).`,
      };
    }
  }

  try {
    const phone =
      contactWaId && /^[+\d(). -]+$/.test(contactWaId) ? contactWaId.replace(/\D/g, '') : '';
    const origin =
      !aiAction && phone
        ? await db
            .prepare(`SELECT c.id FROM conversations c
    JOIN tenants t ON t.id=c.tenant_id JOIN channel_accounts a ON a.id=c.channel_account_id AND a.tenant_id=t.id
    WHERE c.tenant_id=?1 AND c.channel='whatsapp' AND c.external_contact_id=?2
      AND t.active=1 AND a.external_account_id=t.phone_number_id AND (?3 IS NULL OR a.external_account_id=?3)`)
            .bind(tenantId, phone, phoneNumberId ?? null)
            .first<string>('id')
        : null;
    const result = await db
      .prepare(
        `INSERT INTO appointments (tenant_id, contact_wa_id, patient_name, procedure, scheduled_at, status, notes, duration, professional_id, professional_name, ends_at, created_by_name, origin_conversation_id, origin_channel, ai_reply_key,confirmed_at,confirmed_by,service_id,ai_rule_revision)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?17, ?14,
         CASE WHEN ?6='confirmado' THEN datetime('now') END,CASE WHEN ?6='confirmado' THEN 'human' END,?18,?21
       WHERE (?15 IS NULL OR ${currentAiWindow('?13', '?15', '?16', '?19', '?20', true)})
         AND ${matchingServiceSnapshot('?1', '?9', '?22', '?23')}`,
      )
      .bind(
        tenantId,
        contactWaId,
        patientName,
        procedure,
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
        aiAction?.channel ?? 'whatsapp',
        service?.id ?? null,
        aiAction?.ruleId ?? null,
        aiAction?.ruleVersion ?? null,
        ruleRevision,
        service?.config ?? null,
        service?.scope ?? null,
        Number(aiAction?.catalog === true),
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
  patientName: string,
  procedure: string,
  scheduledAt: string,
  status = 'agendado',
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
    const result = await db
      .prepare(`INSERT INTO appointments(tenant_id,contact_wa_id,patient_name,procedure,scheduled_at,
      status,notes,duration,professional_id,professional_name,ends_at,created_by_name,origin_conversation_id,origin_channel,confirmed_at,confirmed_by,service_id)
      SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,
        CASE WHEN ?6='confirmado' THEN datetime('now') END,CASE WHEN ?6='confirmado' THEN 'human' END,?15
      WHERE ${matchingServiceSnapshot('?1', '?9', '?16', '?17')}`)
      .bind(
        tenantId,
        conversation.channel === 'whatsapp' ? conversation.external_contact_id : null,
        patientName,
        procedure,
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
        service?.config ?? null,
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

export async function getUpcomingAppointments(
  db: D1Database,
  tenantId: string,
  days: number = 14,
): Promise<AppointmentRecord[]> {
  const start = agendaLocalMinute(Date.now());
  const end = new Date(Date.parse(start.replace(' ', 'T') + ':00Z') + days * 86_400_000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments
       WHERE tenant_id = ?1 AND status != 'cancelado' AND scheduled_at < ?3
         AND (scheduled_at >= ?2 OR COALESCE(ends_at,datetime(scheduled_at,'+30 minutes')) > ?2)
       ORDER BY scheduled_at ASC LIMIT 100`,
    )
    .bind(tenantId, start, end)
    .all<AppointmentRecord>();
  const { results: blocks } = await db
    .prepare(`SELECT b.*,p.name AS professional_name FROM appointment_blocks b
    JOIN professionals p ON p.id=b.professional_id AND p.tenant_id=b.tenant_id
    WHERE b.tenant_id=?1 AND b.ends_at>?2 AND b.starts_at<?3 ORDER BY b.starts_at LIMIT 200`)
    .bind(tenantId, start, end)
    .all<{
      id: number;
      starts_at: string;
      ends_at: string;
      professional_id: number;
      professional_name: string;
    }>();
  const occupations = (blocks || []).map((b) => ({
    id: -b.id,
    tenant_id: tenantId,
    contact_wa_id: '',
    patient_name: '',
    service_id: null,
    procedure: 'Horário bloqueado',
    scheduled_at: b.starts_at,
    status: 'agendado' as const,
    notes: null,
    duration: `${Math.round((Date.parse(b.ends_at.replace(' ', 'T') + 'Z') - Date.parse(b.starts_at.replace(' ', 'T') + 'Z')) / 60000)} min`,
    professional_id: b.professional_id,
    professional_name: b.professional_name,
    created_at: '',
  }));
  return [...(results || []), ...occupations];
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
