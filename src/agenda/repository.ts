import type { ProfessionalScope } from '../catalog/catalog';
import { ruleCanScheduleSql } from '../rules/repository';
import { getTenantById } from '../account/business-repo';
import { refreshAgendaAfterProfessionalChange } from './readiness';
import { dayShiftForProfessional } from './solo';
import { whatsappConversation } from '../channels/conversations-repo';
import { validLocalDate, durationMinutes, appointmentEnd } from '../shared/dates';
import type { ProfessionalRecord } from '../shared/types';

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
  status: 'agendado' | 'pre_agendado' | 'confirmado' | 'concluido' | 'cancelado';
  duration?: string;
  notes: string | null;
  professional_id?: number | null;
  professional_name?: string | null;
  confirmed_at?: string;
  confirmed_by?: 'human' | 'ai' | string;
  created_at: string;
}

export async function listProfessionals(
  db: D1Database,
  tenantId: string,
  activeOnly = false,
): Promise<ProfessionalRecord[]> {
  const query = activeOnly
    ? 'SELECT * FROM professionals WHERE tenant_id = ?1 AND active = 1 ORDER BY name ASC, id ASC'
    : 'SELECT * FROM professionals WHERE tenant_id = ?1 ORDER BY active DESC, name ASC, id ASC';
  const { results } = await db.prepare(query).bind(tenantId).all<ProfessionalRecord>();
  return results || [];
}

export async function getProfessionalById(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<ProfessionalRecord | null> {
  return db
    .prepare('SELECT * FROM professionals WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId)
    .first<ProfessionalRecord>();
}

export async function createProfessional(
  db: D1Database,
  tenantId: string,
  input: {
    name: string;
    croCrm?: string | null;
    workingDays?: number[];
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    dailyHoursJson?: string | null;
    procedures?: string[];
    catalogScope?: ProfessionalScope;
    color?: string;
    active?: boolean;
  },
): Promise<number> {
  const workingDaysJson = JSON.stringify(
    Array.isArray(input.workingDays) && input.workingDays.length > 0
      ? input.workingDays
      : [1, 2, 3, 4, 5],
  );
  const proceduresJson = JSON.stringify(Array.isArray(input.procedures) ? input.procedures : []);
  const insert = db
    .prepare(
      `INSERT INTO professionals
         (tenant_id, name, cro_crm, working_days, start_hour, end_hour, break_start, break_end, daily_hours_json, procedures_json, color, active, catalog_scope_json)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    )
    .bind(
      tenantId,
      input.name.trim(),
      input.croCrm?.trim() || null,
      workingDaysJson,
      input.startHour || '08:00',
      input.endHour || '18:00',
      input.breakStart?.trim() || null,
      input.breakEnd?.trim() || null,
      input.dailyHoursJson ?? null,
      proceduresJson,
      input.color || '#10b981',
      input.active === false ? 0 : 1,
      input.catalogScope ? JSON.stringify(input.catalogScope) : null,
    );
  const [res] = await db.batch([insert, refreshAgendaAfterProfessionalChange(db, tenantId)]);
  return res.meta?.last_row_id ?? 0;
}

export async function updateProfessional(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    name?: string;
    croCrm?: string | null;
    workingDays?: number[];
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    dailyHoursJson?: string | null;
    procedures?: string[];
    catalogScope?: ProfessionalScope;
    expectedCatalogScope?: { scope: string | null; procedures: string };
    expectedHours?: Pick<
      ProfessionalRecord,
      'start_hour' | 'end_hour' | 'break_start' | 'break_end'
    >;
    color?: string;
    active?: boolean;
  },
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === 'string' && updates.name.trim()) {
    sets.push(`name = ?${idx}`);
    bindings.push(updates.name.trim());
    idx++;
  }
  if (typeof updates.croCrm !== 'undefined') {
    sets.push(`cro_crm = ?${idx++}`);
    bindings.push(updates.croCrm?.trim() || null);
  }
  if (Array.isArray(updates.workingDays)) {
    sets.push(`working_days = ?${idx++}`);
    bindings.push(JSON.stringify(updates.workingDays));
  }
  if (typeof updates.startHour === 'string') {
    sets.push(`start_hour = ?${idx++}`);
    bindings.push(updates.startHour);
  }
  if (typeof updates.endHour === 'string') {
    sets.push(`end_hour = ?${idx++}`);
    bindings.push(updates.endHour);
  }
  if (typeof updates.breakStart !== 'undefined') {
    sets.push(`break_start = ?${idx++}`);
    bindings.push(updates.breakStart?.trim() || null);
  }
  if (typeof updates.breakEnd !== 'undefined') {
    sets.push(`break_end = ?${idx++}`);
    bindings.push(updates.breakEnd?.trim() || null);
  }
  if (typeof updates.dailyHoursJson !== 'undefined') {
    sets.push(`daily_hours_json = ?${idx++}`);
    bindings.push(updates.dailyHoursJson ?? null);
  }
  if (Array.isArray(updates.procedures)) {
    sets.push(`procedures_json = ?${idx++}`);
    bindings.push(JSON.stringify(updates.procedures));
  }
  if (updates.catalogScope || Array.isArray(updates.procedures)) {
    sets.push(`catalog_scope_json = ?${idx++}`);
    bindings.push(updates.catalogScope ? JSON.stringify(updates.catalogScope) : null);
  }
  if (typeof updates.color === 'string' && updates.color.trim()) {
    sets.push(`color = ?${idx++}`);
    bindings.push(updates.color.trim());
  }
  if (typeof updates.active === 'boolean') {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }

  if (sets.length === 0) return false;

  const where = [`id = ?${idx++}`, `tenant_id = ?${idx++}`];
  bindings.push(id, tenantId);
  if (updates.expectedCatalogScope) {
    where.push(`catalog_scope_json IS ?${idx++}`, `procedures_json IS ?${idx++}`);
    bindings.push(updates.expectedCatalogScope.scope, updates.expectedCatalogScope.procedures);
  }
  if (updates.expectedHours) {
    const { start_hour, end_hour, break_start, break_end } = updates.expectedHours;
    where.push(
      `start_hour IS ?${idx++}`,
      `end_hour IS ?${idx++}`,
      `break_start IS ?${idx++}`,
      `break_end IS ?${idx++}`,
    );
    bindings.push(start_hour, end_hour, break_start, break_end);
  }
  const update = db
    .prepare(`UPDATE professionals SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`)
    .bind(...bindings);
  const name = typeof updates.name === 'string' ? updates.name.trim() : '';
  const statements = [update, refreshAgendaAfterProfessionalChange(db, tenantId)];
  if (name) {
    statements.push(
      db
        .prepare(`UPDATE appointments SET professional_name=?1
      WHERE professional_id=?2 AND tenant_id=?3 AND EXISTS (
        SELECT 1 FROM professionals WHERE id=?2 AND tenant_id=?3 AND name=?1
      )`)
        .bind(name, id, tenantId),
    );
  }
  const [result] = await db.batch(statements);
  return result.meta.changes > 0;
}

export async function deleteProfessional(
  db: D1Database,
  tenantId: string,
  id: number,
): Promise<void> {
  const occupied = await db
    .prepare('SELECT id FROM appointment_blocks WHERE tenant_id=?1 AND professional_id=?2 LIMIT 1')
    .bind(tenantId, id)
    .first();
  const booked = await db
    .prepare('SELECT id FROM appointments WHERE tenant_id=?1 AND professional_id=?2 LIMIT 1')
    .bind(tenantId, id)
    .first();
  if (occupied || booked) throw new Error('PROFESSIONAL_IN_USE');
  try {
    await db.batch([
      db.prepare('DELETE FROM professionals WHERE id = ?1 AND tenant_id = ?2').bind(id, tenantId),
      refreshAgendaAfterProfessionalChange(db, tenantId),
    ]);
  } catch (error) {
    if (String(error).includes('FOREIGN KEY constraint failed'))
      throw new Error('PROFESSIONAL_IN_USE');
    throw error;
  }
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

export async function listAppointments(
  db: D1Database,
  tenantId: string,
): Promise<AppointmentRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments 
       WHERE tenant_id = ?1 
       ORDER BY scheduled_at ASC, id DESC LIMIT 200`,
    )
    .bind(tenantId)
    .all<AppointmentRecord>();
  return results || [];
}

export function parseDurationMinutes(durationStr?: string | null): number {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  const hMatch = s.match(/(\d+)\s*h(?:oras?)?(?:\s*(\d+))?/);
  if (hMatch) {
    const hours = parseInt(hMatch[1], 10);
    const mins = hMatch[2] ? parseInt(hMatch[2], 10) : 0;
    return hours * 60 + mins;
  }
  const mMatch = s.match(/(\d+)\s*m/);
  if (mMatch) {
    return parseInt(mMatch[1], 10);
  }
  const num = parseInt(s, 10);
  if (!isNaN(num) && num > 0) return num;
  return 30;
}

export function parseAppointmentTimeInterval(
  scheduledAt: string,
  durationStr?: string | null,
): { date: string; startMin: number; endMin: number } | null {
  if (!validLocalDate(scheduledAt)) return null;
  const dateMatch = scheduledAt.match(/(\d{4}-\d{2}-\d{2})/);
  const timeMatch = scheduledAt.match(/(\d{2}):(\d{2})/);
  if (!dateMatch || !timeMatch) return null;

  const date = dateMatch[1];
  const startMin = parseInt(timeMatch[1], 10) * 60 + parseInt(timeMatch[2], 10);
  const durMin = parseDurationMinutes(durationStr);
  const endMin = startMin + durMin;
  if (durationMinutes(durationStr || '30 min') === null || endMin > 1440) return null;

  return { date, startMin, endMin };
}

function parseHmMinutes(hm?: string | null): number | null {
  if (!hm) return null;
  const m = String(hm)
    .trim()
    .match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  if (Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function professionalWorkingDays(professional: ProfessionalRecord): number[] {
  try {
    const parsed: unknown = JSON.parse(professional.working_days);
    if (Array.isArray(parsed)) return parsed.map(Number);
  } catch {}
  return [1, 2, 3, 4, 5];
}

export async function checkAppointmentConflict(
  db: D1Database,
  tenantId: string,
  scheduledAt: string,
  durationStr?: string | null,
  excludeId?: number,
  professionalId?: number | null,
): Promise<{
  conflict: boolean;
  reason?: string;
  conflictWith?: AppointmentRecord;
  outsideHours?: boolean;
}> {
  const targetInterval = parseAppointmentTimeInterval(scheduledAt, durationStr);
  if (!targetInterval) {
    return { conflict: true, reason: 'Informe uma data e um horário válidos.' };
  }

  if (!professionalId) return { conflict: true, reason: 'Selecione um profissional.' };
  const { results: blocks } = await db
    .prepare(
      `SELECT starts_at,ends_at FROM appointment_blocks WHERE tenant_id=?1 AND professional_id=?2`,
    )
    .bind(tenantId, professionalId)
    .all<{ starts_at: string; ends_at: string }>();
  const targetStart = `${targetInterval.date} ${String(Math.floor(targetInterval.startMin / 60)).padStart(2, '0')}:${String(targetInterval.startMin % 60).padStart(2, '0')}`;
  const targetEnd = `${targetInterval.date} ${String(Math.floor(targetInterval.endMin / 60)).padStart(2, '0')}:${String(targetInterval.endMin % 60).padStart(2, '0')}`;
  if ((blocks || []).some((b) => targetStart < b.ends_at && targetEnd > b.starts_at))
    return { conflict: true, reason: 'Horário ocupado por um bloqueio da agenda.' };

  // 1. Se um profissional foi informado, valida dia da semana, expediente e intervalo dele
  if (professionalId) {
    const prof = await getProfessionalById(db, tenantId, professionalId);
    if (!prof) return { conflict: true, reason: 'Profissional inválido.' };
    if (prof) {
      if (!prof.active) {
        return {
          conflict: true,
          reason: `O profissional ${prof.name} está pausado/inativo no momento.`,
        };
      }

      const [yy, mm, dd] = targetInterval.date.split('-').map(Number);
      const dayOfWeek = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
      const workingDays = professionalWorkingDays(prof);

      if (!workingDays.includes(dayOfWeek)) {
        const daysLabel = workingDays
          .map((d) => WEEKDAY_SHORT_PT[d] ?? '')
          .filter(Boolean)
          .join(', ');
        return {
          conflict: true,
          outsideHours: true,
          reason: `${prof.name} não atende neste dia (${WEEKDAY_SHORT_PT[dayOfWeek]}). Dias de atendimento: ${daysLabel || 'não configurados'}.`,
        };
      }

      const dayShift = dayShiftForProfessional(prof, dayOfWeek);
      const shiftStart = parseHmMinutes(dayShift.start);
      const shiftEnd = parseHmMinutes(dayShift.end);
      if (shiftStart === null || shiftEnd === null || shiftStart >= shiftEnd)
        return { conflict: true, reason: 'O expediente do profissional precisa ser corrigido.' };
      if (shiftStart !== null && shiftEnd !== null) {
        if (targetInterval.startMin < shiftStart || targetInterval.endMin > shiftEnd) {
          return {
            conflict: true,
            outsideHours: true,
            reason: `Horário fora do expediente de ${prof.name} (${dayShift.start} às ${dayShift.end}).`,
          };
        }
      }

      const breakStart = parseHmMinutes(prof.break_start);
      const breakEnd = parseHmMinutes(prof.break_end);
      if (breakStart !== null && breakEnd !== null && breakStart < breakEnd) {
        if (targetInterval.startMin < breakEnd && targetInterval.endMin > breakStart) {
          return {
            conflict: true,
            outsideHours: true,
            reason: `Horário coincide com o intervalo de ${prof.name} (${prof.break_start} às ${prof.break_end}).`,
          };
        }
      }
    }
  }

  // Verifica sobreposição de consultas do profissional.
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments 
       WHERE tenant_id = ?1 
         AND status != 'cancelado' 
         AND scheduled_at LIKE ?2 AND professional_id = ?3`,
    )
    .bind(tenantId, `${targetInterval.date}%`, professionalId)
    .all<AppointmentRecord>();

  if (!results || results.length === 0) {
    return { conflict: false };
  }

  for (const existing of results) {
    if (excludeId && existing.id === excludeId) continue;

    const exInterval = parseAppointmentTimeInterval(existing.scheduled_at, existing.duration);
    if (!exInterval) continue;

    // Conflito temporal por sobreposição de intervalos: startA < endB && endA > startB
    if (
      targetInterval.startMin < exInterval.endMin &&
      targetInterval.endMin > exInterval.startMin
    ) {
      return { conflict: true, conflictWith: existing };
    }
  }

  return { conflict: false };
}

export interface CreateAppointmentResult {
  success: boolean;
  id?: number;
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
  legacy: string;
};

const matchingServiceSnapshot = (
  tenant: string,
  professional: string,
  config: string,
  scope: string,
  legacy: string,
) =>
  `(${config} IS NULL OR EXISTS (SELECT 1 FROM tenants t JOIN professionals p ON p.tenant_id=t.id
    WHERE t.id=${tenant} AND t.bot_config IS ${config} AND p.id=${professional} AND p.active=1
    AND p.catalog_scope_json IS ${scope} AND p.procedures_json IS ${legacy}))`;

const currentAiWindow = (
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
          ? `(?25=1 AND ?18 IS NOT NULL AND ?22 IS NOT NULL
        AND json_type(t.bot_config,'$.channels.' || c.channel || '.allow_catalog_actions')='true'
        AND EXISTS (SELECT 1 FROM rules ru WHERE ru.tenant_id=t.id AND ru.id=${ruleId} AND ru.updated_at=${version}
          AND ru.id=json_extract(t.bot_config,'$.channels.' || c.channel || '.rule_id')))
        OR (?25=0 AND `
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
         AND ${matchingServiceSnapshot('?1', '?9', '?22', '?23', '?24')}`,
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
        service?.legacy ?? null,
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
    return { success: false, conflict: true, message: 'Conversa não encontrada neste negócio.' };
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
      WHERE ${matchingServiceSnapshot('?1', '?9', '?16', '?17', '?18')}`)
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
        service?.legacy ?? null,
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

export async function updateAppointmentDetails(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    status?: string;
    notes?: string;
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
    if (updates.status === 'confirmado') {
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
  if (updates.service) {
    sql +=
      ' AND ' +
      matchingServiceSnapshot(
        tenant,
        `?${paramIdx++}`,
        `?${paramIdx++}`,
        `?${paramIdx++}`,
        `?${paramIdx++}`,
      );
    sql += ` AND professional_id IS ?${paramIdx++} AND service_id IS ?${paramIdx++} AND scheduled_at IS ?${paramIdx++}`;
    bindings.push(
      updates.service.professionalId,
      updates.service.config,
      updates.service.scope,
      updates.service.legacy,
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
  if (status === 'confirmado') {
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
  contactWaId: string,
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
      .prepare(`UPDATE appointments SET status='confirmado',confirmed_at=coalesce(confirmed_at,datetime('now')),
        confirmed_by=CASE WHEN confirmed_at IS NULL THEN 'ai' ELSE confirmed_by END,ai_confirmation_key=?4
      WHERE tenant_id=?1 AND id=(SELECT id FROM appointments
        WHERE tenant_id=?1 AND origin_channel=?7
        AND ((?7='instagram' AND origin_conversation_id=?3)
          OR (?7='whatsapp' AND contact_wa_id=?2 AND (origin_conversation_id=?3 OR origin_conversation_id IS NULL)))
        AND status IN ('agendado','pre_agendado') AND (?7='instagram' OR date(scheduled_at)=date('now','-3 hours','+1 day'))
        AND (?7='whatsapp' OR scheduled_at>=datetime('now','-3 hours'))
        ORDER BY scheduled_at,id LIMIT 1)
      AND ${currentAiWindow('?3', '?5', '?6', '?8', '?9')}`)
      .bind(
        tenantId,
        contactWaId,
        aiAction.conversationId,
        aiAction.key,
        aiAction.triggerMessageId,
        aiAction.lease,
        aiAction.channel ?? 'whatsapp',
        aiAction.ruleId,
        aiAction.ruleVersion,
      )
      .run();
    return result.meta.changes > 0;
  }
  const origin = await whatsappConversation(db, tenantId, contactWaId, phoneNumberId);
  const row = await db
    .prepare(
      `SELECT id FROM appointments 
       WHERE tenant_id = ?1 AND contact_wa_id = ?2 AND (origin_conversation_id=?3 OR origin_conversation_id IS NULL) AND status IN ('agendado', 'pre_agendado')
       ORDER BY scheduled_at ASC LIMIT 1`,
    )
    .bind(tenantId, contactWaId, origin.conversationId)
    .first<{ id: number }>();
  if (row) {
    await updateAppointmentStatus(db, tenantId, row.id, 'confirmado', 'ai');
    return true;
  }
  return false;
}

function agendaLocalMinute(timestamp: number) {
  const fields = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));
  const local = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  return `${local.year}-${local.month}-${local.day} ${local.hour}:${local.minute}`;
}

const agendaMinute = (date: number) => new Date(date).toISOString().slice(0, 16).replace('T', ' ');
const agendaTime = (date: string) => Date.parse(date.replace(' ', 'T').slice(0, 16) + ':00Z');

export async function findNextMeetingSlot(
  db: D1Database,
  tenantId: string,
  professionals: ProfessionalRecord[],
  duration: string,
  earliest: number,
) {
  const minutes = durationMinutes(duration);
  if (!minutes || !professionals.length || !Number.isFinite(earliest)) return;
  const minuteMs = 60_000;
  const dayMs = 86_400_000;
  const start = agendaLocalMinute(Math.ceil(earliest / minuteMs) * minuteMs);
  const startAt = agendaTime(start);
  const endAt = startAt + 14 * dayMs;
  const busy = new Map<number, { start: number; end: number }[]>();
  const { results } = await db
    .prepare(`WITH selected AS (SELECT value FROM json_each(?4))
    SELECT professional_id,scheduled_at AS starts_at,COALESCE(ends_at,datetime(scheduled_at,'+30 minutes')) AS ends_at FROM appointments
    WHERE tenant_id=?1 AND professional_id IN selected AND status!='cancelado' AND scheduled_at<?3
      AND COALESCE(ends_at,datetime(scheduled_at,'+30 minutes'))>?2
    UNION ALL
    SELECT professional_id,starts_at,ends_at FROM appointment_blocks
    WHERE tenant_id=?1 AND professional_id IN selected AND starts_at<?3 AND ends_at>?2
    ORDER BY starts_at`)
    .bind(tenantId, start, agendaMinute(endAt), JSON.stringify(professionals.map((pro) => pro.id)))
    .all<{ professional_id: number; starts_at: string; ends_at: string }>();
  for (const item of results) {
    const intervals = busy.get(item.professional_id) ?? [];
    intervals.push({ start: agendaTime(item.starts_at), end: agendaTime(item.ends_at) });
    busy.set(item.professional_id, intervals);
  }
  const schedules = professionals.map((professional) => ({
    professional,
    days: professionalWorkingDays(professional),
    start: parseHmMinutes(professional.start_hour),
    end: parseHmMinutes(professional.end_hour),
    breakStart: parseHmMinutes(professional.break_start),
    breakEnd: parseHmMinutes(professional.break_end),
  }));
  const length = minutes * minuteMs;
  for (let day = Math.floor(startAt / dayMs) * dayMs; day < endAt; day += dayMs) {
    let best: { at: number; professional: ProfessionalRecord } | undefined;
    const dayOfWeek = new Date(day).getUTCDay();
    for (const shift of schedules) {
      if (!shift.days.includes(dayOfWeek)) continue;
      const dayShift = dayShiftForProfessional(shift.professional, dayOfWeek);
      const shiftStart = parseHmMinutes(dayShift.start);
      const shiftEnd = parseHmMinutes(dayShift.end);
      if (shiftStart === null || shiftEnd === null || shiftStart >= shiftEnd) continue;
      let at = Math.max(startAt, day + shiftStart * minuteMs);
      const end = Math.min(endAt, day + shiftEnd * minuteMs);
      const intervals = [...(busy.get(shift.professional.id) ?? [])];
      if (
        shift.breakStart !== null &&
        shift.breakEnd !== null &&
        shift.breakEnd > shift.breakStart
      ) {
        intervals.push({
          start: day + shift.breakStart * minuteMs,
          end: day + shift.breakEnd * minuteMs,
        });
        intervals.sort((first, second) => first.start - second.start);
      }
      for (const interval of intervals) {
        if (at + length <= interval.start) break;
        if (at < interval.end) at = interval.end;
      }
      if (at + length <= end && (!best || at < best.at))
        best = { at, professional: shift.professional };
    }
    if (best) return { scheduledAt: agendaMinute(best.at), professional: best.professional };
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
): Promise<void> {
  await db
    .prepare('DELETE FROM appointments WHERE id = ?1 AND tenant_id = ?2')
    .bind(id, tenantId)
    .run();
}
