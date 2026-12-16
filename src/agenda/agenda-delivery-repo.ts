/** Uma conversa sempre define a origem. Sem conversa, só o número vinculado à reserva pode enviar. */
export const deliveryJoins = `JOIN tenants t ON t.id=a.tenant_id
 LEFT JOIN conversations c ON c.id=a.origin_conversation_id AND c.tenant_id=a.tenant_id AND c.channel=a.origin_channel
 LEFT JOIN contacts ct_appt ON ct_appt.id=a.contact_id AND ct_appt.tenant_id=a.tenant_id
 LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=a.tenant_id
 LEFT JOIN whatsapp_accounts w ON w.tenant_id=a.tenant_id AND a.origin_channel='whatsapp'
 AND w.account_id=CASE WHEN a.origin_conversation_id IS NOT NULL THEN c.channel_account_id
 ELSE a.manual_channel_account_id END`;

/**
 * Reserva manual sem número definido (feita antes de conectar o WhatsApp, por exemplo) passa a ser do
 * único WhatsApp conectado. Com dois ou mais, continua sem número: o Pazo não adivinha por qual falar.
 * Grava o vínculo para a resposta do cliente chegar à mesma reserva.
 */
export async function linkUnassignedAppointments(
  db: D1Database,
  fromDay: string,
  toDay: string,
  tenantId?: string,
) {
  await db
    .prepare(`UPDATE appointments SET origin_channel='whatsapp',manual_channel_account_id=(
 SELECT w.account_id FROM whatsapp_accounts w WHERE w.tenant_id=appointments.tenant_id)
 WHERE substr(scheduled_at,1,10) BETWEEN ?1 AND ?2 AND (?3 IS NULL OR tenant_id=?3)
 AND status IN ('scheduled','completed') AND contact_phone<>''
 AND origin_conversation_id IS NULL AND manual_channel_account_id IS NULL
 AND COALESCE(origin_channel,'whatsapp')='whatsapp'
 AND (SELECT count(*) FROM whatsapp_accounts w WHERE w.tenant_id=appointments.tenant_id)=1`)
    .bind(fromDay, toDay, tenantId ?? null)
    .run();
}

export const deliveryFields = `a.id AS appointment_key,a.scheduled_at AS appointment_time,
 w.account_id,w.generation,w.ai_version,w.phone_number_id,w.waba_id,w.access_token_enc,
 w.phone_number_id AS origin_account_id,c.external_contact_id AS origin_contact_id,
 COALESCE(ct.whatsapp_bsuid,ct.phone,ct_appt.whatsapp_bsuid,ct_appt.phone) AS origin_recipient`;

export const returnConversationMatch = `rc.id=r.conversation_id AND rc.tenant_id=r.tenant_id
 AND rc.channel=a.origin_channel AND rc.channel_account_id=w.account_id`;

export const checkinOptedOut = `(COALESCE(c.followup_opt_out,0)=1 OR (
 a.origin_conversation_id IS NULL AND EXISTS(SELECT 1 FROM conversations mc
 WHERE mc.tenant_id=a.tenant_id AND mc.channel=a.origin_channel AND mc.channel_account_id=w.account_id
 AND (mc.contact_id=a.contact_id OR mc.external_contact_id=COALESCE(ct_appt.phone,a.contact_phone))
 AND mc.followup_opt_out=1)))`;

export interface AgendaDestination {
  appointment_key: number;
  appointment_time: string;
  account_id: number | null;
  generation: number | null;
  ai_version: number | null;
}

// Reserva antes do envio. Uma resposta incerta do provedor não autoriza repetir a mensagem.
export async function claimAgendaDelivery(
  db: D1Database,
  row: AgendaDestination & { tenant_id: string },
  kind: 'confirmation' | 'checkin' | 'reminder',
) {
  const field = kind + '_claim';
  const valid =
    kind === 'confirmation'
      ? `a.status='scheduled' AND coalesce((SELECT confirm_eve FROM agenda_config WHERE tenant_id=a.tenant_id),1)=1`
      : `a.status='completed' AND ${
          kind === 'checkin'
            ? `NOT ${checkinOptedOut} AND NOT EXISTS(SELECT 1 FROM agenda_returns r WHERE r.tenant_id=a.tenant_id AND r.appointment_id=a.id)`
            : `EXISTS(SELECT 1 FROM agenda_returns r JOIN conversations rc ON ${returnConversationMatch}
 WHERE r.tenant_id=a.tenant_id AND r.appointment_id=a.id AND r.status='consented' AND rc.followup_opt_out=0
 AND NOT EXISTS(SELECT 1 FROM appointments f WHERE f.tenant_id=r.tenant_id AND f.service_id=r.service_id
 AND f.status IN ('scheduled','confirmed','awaiting_payment') AND substr(f.scheduled_at,1,10)>=r.due_on
 AND (f.contact_id=r.contact_id OR f.origin_conversation_id=r.conversation_id OR f.contact_phone=a.contact_phone)))`
        }`;
  const result = await db
    .prepare(`UPDATE appointments SET ${field}=?3
 WHERE tenant_id=?1 AND id=?2 AND scheduled_at=?3 AND ${field} IS NOT ?3 AND EXISTS (
 SELECT 1 FROM appointments a ${deliveryJoins} WHERE a.tenant_id=?1 AND a.id=?2 AND t.active=1
 AND w.account_id=?4 AND w.generation=?5 AND w.ai_version=?6 AND ${valid})`)
    .bind(
      row.tenant_id,
      row.appointment_key,
      row.appointment_time,
      row.account_id,
      row.generation,
      row.ai_version,
    )
    .run();
  return result.meta.changes === 1;
}
