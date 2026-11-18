// Tudo que lê e escreve no banco (D1). Toda consulta passa por tenant_id:
// é isso que impede a conversa de uma clínica de aparecer em outra.
import { validLocalDate, durationMinutes, appointmentEnd } from "./dates";
import type {
  InboundJob,
  Tenant,
  ConversationSummary,
  ConversationMessage,
  BotConfig,
  ProfessionalRecord,
  ClinicUserSummary,
  TenantTrialInfo,
} from "./types";
import type { ChatTurn } from "./claude";
import { tenantOfferSelect, tenantOfferFrom } from "./plans";

export async function getTenantByPhoneNumberId(db: D1Database, phoneNumberId: string): Promise<Tenant | null> {
  return db
    .prepare(`SELECT ${tenantOfferSelect} ${tenantOfferFrom} WHERE tenants.phone_number_id = ?1`)
    .bind(phoneNumberId)
    .first<Tenant>();
}

export async function getTenantById(db: D1Database, tenantId: string): Promise<Tenant | null> {
  return db
    .prepare(`SELECT ${tenantOfferSelect} ${tenantOfferFrom} WHERE tenants.id = ?1`)
    .bind(tenantId)
    .first<Tenant>();
}

export function isConfiguredPhoneNumberId(phoneNumberId?: string | null): boolean {
  const trimmed = phoneNumberId?.trim();
  return Boolean(trimmed && !trimmed.startsWith("unconfigured:"));
}

export async function isAiPaused(db: D1Database, tenantId: string, contact: string): Promise<boolean> {
  const row = await db
    .prepare("SELECT ai_paused FROM conversation_states WHERE tenant_id = ?1 AND contact_wa_id = ?2")
    .bind(tenantId, contact)
    .first<{ ai_paused: number }>();
  return row?.ai_paused === 1;
}

export async function setAiPaused(db: D1Database, tenantId: string, contact: string, paused: boolean): Promise<void> {
  await db
    .prepare(
      `INSERT INTO conversation_states (tenant_id, contact_wa_id, ai_paused, updated_at)
       VALUES (?1, ?2, ?3, datetime('now'))
       ON CONFLICT(tenant_id, contact_wa_id) DO UPDATE SET ai_paused = excluded.ai_paused, updated_at = datetime('now')`,
    )
    .bind(tenantId, contact, paused ? 1 : 0)
    .run();
}

// Grava a mensagem recebida. A Meta às vezes entrega a mesma mensagem duas vezes;
// o campo único wa_message_id evita responder em dobro.
//  "new"   -> primeira vez: processar
//  "retry" -> já existia mas ainda sem resposta (falhou antes): processar de novo
//  "done"  -> já respondida: ignorar
export async function claimInbound(db: D1Database, tenantId: string, job: InboundJob): Promise<"new" | "retry" | "done"> {
  const r = await db
    .prepare(
      `INSERT OR IGNORE INTO messages (tenant_id, contact_wa_id, contact_name, direction, wa_message_id, body)
       VALUES (?1, ?2, ?3, 'in', ?4, ?5)`,
    )
    .bind(tenantId, job.from, job.contactName ?? null, job.waMessageId, job.text)
    .run();

  if (r.meta.changes === 1) return "new";

  const row = await db
    .prepare("SELECT status FROM messages WHERE wa_message_id = ?1")
    .bind(job.waMessageId)
    .first<{ status: string }>();
  return row?.status === "answered" ? "done" : "retry";
}

export async function getInboundMessageByWaId(
  db: D1Database,
  waMessageId: string,
): Promise<{ body: string | null; media_key: string | null; media_mime: string | null; media_type: string | null } | null> {
  return db
    .prepare("SELECT body, media_key, media_mime, media_type FROM messages WHERE wa_message_id = ?1")
    .bind(waMessageId)
    .first<{ body: string | null; media_key: string | null; media_mime: string | null; media_type: string | null }>();
}

export async function updateInboundMessageMediaAndBody(
  db: D1Database,
  waMessageId: string,
  body: string | null,
  mediaKey: string | null,
  mediaMime: string | null,
  mediaType: string | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE messages
       SET body = ?2, media_key = ?3, media_mime = ?4, media_type = ?5
       WHERE wa_message_id = ?1`,
    )
    .bind(waMessageId, body, mediaKey, mediaMime, mediaType)
    .run();
}

export async function getMessageMediaForTenant(
  db: D1Database,
  tenantId: string,
  msgId: number,
): Promise<{ id: number; media_key: string | null; media_mime: string | null; media_type: string | null; created_at: string } | null> {
  return db
    .prepare(
      `SELECT id, media_key, media_mime, media_type, created_at
       FROM messages
       WHERE id = ?1 AND tenant_id = ?2`,
    )
    .bind(msgId, tenantId)
    .first<{ id: number; media_key: string | null; media_mime: string | null; media_type: string | null; created_at: string }>();
}

// Últimas mensagens da conversa, no formato que o Claude espera.
export async function loadHistory(db: D1Database, tenantId: string, contact: string, limit = 20): Promise<ChatTurn[]> {
  const { results } = await db
    .prepare(
      `SELECT direction, body FROM messages
       WHERE tenant_id = ?1 AND contact_wa_id = ?2 AND body IS NOT NULL
       ORDER BY id DESC LIMIT ?3`,
    )
    .bind(tenantId, contact, limit)
    .all<{ direction: "in" | "out"; body: string }>();

  const turns: ChatTurn[] = results
    .reverse()
    .map((m) => ({ role: m.direction === "in" ? "user" : "assistant", content: m.body }));

  // O Claude exige que a conversa comece com uma fala do usuário.
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}

export async function saveOutbound(
  db: D1Database,
  tenantId: string,
  contact: string,
  body: string,
  waMessageId: string | null,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO messages (tenant_id, contact_wa_id, direction, wa_message_id, body, status)
       VALUES (?1, ?2, 'out', ?3, ?4, 'sent')`,
    )
    .bind(tenantId, contact, waMessageId, body)
    .run();
}

export async function saveHumanOutbound(
  db: D1Database,
  tenantId: string,
  contact: string,
  body: string,
  waMessageId: string | null = null,
): Promise<void> {
  const fallbackId = `human_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  await db
    .prepare(
      `INSERT INTO messages (tenant_id, contact_wa_id, direction, wa_message_id, body, status)
       VALUES (?1, ?2, 'out', ?3, ?4, 'human')`,
    )
    .bind(tenantId, contact, waMessageId ?? fallbackId, body)
    .run();
}

export async function markAnswered(db: D1Database, waMessageId: string): Promise<void> {
  await db.prepare("UPDATE messages SET status = 'answered' WHERE wa_message_id = ?1").bind(waMessageId).run();
}

// Lista todas as conversas do tenant para a coluna da esquerda da recepcionista
export async function listConversations(db: D1Database, tenantId: string): Promise<ConversationSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT 
         m.contact_wa_id,
         COALESCE(names.contact_name, m.contact_name, m.contact_wa_id) as contact_name,
         m.body as last_body,
         m.direction as last_direction,
         m.status as last_status,
         m.created_at as last_created_at,
         COALESCE(cs.ai_paused, 0) as ai_paused,
         latest.total_count as message_count
       FROM messages m
       INNER JOIN (
         SELECT contact_wa_id, MAX(id) as max_id, COUNT(id) as total_count
         FROM messages
         WHERE tenant_id = ?1
         GROUP BY contact_wa_id
       ) latest ON m.id = latest.max_id
       LEFT JOIN (
         SELECT contact_wa_id, contact_name
         FROM messages
         WHERE tenant_id = ?1 AND contact_name IS NOT NULL AND contact_name != ''
         GROUP BY contact_wa_id
       ) names ON m.contact_wa_id = names.contact_wa_id
       LEFT JOIN conversation_states cs 
         ON cs.tenant_id = m.tenant_id AND cs.contact_wa_id = m.contact_wa_id
       ORDER BY m.id DESC;`
    )
    .bind(tenantId)
    .all<ConversationSummary>();

  return results;
}

export interface SyncState {
  latestId: number;
  activeLatestId: number;
  activeAiPaused: boolean;
}

// Checagem ultra-leve de 1 linha de leitura no D1 (substitui polling pesado)
export async function getSyncState(
  db: D1Database,
  tenantId: string,
  activeContact: string | null = null,
): Promise<SyncState> {
  if (activeContact) {
    const row = await db
      .prepare(
        `SELECT 
           COALESCE(MAX(m.id), 0) as latest_id,
           COALESCE(MAX(CASE WHEN m.contact_wa_id = ?2 THEN m.id ELSE 0 END), 0) as active_latest_id,
           COALESCE((SELECT cs.ai_paused FROM conversation_states cs WHERE cs.tenant_id = ?1 AND cs.contact_wa_id = ?2), 0) as active_ai_paused
         FROM messages m
         WHERE m.tenant_id = ?1;`
      )
      .bind(tenantId, activeContact)
      .first<{ latest_id: number; active_latest_id: number; active_ai_paused: number }>();

    return {
      latestId: row?.latest_id ?? 0,
      activeLatestId: row?.active_latest_id ?? 0,
      activeAiPaused: row?.active_ai_paused === 1,
    };
  }

  const row = await db
    .prepare("SELECT COALESCE(MAX(id), 0) as latest_id FROM messages WHERE tenant_id = ?1")
    .bind(tenantId)
    .first<{ latest_id: number }>();

  return {
    latestId: row?.latest_id ?? 0,
    activeLatestId: 0,
    activeAiPaused: false,
  };
}

// Retorna todas as mensagens de um contato específico
export async function getConversationMessages(
  db: D1Database,
  tenantId: string,
  contact: string,
  limit = 100,
): Promise<ConversationMessage[]> {
  const { results } = await db
    .prepare(
      `SELECT id, tenant_id, contact_wa_id, contact_name, direction, body, status, media_key, media_mime, media_type, created_at
       FROM messages
       WHERE tenant_id = ?1 AND contact_wa_id = ?2
       ORDER BY id ASC
       LIMIT ?3`,
    )
    .bind(tenantId, contact, limit)
    .all<ConversationMessage>();

  return results;
}

export async function clearConversation(db: D1Database, tenantId: string, contact: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT media_key FROM messages WHERE tenant_id = ?1 AND contact_wa_id = ?2 AND media_key IS NOT NULL")
    .bind(tenantId, contact)
    .all<{ media_key: string }>();

  await db
    .prepare("DELETE FROM messages WHERE tenant_id = ?1 AND contact_wa_id = ?2")
    .bind(tenantId, contact)
    .run();

  return (results || []).map((r) => r.media_key).filter(Boolean);
}

// -----------------------------------------------------------------------------
// GESTÃO DE USUÁRIOS & AGENDAMENTOS (CRM & AUTH)
// -----------------------------------------------------------------------------
export interface UserRecord {
  id: number;
  slug?: string;
  tenant_id: string;
  email: string;
  password_hash: string;
  name: string;
  role: string;
  active?: number;
  created_at: string;
  plan_tier?: "free" | "pro" | "ultra" | null;
  plan_offer_id?: string | null;
  subscription_starts_at?: string | null;
  subscription_ends_at?: string | null;
  paddle_customer_id?: string | null;
  paddle_subscription_id?: string | null;
  billing_cycle?: "monthly" | "yearly" | string | null;
  auto_renew?: number;
  commercial_status?: string | null;
  quota_anchor_at?: string | null;
  quota_bridge_at?: string | null;
  plan_price_id?: string | null;
  plan_status?: "trial" | "active" | "past_due" | "canceled" | string;
  billing_status?: string | null;
  billing_event_at?: string | null;
  billing_next_at?: string | null;
  billing_recheck_at?: number;
  billing_lock_until?: number;
  billing_lock_token?: string | null;
  renewal_canceled_at?: string | null;
  paid_transaction_id?: string | null;
  paid_access_revoked?: number;
  active_offer?: string | null;
  free_offer?: string | null;
}

export interface AppointmentRecord {
  id: number;
  tenant_id: string;
  contact_wa_id: string;
  patient_name: string;
  procedure: string | null;
  scheduled_at: string;
  status: "agendado" | "pre_agendado" | "confirmado" | "concluido" | "cancelado";
  duration?: string;
  notes: string | null;
  professional_id?: number | null;
  professional_name?: string | null;
  confirmed_at?: string;
  confirmed_by?: "human" | "ai" | string;
  created_at: string;
}

export async function getUserByEmail(db: D1Database, email: string): Promise<UserRecord | null> {
  return db.prepare("SELECT * FROM users WHERE email = ?1").bind(email.toLowerCase().trim()).first<UserRecord>();
}

export async function getUserById(db: D1Database, id: number): Promise<UserRecord | null> {
  return db.prepare("SELECT * FROM users WHERE id = ?1").bind(id).first<UserRecord>();
}

// -----------------------------------------------------------------------------
// GESTÃO DE PROFISSIONAIS (DENTISTAS / ESTETICISTAS POR CLÍNICA)
// -----------------------------------------------------------------------------
export async function listProfessionals(
  db: D1Database,
  tenantId: string,
  activeOnly = false
): Promise<ProfessionalRecord[]> {
  const query = activeOnly
    ? "SELECT * FROM professionals WHERE tenant_id = ?1 AND active = 1 ORDER BY name ASC, id ASC"
    : "SELECT * FROM professionals WHERE tenant_id = ?1 ORDER BY active DESC, name ASC, id ASC";
  const { results } = await db.prepare(query).bind(tenantId).all<ProfessionalRecord>();
  return results || [];
}

export async function getProfessionalById(
  db: D1Database,
  tenantId: string,
  id: number
): Promise<ProfessionalRecord | null> {
  return db
    .prepare("SELECT * FROM professionals WHERE id = ?1 AND tenant_id = ?2")
    .bind(id, tenantId)
    .first<ProfessionalRecord>();
}

export async function createProfessional(
  db: D1Database,
  tenantId: string,
  input: {
    name: string;
    specialty?: string | null;
    croCrm?: string | null;
    workingDays?: number[];
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    procedures?: string[];
    color?: string;
    active?: boolean;
  }
): Promise<number> {
  const workingDaysJson = JSON.stringify(
    Array.isArray(input.workingDays) && input.workingDays.length > 0 ? input.workingDays : [1, 2, 3, 4, 5]
  );
  const proceduresJson = JSON.stringify(Array.isArray(input.procedures) ? input.procedures : []);
  const res = await db
    .prepare(
      `INSERT INTO professionals
         (tenant_id, name, specialty, cro_crm, working_days, start_hour, end_hour, break_start, break_end, procedures_json, color, active)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
    )
    .bind(
      tenantId,
      input.name.trim(),
      input.specialty?.trim() || null,
      input.croCrm?.trim() || null,
      workingDaysJson,
      input.startHour || "08:00",
      input.endHour || "18:00",
      input.breakStart?.trim() || null,
      input.breakEnd?.trim() || null,
      proceduresJson,
      input.color || "#10b981",
      input.active === false ? 0 : 1
    )
    .run();
  return res.meta?.last_row_id ?? 0;
}

export async function updateProfessional(
  db: D1Database,
  tenantId: string,
  id: number,
  updates: {
    name?: string;
    specialty?: string | null;
    croCrm?: string | null;
    workingDays?: number[];
    startHour?: string;
    endHour?: string;
    breakStart?: string | null;
    breakEnd?: string | null;
    procedures?: string[];
    color?: string;
    active?: boolean;
  }
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    sets.push(`name = ?${idx++}`);
    bindings.push(updates.name.trim());
  }
  if (typeof updates.specialty !== "undefined") {
    sets.push(`specialty = ?${idx++}`);
    bindings.push(updates.specialty?.trim() || null);
  }
  if (typeof updates.croCrm !== "undefined") {
    sets.push(`cro_crm = ?${idx++}`);
    bindings.push(updates.croCrm?.trim() || null);
  }
  if (Array.isArray(updates.workingDays)) {
    sets.push(`working_days = ?${idx++}`);
    bindings.push(JSON.stringify(updates.workingDays));
  }
  if (typeof updates.startHour === "string") {
    sets.push(`start_hour = ?${idx++}`);
    bindings.push(updates.startHour);
  }
  if (typeof updates.endHour === "string") {
    sets.push(`end_hour = ?${idx++}`);
    bindings.push(updates.endHour);
  }
  if (typeof updates.breakStart !== "undefined") {
    sets.push(`break_start = ?${idx++}`);
    bindings.push(updates.breakStart?.trim() || null);
  }
  if (typeof updates.breakEnd !== "undefined") {
    sets.push(`break_end = ?${idx++}`);
    bindings.push(updates.breakEnd?.trim() || null);
  }
  if (Array.isArray(updates.procedures)) {
    sets.push(`procedures_json = ?${idx++}`);
    bindings.push(JSON.stringify(updates.procedures));
  }
  if (typeof updates.color === "string" && updates.color.trim()) {
    sets.push(`color = ?${idx++}`);
    bindings.push(updates.color.trim());
  }
  if (typeof updates.active === "boolean") {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }

  if (sets.length === 0) return false;

  bindings.push(id, tenantId);
  const res = await db
    .prepare(`UPDATE professionals SET ${sets.join(", ")} WHERE id = ?${idx++} AND tenant_id = ?${idx}`)
    .bind(...bindings)
    .run();

  if ((res.meta?.changes ?? 0) > 0 && typeof updates.name === "string" && updates.name.trim()) {
    await db
      .prepare("UPDATE appointments SET professional_name = ?1 WHERE professional_id = ?2 AND tenant_id = ?3")
      .bind(updates.name.trim(), id, tenantId)
      .run();
  }

  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteProfessional(db: D1Database, tenantId: string, id: number): Promise<void> {
  const owner=await getTenantById(db,tenantId);
  const occupied=await db.prepare('SELECT id FROM appointment_blocks WHERE tenant_id=?1 AND professional_id=?2 LIMIT 1').bind(tenantId,id).first();
  const booked=owner?.commercial_status!=='legacy' ? await db.prepare("SELECT id FROM appointments WHERE tenant_id=?1 AND professional_id=?2 AND status!='cancelado' LIMIT 1").bind(tenantId,id).first() : null;
  if(occupied || booked) throw new Error('PROFESSIONAL_IN_USE');
  // Desvincula agendamentos existentes mantendo professional_name histórico antes de excluir
  await db.batch([
    db.prepare("UPDATE appointments SET professional_id = NULL WHERE professional_id = ?1 AND tenant_id = ?2").bind(id, tenantId),
    db.prepare("DELETE FROM professionals WHERE id = ?1 AND tenant_id = ?2").bind(id, tenantId),
  ]);
}

export async function getAppointmentById(
  db: D1Database,
  tenantId: string,
  id: number
): Promise<AppointmentRecord | null> {
  return db
    .prepare("SELECT * FROM appointments WHERE id = ?1 AND tenant_id = ?2")
    .bind(id, tenantId)
    .first<AppointmentRecord>();
}

export async function listAppointments(db: D1Database, tenantId: string): Promise<AppointmentRecord[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments 
       WHERE tenant_id = ?1 
       ORDER BY scheduled_at ASC, id DESC LIMIT 200`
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
  durationStr?: string | null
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
  const m = String(hm).trim().match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  if (Number(m[1])>23 || Number(m[2])>59) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

const WEEKDAY_SHORT_PT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export async function checkAppointmentConflict(
  db: D1Database,
  tenantId: string,
  scheduledAt: string,
  durationStr?: string | null,
  excludeId?: number,
  professionalId?: number | null
): Promise<{ conflict: boolean; reason?: string; conflictWith?: AppointmentRecord }> {
  const targetInterval = parseAppointmentTimeInterval(scheduledAt, durationStr);
  if (!targetInterval) {
    return { conflict: true, reason: "Informe uma data e um horário válidos." };
  }

  const { results: blocks } = await db.prepare(`SELECT starts_at,ends_at FROM appointment_blocks WHERE tenant_id=?1 AND (?2 IS NULL OR professional_id=?2)`).bind(tenantId, professionalId ?? null).all<{starts_at:string;ends_at:string}>();
  const targetStart = `${targetInterval.date} ${String(Math.floor(targetInterval.startMin / 60)).padStart(2,"0")}:${String(targetInterval.startMin % 60).padStart(2,"0")}`;
  const targetEnd = `${targetInterval.date} ${String(Math.floor(targetInterval.endMin / 60)).padStart(2,"0")}:${String(targetInterval.endMin % 60).padStart(2,"0")}`;
  if ((blocks || []).some(b => targetStart < b.ends_at && targetEnd > b.starts_at)) return { conflict: true, reason: "Horário ocupado por um bloqueio da agenda." };

  // 1. Se um profissional foi informado, valida dia da semana, expediente e intervalo dele
  if (professionalId) {
    const prof = await getProfessionalById(db, tenantId, professionalId);
    if (!prof) return { conflict: true, reason: "Profissional inválido." };
    if (prof) {
      if (!prof.active) {
        return { conflict: true, reason: `O profissional ${prof.name} está pausado/inativo no momento.` };
      }

      const [yy, mm, dd] = targetInterval.date.split("-").map(Number);
      const dayOfWeek = new Date(Date.UTC(yy, mm - 1, dd)).getUTCDay();
      let workingDays: number[] = [1, 2, 3, 4, 5];
      try {
        const parsedDays = JSON.parse(prof.working_days);
        if (Array.isArray(parsedDays)) workingDays = parsedDays.map(Number);
      } catch {}

      if (!workingDays.includes(dayOfWeek)) {
        const daysLabel = workingDays.map((d) => WEEKDAY_SHORT_PT[d] ?? "").filter(Boolean).join(", ");
        return {
          conflict: true,
          reason: `${prof.name} não atende neste dia (${WEEKDAY_SHORT_PT[dayOfWeek]}). Dias de atendimento: ${daysLabel || "não configurados"}.`,
        };
      }

      const shiftStart = parseHmMinutes(prof.start_hour);
      const shiftEnd = parseHmMinutes(prof.end_hour);
      if (shiftStart===null || shiftEnd===null || shiftStart>=shiftEnd)
        return {conflict:true,reason:'O expediente do profissional precisa ser corrigido.'};
      if (shiftStart !== null && shiftEnd !== null) {
        if (targetInterval.startMin < shiftStart || targetInterval.endMin > shiftEnd) {
          return {
            conflict: true,
            reason: `Horário fora do expediente de ${prof.name} (${prof.start_hour} às ${prof.end_hour}).`,
          };
        }
      }

      const breakStart = parseHmMinutes(prof.break_start);
      const breakEnd = parseHmMinutes(prof.break_end);
      if (breakStart !== null && breakEnd !== null && breakStart < breakEnd) {
        if (targetInterval.startMin < breakEnd && targetInterval.endMin > breakStart) {
          return {
            conflict: true,
            reason: `Horário coincide com o intervalo de ${prof.name} (${prof.break_start} às ${prof.break_end}).`,
          };
        }
      }
    }
  }

  // 2. Verifica sobreposição de consultas na agenda do mesmo profissional (ou geral se sem profissional)
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments 
       WHERE tenant_id = ?1 
         AND status != 'cancelado' 
         AND scheduled_at LIKE ?2`
    )
    .bind(tenantId, `%${targetInterval.date}%`)
    .all<AppointmentRecord>();

  if (!results || results.length === 0) {
    return { conflict: false };
  }

  for (const existing of results) {
    if (excludeId && existing.id === excludeId) continue;

    if (professionalId) {
      if (existing.professional_id && existing.professional_id !== professionalId) continue;
    } else if (existing.professional_id) {
      // An unassigned appointment must not bypass occupied professional slots.
    }

    const exInterval = parseAppointmentTimeInterval(existing.scheduled_at, existing.duration);
    if (!exInterval) continue;

    // Conflito temporal por sobreposição de intervalos: startA < endB && endA > startB
    if (targetInterval.startMin < exInterval.endMin && targetInterval.endMin > exInterval.startMin) {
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
}

export async function createAppointment(
  db: D1Database,
  tenantId: string,
  contactWaId: string,
  patientName: string,
  procedure: string,
  scheduledAt: string,
  status: string = "agendado",
  notes: string = "",
  duration: string = "30 min",
  professionalId: number | null = null,
  professionalName: string | null = null,
  createdByName: string | null = null
): Promise<CreateAppointmentResult> {
  const owner = await getTenantById(db, tenantId);
  if (owner?.commercial_status && owner.commercial_status !== 'legacy' && !professionalId)
    return { success:false, conflict:true, message:'Escolha o profissional para validar o expediente.' };
  // Verificação centralizada de conflitos na grade (por profissional quando informado)
  const conflictCheck = await checkAppointmentConflict(db, tenantId, scheduledAt, duration, undefined, professionalId);
  if (conflictCheck.conflict) {
    if (conflictCheck.reason) {
      return { success: false, conflict: true, message: conflictCheck.reason };
    }
    if (conflictCheck.conflictWith) {
      const c = conflictCheck.conflictWith;
      const profSuffix = c.professional_name ? ` com ${c.professional_name}` : "";
      return {
        success: false,
        conflict: true,
        message: `Conflito de horário! Já existe consulta agendada${profSuffix} para ${c.patient_name} (${c.procedure || "Consulta"}) em ${c.scheduled_at} (${c.duration || "30 min"}).`,
      };
    }
  }

  try {
  const result = await db
    .prepare(
      `INSERT INTO appointments (tenant_id, contact_wa_id, patient_name, procedure, scheduled_at, status, notes, duration, professional_id, professional_name, ends_at, created_by_name)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`
    )
    .bind(
      tenantId,
      contactWaId,
      patientName,
      procedure,
      scheduledAt.replace("T"," "),
      status,
      notes,
      duration,
      professionalId,
      professionalName,
      appointmentEnd(scheduledAt,duration),
      createdByName
    )
    .run();
  return { success: true, id: result.meta.last_row_id ?? 0 };
  } catch (error) {
    if (/APPOINTMENT_CONFLICT|VALID_APPOINTMENT_REQUIRED/.test(String(error))) return {success:false,conflict:true,message:'O horário ficou indisponível.'};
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
    procedure?: string;
    scheduledAt?: string;
    duration?: string;
    professionalId?: number | null;
    professionalName?: string | null;
  }
): Promise<void> {
  const current = await getAppointmentById(db,tenantId,id);
  if (!current) return;
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let paramIdx = 1;

  const end=appointmentEnd(updates.scheduledAt ?? current.scheduled_at,updates.duration ?? current.duration ?? '30 min');
  sets.push(`ends_at = ?${paramIdx++}`); bindings.push(end);
  if (typeof updates.status !== "undefined") {
    sets.push(`status = ?${paramIdx++}`);
    bindings.push(updates.status);
    if (updates.status === "confirmado") {
      sets.push(`confirmed_at = datetime('now')`);
      sets.push(`confirmed_by = 'human'`);
    }
  }
  if (typeof updates.notes !== "undefined") {
    sets.push(`notes = ?${paramIdx++}`);
    bindings.push(updates.notes);
  }
  if (typeof updates.procedure !== "undefined") {
    sets.push(`procedure = ?${paramIdx++}`);
    bindings.push(updates.procedure);
  }
  if (typeof updates.scheduledAt !== "undefined") {
    sets.push(`scheduled_at = ?${paramIdx++}`);
    bindings.push(updates.scheduledAt.replace("T"," "));
  }
  if (typeof updates.duration !== "undefined") {
    sets.push(`duration = ?${paramIdx++}`);
    bindings.push(updates.duration);
  }
  if (typeof updates.professionalId !== "undefined") {
    sets.push(`professional_id = ?${paramIdx++}`);
    bindings.push(updates.professionalId);
  }
  if (typeof updates.professionalName !== "undefined") {
    sets.push(`professional_name = ?${paramIdx++}`);
    bindings.push(updates.professionalName);
  }

  if (sets.length === 0) return;

  const sql = `UPDATE appointments SET ${sets.join(", ")} WHERE id = ?${paramIdx++} AND tenant_id = ?${paramIdx++}`;
  bindings.push(id, tenantId);

  await db.prepare(sql).bind(...bindings).run();
}

export async function updateAppointmentStatus(
  db: D1Database,
  tenantId: string,
  id: number,
  status: string,
  confirmedBy?: "human" | "ai"
): Promise<void> {
  if (status === "confirmado") {
    await db
      .prepare(
        "UPDATE appointments SET status = ?1, confirmed_at = datetime('now'), confirmed_by = ?2 WHERE id = ?3 AND tenant_id = ?4"
      )
      .bind(status, confirmedBy || "human", id, tenantId)
      .run();
  } else {
    await db
      .prepare("UPDATE appointments SET status = ?1 WHERE id = ?2 AND tenant_id = ?3")
      .bind(status, id, tenantId)
      .run();
  }
}

export async function confirmUpcomingAppointmentForContact(
  db: D1Database,
  tenantId: string,
  contactWaId: string
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM appointments 
       WHERE tenant_id = ?1 AND contact_wa_id = ?2 AND status IN ('agendado', 'pre_agendado')
       ORDER BY scheduled_at ASC LIMIT 1`
    )
    .bind(tenantId, contactWaId)
    .first<{ id: number }>();
  if (row) {
    await updateAppointmentStatus(db, tenantId, row.id, "confirmado", "ai");
    return true;
  }
  return false;
}

export async function getUpcomingAppointments(
  db: D1Database,
  tenantId: string,
  days: number = 14
): Promise<AppointmentRecord[]> {
  const fields = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const local = Object.fromEntries(fields.map(({ type, value }) => [type, value]));
  const start = `${local.year}-${local.month}-${local.day} ${local.hour}:${local.minute}`;
  const end = new Date(Date.parse(start.replace(' ', 'T') + ':00Z') + days * 86_400_000)
    .toISOString().slice(0, 16).replace('T', ' ');
  const { results } = await db
    .prepare(
      `SELECT * FROM appointments 
       WHERE tenant_id = ?1 AND status != 'cancelado' AND scheduled_at < ?3
         AND (scheduled_at >= ?2 OR COALESCE(ends_at,datetime(scheduled_at,'+30 minutes')) > ?2)
       ORDER BY scheduled_at ASC LIMIT 100`
    )
    .bind(tenantId, start, end)
    .all<AppointmentRecord>();
  const { results: blocks } = await db.prepare(`SELECT b.*,p.name AS professional_name FROM appointment_blocks b
    JOIN professionals p ON p.id=b.professional_id AND p.tenant_id=b.tenant_id
    WHERE b.tenant_id=?1 AND b.ends_at>?2 AND b.starts_at<?3 ORDER BY b.starts_at LIMIT 200`)
    .bind(tenantId, start, end).all<{id:number;starts_at:string;ends_at:string;professional_id:number;professional_name:string}>();
  const occupations = (blocks || []).map(b => ({ id:-b.id, tenant_id:tenantId, contact_wa_id:'', patient_name:'',
    procedure:'Horário bloqueado', scheduled_at:b.starts_at, status:'agendado' as const, notes:null,
    duration: `${Math.round((Date.parse(b.ends_at.replace(' ','T')+'Z')-Date.parse(b.starts_at.replace(' ','T')+'Z'))/60000)} min`,
    professional_id:b.professional_id, professional_name:b.professional_name, created_at:'' }));
  return [...(results || []), ...occupations];
}

export async function deleteAppointment(
  db: D1Database,
  tenantId: string,
  id: number
): Promise<void> {
  await db
    .prepare("DELETE FROM appointments WHERE id = ?1 AND tenant_id = ?2")
    .bind(id, tenantId)
    .run();
}

export async function getTenantConfig(db: D1Database, tenantId: string): Promise<BotConfig | null> {
  const row = await db
    .prepare("SELECT bot_config FROM tenants WHERE id = ?1")
    .bind(tenantId)
    .first<{ bot_config: string }>();
  if (!row || !row.bot_config) return null;
  try {
    return JSON.parse(row.bot_config) as BotConfig;
  } catch {
    return null;
  }
}

export async function updateTenantConfig(
  db: D1Database,
  tenantId: string,
  config: BotConfig
): Promise<void> {
  const configJson = JSON.stringify(config);
  const previous = await getTenantById(db,tenantId);
  const clinicName = config.clinic_name?.trim() || previous?.name || "Meu negócio";

  // Atualiza clínica já cadastrada sem tocar em phone_number_id (evita colisão na constraint UNIQUE)
  const updateResult = await db
    .prepare("UPDATE tenants SET bot_config = ?1, name = ?2, business_kind=COALESCE(?4,business_kind), business_sector=COALESCE(?5,business_sector), business_sectors=COALESCE(?6,business_sectors) WHERE id = ?3")
    .bind(configJson, clinicName, tenantId, config.business_kind ?? null, config.business_sector === 'both' ? 'dentistry' : config.business_sector ?? null, config.business_sector ?? null)
    .run();

  if ((updateResult.meta?.changes ?? 0) === 0) {
    // Fallback seguro caso o tenant ainda não exista na tabela tenants
    const placeholderPhoneNumberId = `unconfigured:${tenantId}`;
    await db
      .prepare(
        `INSERT INTO tenants (id, name, phone_number_id, bot_config, active)
         VALUES (?1, ?2, ?3, ?4, 1)
         ON CONFLICT(id) DO UPDATE SET bot_config = excluded.bot_config, name = excluded.name`
      )
      .bind(tenantId, clinicName, placeholderPhoneNumberId, configJson)
      .run();
  }
}

export function isCrucialConfigComplete(cfg: BotConfig | null | undefined): boolean {
  if (!cfg || !cfg.clinic_name || !cfg.clinic_name.trim()) return false;
  if (!cfg.hours || !cfg.hours.trim()) return false;
  if (!cfg.initial_consultation || !cfg.initial_consultation.duration || !cfg.initial_consultation.duration.trim()) {
    return false;
  }
  if (!Array.isArray(cfg.procedure_items)) return false;
  if (durationMinutes(cfg.initial_consultation.duration) === null) return false;
  const activeItems = cfg.procedure_items.filter((p) => p.checked !== false);
  if (activeItems.length === 0) return false;
  const hasInvalidActive = activeItems.some((p) => !p.name?.trim() || durationMinutes(p.duration) === null);
  if (hasInvalidActive) return false;
  return true;
}

// -----------------------------------------------------------------------------
// SUPER ADMIN (VISÃO GLOBAL DO SAAS E GESTÃO DE CLÍNICAS/USUÁRIOS)
// -----------------------------------------------------------------------------
export async function listAdminOverview(db: D1Database) {
  const {results} = await db.prepare(`SELECT t.id,t.name,t.business_kind,COALESCE(t.business_sectors,t.business_sector) AS business_sector,t.commercial_status,t.schedule_mode,
    t.trial_messages_used,t.trial_messages_limit,t.is_test,t.test_label,t.created_at,
    t.bot_config,t.phone_number_id,
    (SELECT u.name FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id LIMIT 1) AS owner_name,
    (SELECT u.email FROM users u WHERE u.tenant_id=t.id AND u.role='admin' ORDER BY u.id LIMIT 1) AS owner_email,
    (SELECT COUNT(*) FROM appointments a WHERE a.tenant_id=t.id) AS appointments_count
    FROM tenants t WHERE t.id!='pazo-owner' ORDER BY t.created_at DESC,t.id`).all<Record<string, any>>();
  const tenants: Array<Record<string, any>> = (results || []).map(({bot_config,phone_number_id,...row}) => {
    let config = null; try {config=JSON.parse(bot_config);} catch {}
    return {...row,whatsapp_configured:isConfiguredPhoneNumberId(phone_number_id),training_complete:isCrucialConfigComplete(config)};
  });
  return {tenants,stats:{tenants_total:tenants.length,
    solo:tenants.filter(t=>t.business_kind==='solo').length,clinic:tenants.filter(t=>t.business_kind==='clinic').length,
    preparing:tenants.filter(t=>t.commercial_status==='preparing').length,trial:tenants.filter(t=>t.commercial_status==='trial').length,
    active:tenants.filter(t=>t.commercial_status==='active').length,tenants_whatsapp_connected:tenants.filter(t=>t.whatsapp_configured).length}};
}

export async function createTenantWithOptionalUser(
  db: D1Database,
  input: {
    tenantId: string;
    name: string;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    accessTokenEnc?: string | null;
    active?: boolean;
    adminUser?: {
      name: string;
      email: string;
      passwordHash: string;
    };
  }
): Promise<void> {
  const effectivePhoneId = input.phoneNumberId?.trim() || `unconfigured:${input.tenantId}`;
  const initialConfig = JSON.stringify({ clinic_name: input.name });
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO tenants (id, name, phone_number_id, waba_id, access_token_enc, bot_config, active)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
      )
      .bind(
        input.tenantId,
        input.name,
        effectivePhoneId,
        input.wabaId?.trim() || null,
        input.accessTokenEnc || null,
        initialConfig,
        input.active === false ? 0 : 1
      ),
  ];

  if (input.adminUser) {
    statements.push(
      db
        .prepare(
          `INSERT INTO users (tenant_id, email, password_hash, name, role)
           VALUES (?1, ?2, ?3, ?4, 'admin')`
        )
        .bind(
          input.tenantId,
          input.adminUser.email.toLowerCase().trim(),
          input.adminUser.passwordHash,
          input.adminUser.name.trim()
        )
    );
  }

  await db.batch(statements);
}

export async function updateTenantAdminSettings(
  db: D1Database,
  tenantId: string,
  updates: {
    name?: string;
    active?: boolean;
    phoneNumberId?: string | null;
    wabaId?: string | null;
    accessTokenEnc?: string | null;
    clearToken?: boolean;
  }
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    sets.push(`name = ?${idx++}`);
    bindings.push(updates.name.trim());
  }
  if (typeof updates.active === "boolean") {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }
  if (typeof updates.phoneNumberId !== "undefined") {
    const cleanPhoneId = updates.phoneNumberId?.trim();
    sets.push(`phone_number_id = ?${idx++}`);
    bindings.push(cleanPhoneId || `unconfigured:${tenantId}`);
  }
  if (typeof updates.wabaId !== "undefined") {
    sets.push(`waba_id = ?${idx++}`);
    bindings.push(updates.wabaId?.trim() || null);
  }
  if (updates.clearToken) {
    sets.push(`access_token_enc = NULL`);
  } else if (typeof updates.accessTokenEnc === "string" && updates.accessTokenEnc.trim()) {
    sets.push(`access_token_enc = ?${idx++}`);
    bindings.push(updates.accessTokenEnc.trim());
  }

  if (sets.length === 0) return false;

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function createClinicUser(
  db: D1Database,
  input: {
    tenantId: string;
    name: string;
    email: string;
    passwordHash: string;
    role?: "admin" | "staff";
  }
): Promise<number> {
  const role = input.role === "staff" ? "staff" : "admin";
  const res = await db
    .prepare(
      `INSERT INTO users (tenant_id, email, password_hash, name, role)
       VALUES (?1, ?2, ?3, ?4, ?5)`
    )
    .bind(input.tenantId, input.email.toLowerCase().trim(), input.passwordHash, input.name.trim(), role)
    .run();
  return res.meta?.last_row_id ?? 0;
}

export async function resetUserPassword(db: D1Database, userId: number, passwordHash: string): Promise<boolean> {
  const res = await db
    .prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2")
    .bind(passwordHash, userId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

// -----------------------------------------------------------------------------
// CONFIGURAÇÕES DA CLÍNICA, EQUIPE INTERNA & CONEXÃO WHATSAPP (ETAPA 2)
// -----------------------------------------------------------------------------
export async function updateClinicProfile(
  db: D1Database,
  tenantId: string,
  updates: {
    name?: string;
    legalName?: string | null;
    cnpj?: string | null;
    adminPhone?: string | null;
    responsibleName?: string | null;
    contactEmail?: string | null;
  }
): Promise<boolean> {
  const existing = await db
    .prepare("SELECT name, bot_config FROM tenants WHERE id = ?1")
    .bind(tenantId)
    .first<{ name: string; bot_config: string }>();
  if (!existing) return false;

  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    const cleanName = updates.name.trim();
    sets.push(`name = ?${idx++}`);
    bindings.push(cleanName);

    // Mantém bot_config.clinic_name sincronizado com tenants.name
    let cfg: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(existing.bot_config || "{}");
      if (parsed && typeof parsed === "object") cfg = parsed as Record<string, unknown>;
    } catch {}
    cfg.clinic_name = cleanName;
    sets.push(`bot_config = ?${idx++}`);
    bindings.push(JSON.stringify(cfg));
  }

  if (typeof updates.legalName !== "undefined") {
    sets.push(`legal_name = ?${idx++}`);
    bindings.push(updates.legalName?.trim() || null);
  }
  if (typeof updates.cnpj !== "undefined") {
    sets.push(`cnpj = ?${idx++}`);
    bindings.push(updates.cnpj?.trim() || null);
  }
  if (typeof updates.adminPhone !== "undefined") {
    sets.push(`admin_phone = ?${idx++}`);
    bindings.push(updates.adminPhone?.trim() || null);
  }
  if (typeof updates.responsibleName !== "undefined") {
    sets.push(`responsible_name = ?${idx++}`);
    bindings.push(updates.responsibleName?.trim() || null);
  }
  if (typeof updates.contactEmail !== "undefined") {
    sets.push(`contact_email = ?${idx++}`);
    bindings.push(updates.contactEmail?.trim().toLowerCase() || null);
  }

  if (sets.length === 0) return false;

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function isPhoneNumberIdTakenByOtherTenant(
  db: D1Database,
  phoneNumberId: string,
  currentTenantId: string
): Promise<boolean> {
  const row = await db
    .prepare("SELECT id FROM tenants WHERE phone_number_id = ?1 AND id != ?2")
    .bind(phoneNumberId.trim(), currentTenantId)
    .first<{ id: string }>();
  return Boolean(row?.id);
}

export async function updateTenantWhatsAppConnection(
  db: D1Database,
  tenantId: string,
  data: {
    phoneNumberId: string;
    wabaId?: string | null;
    accessTokenEnc?: string | null;
    waDisplayPhone?: string | null;
    waVerifiedName?: string | null;
    markConnected?: boolean;
  }
): Promise<boolean> {
  const sets: string[] = ["phone_number_id = ?1"];
  const bindings: (string | number | null)[] = [data.phoneNumberId.trim()];
  let idx = 2;

  if (typeof data.wabaId !== "undefined") {
    sets.push(`waba_id = ?${idx++}`);
    bindings.push(data.wabaId?.trim() || null);
  }
  if (typeof data.accessTokenEnc === "string" && data.accessTokenEnc.trim()) {
    sets.push(`access_token_enc = ?${idx++}`);
    bindings.push(data.accessTokenEnc.trim());
  }
  if (typeof data.waDisplayPhone !== "undefined") {
    sets.push(`wa_display_phone = ?${idx++}`);
    bindings.push(data.waDisplayPhone?.trim() || null);
  }
  if (typeof data.waVerifiedName !== "undefined") {
    sets.push(`wa_verified_name = ?${idx++}`);
    bindings.push(data.waVerifiedName?.trim() || null);
  }
  if (data.markConnected || typeof data.accessTokenEnc === "string") {
    sets.push("whatsapp_diagnosed_at = NULL");
  }
  if (data.markConnected) {
    sets.push(`wa_connected_at = datetime('now')`);
  }

  bindings.push(tenantId);
  const res = await db
    .prepare(`UPDATE tenants SET ${sets.join(", ")} WHERE id = ?${idx}`)
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function disconnectTenantWhatsApp(db: D1Database, tenantId: string): Promise<boolean> {
  const placeholder = `unconfigured:${tenantId}`;
  const res = await db
    .prepare(
      `UPDATE tenants
       SET phone_number_id = ?1,
           waba_id = NULL,
           access_token_enc = NULL,
           wa_display_phone = NULL,
           wa_verified_name = NULL,
           whatsapp_diagnosed_at = NULL,
           wa_connected_at = NULL
       WHERE id = ?2`
    )
    .bind(placeholder, tenantId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function listClinicUsers(db: D1Database, tenantId: string): Promise<ClinicUserSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, tenant_id, email, name, role, COALESCE(active, 1) AS active, created_at
       FROM users
       WHERE tenant_id = ?1
       ORDER BY id ASC`
    )
    .bind(tenantId)
    .all<ClinicUserSummary>();
  return results || [];
}

export async function getClinicUserById(
  db: D1Database,
  tenantId: string,
  userId: number
): Promise<ClinicUserSummary | null> {
  return db
    .prepare(
      `SELECT id, tenant_id, email, name, role, COALESCE(active, 1) AS active, created_at
       FROM users
       WHERE id = ?1 AND tenant_id = ?2`
    )
    .bind(userId, tenantId)
    .first<ClinicUserSummary>();
}

export async function countActiveClinicAdmins(db: D1Database, tenantId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM users
       WHERE tenant_id = ?1
         AND role IN ('admin', 'superadmin')
         AND COALESCE(active, 1) = 1`
    )
    .bind(tenantId)
    .first<{ cnt: number }>();
  return row?.cnt ?? 0;
}

export async function updateClinicUser(
  db: D1Database,
  tenantId: string,
  userId: number,
  updates: {
    name?: string;
    role?: "admin" | "staff";
    active?: boolean;
    passwordHash?: string;
  }
): Promise<boolean> {
  const sets: string[] = [];
  const bindings: (string | number | null)[] = [];
  let idx = 1;

  if (typeof updates.name === "string" && updates.name.trim()) {
    sets.push(`name = ?${idx++}`);
    bindings.push(updates.name.trim());
  }
  if (updates.role === "admin" || updates.role === "staff") {
    sets.push(`role = ?${idx++}`);
    bindings.push(updates.role);
  }
  if (typeof updates.active === "boolean") {
    sets.push(`active = ?${idx++}`);
    bindings.push(updates.active ? 1 : 0);
  }
  if (typeof updates.passwordHash === "string" && updates.passwordHash.trim()) {
    sets.push(`password_hash = ?${idx++}`);
    bindings.push(updates.passwordHash.trim());
  }

  if (sets.length === 0) return false;

  bindings.push(userId, tenantId);
  const res = await db
    .prepare(
      `UPDATE users
       SET ${sets.join(", ")}
       WHERE id = ?${idx++} AND tenant_id = ?${idx} AND role != 'superadmin'`
    )
    .bind(...bindings)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteClinicUser(db: D1Database, tenantId: string, userId: number): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM users WHERE id = ?1 AND tenant_id = ?2 AND role != 'superadmin'")
    .bind(userId, tenantId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function updateOwnPassword(
  db: D1Database,
  tenantId: string,
  userId: number,
  passwordHash: string
): Promise<boolean> {
  const res = await db
    .prepare("UPDATE users SET password_hash = ?1 WHERE id = ?2 AND tenant_id = ?3")
    .bind(passwordHash, userId, tenantId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

/**
 * Normaliza e analisa timestamps de expiração de trial do SQLite ('YYYY-MM-DD HH:MM:SS')
 * ou ISO 8601 em UTC determinístico.
 */
function parseTrialDate(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const raw = dateStr.trim();
  if (!raw) return null;
  let normalized = raw;
  if (!normalized.includes("T")) {
    normalized = normalized.replace(" ", "T");
  }
  if (!normalized.endsWith("Z") && !/[+-]\d{2}:?\d{2}$/.test(normalized)) {
    normalized += "Z";
  }
  const ms = new Date(normalized).getTime();
  return isNaN(ms) ? null : ms;
}

/**
 * Avalia o estado de assinatura e limites de trial de uma clínica.
 */
export function getTenantTrialInfo(tenant: Tenant): TenantTrialInfo {
  const status = (tenant.plan_status || "trial").toLowerCase();
  const used = Number(tenant.trial_messages_used ?? 0);
  const limit = Number(tenant.trial_messages_limit ?? 100);

  let daysRemaining = 0;
  let isExpired = false;

  const endMs = parseTrialDate(tenant.trial_ends_at);
  if (endMs !== null) {
    const diffMs = endMs - Date.now();
    daysRemaining = Math.max(0, Math.ceil(diffMs / 86_400_000));
    isExpired = diffMs <= 0;
  }

  let isLimitReached = status === "trial" ? used >= limit : false;

  let canSend = false;
  if (tenant.active === 0) {
    // Clínica desativada pelo administrador
    canSend = false;
  } else if (status === "active") {
    // Plano ativo / pago - sem restrições de trial
    canSend = true;
    isExpired = false;
    isLimitReached = false;
  } else if (status === "trial") {
    canSend = !isExpired && !isLimitReached;
  } else {
    // past_due, canceled ou outros status de bloqueio
    canSend = false;
    isExpired = true;
  }

  return {
    plan_status: status,
    trial_ends_at: tenant.trial_ends_at ?? null,
    trial_messages_used: used,
    trial_messages_limit: limit,
    days_remaining: daysRemaining,
    is_expired: isExpired,
    is_limit_reached: isLimitReached,
    can_send_messages: canSend,
  };
}

// -----------------------------------------------------------------------------
// RECUPERAÇÃO DE SENHA E CÓDIGOS DE VERIFICAÇÃO
// -----------------------------------------------------------------------------
export interface PasswordResetRecord {
  id: number;
  email: string;
  code: string;
  token: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export async function createPasswordReset(
  db: D1Database,
  email: string,
  code: string,
  token: string,
  expiresAt: string
): Promise<void> {
  const normEmail = email.toLowerCase().trim();
  await db.batch([
    db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE email = ?1 AND used_at IS NULL").bind(normEmail),
    db.prepare("INSERT INTO password_resets (email, code, token, expires_at) VALUES (?1, ?2, ?3, ?4)").bind(normEmail, code, token, expiresAt),
  ]);
}

export async function findValidPasswordReset(
  db: D1Database,
  email: string,
  codeOrToken: string
): Promise<PasswordResetRecord | null> {
  const normEmail = email.toLowerCase().trim();
  const trimmed = codeOrToken.trim();
  return db
    .prepare(
      `SELECT * FROM password_resets 
       WHERE email = ?1 AND (code = ?2 OR token = ?2) AND used_at IS NULL 
       ORDER BY id DESC LIMIT 1`
    )
    .bind(normEmail, trimmed)
    .first<PasswordResetRecord>();
}

export async function consumePasswordReset(
  db: D1Database,
  resetId: number,
  email: string,
  newPasswordHash: string
): Promise<void> {
  const normEmail = email.toLowerCase().trim();
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?1 WHERE email = ?2").bind(newPasswordHash, normEmail),
    db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?1").bind(resetId),
  ]);
}
