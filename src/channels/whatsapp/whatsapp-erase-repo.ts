/** Apaga o que o WhatsApp guardou de um negócio excluído: importação, contatos e cadastro. */
export function eraseWhatsAppBusiness(db: D1Database, tenantId: string): D1PreparedStatement[] {
  return [
    'DELETE FROM whatsapp_history_media WHERE tenant_id=?1',
    'DELETE FROM whatsapp_import_batches WHERE tenant_id=?1',
    'DELETE FROM whatsapp_sync WHERE tenant_id=?1',
    'DELETE FROM whatsapp_contacts WHERE tenant_id=?1',
    'DELETE FROM whatsapp_registration_pins WHERE tenant_id=?1',
    'DELETE FROM whatsapp_signup_attempts WHERE tenant_id=?1',
  ].map((sql) => db.prepare(sql).bind(tenantId));
}
