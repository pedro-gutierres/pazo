/** Uma conversa sempre define a origem. Uma reserva manual antiga só pode usar um número inequívoco. */
export const deliveryJoins = `JOIN tenants t ON t.id=a.tenant_id
 LEFT JOIN conversations c ON c.id=a.origin_conversation_id AND c.tenant_id=a.tenant_id AND c.channel=a.origin_channel
 LEFT JOIN contacts ct_appt ON ct_appt.id=a.contact_id AND ct_appt.tenant_id=a.tenant_id
 LEFT JOIN contacts ct ON ct.id=c.contact_id AND ct.tenant_id=a.tenant_id
 LEFT JOIN whatsapp_accounts w ON w.tenant_id=a.tenant_id AND a.origin_channel='whatsapp'
 AND w.account_id=CASE WHEN a.origin_conversation_id IS NOT NULL THEN c.channel_account_id
 ELSE COALESCE(a.manual_channel_account_id,(SELECT min(wa.account_id) FROM whatsapp_accounts wa
 WHERE wa.tenant_id=a.tenant_id HAVING count(*)=1)) END`;

export const deliveryFields = `a.id AS appointment_key,a.scheduled_at AS appointment_time,
 w.account_id,w.generation,w.ai_version,w.phone_number_id,w.waba_id,w.access_token_enc,
 w.phone_number_id AS origin_account_id,c.external_contact_id AS origin_contact_id,
 COALESCE(ct.whatsapp_bsuid,ct.phone,ct_appt.whatsapp_bsuid,ct_appt.phone) AS origin_recipient`;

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
      : `a.status='completed' AND coalesce(c.followup_opt_out,0)=0 AND ${
          kind === 'checkin'
            ? 'NOT EXISTS(SELECT 1 FROM agenda_returns r WHERE r.tenant_id=a.tenant_id AND r.appointment_id=a.id)'
            : `EXISTS(SELECT 1 FROM agenda_returns r WHERE r.tenant_id=a.tenant_id AND r.appointment_id=a.id AND r.status='consented'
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
