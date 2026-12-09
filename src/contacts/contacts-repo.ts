export interface ContactRecord {
  id: string;
  tenant_id: string;
  name: string | null;
  phone: string | null;
  whatsapp_bsuid: string | null;
  instagram_id: string | null;
  email: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContactAddressRecord {
  id: string;
  tenant_id: string;
  contact_id: string;
  label: string | null;
  street: string;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  postal_code: string | null;
  reference: string | null;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface EnsureContactInput {
  phone?: string | null;
  whatsappBsuid?: string | null;
  instagramId?: string | null;
  name?: string | null;
}

/**
 * Encontra ou cria um contato único no negócio por `whatsapp_bsuid`, `phone` ou `instagram_id`.
 * Atualiza os identificadores faltantes e o nome sem apagar dados já salvos.
 */
export async function ensureContact(
  db: D1Database,
  tenantId: string,
  input: EnsureContactInput,
): Promise<ContactRecord> {
  const phone = input.phone?.trim() || null;
  const bsuid = input.whatsappBsuid?.trim() || null;
  const igId = input.instagramId?.trim() || null;
  const name = input.name?.trim() || null;

  if (!phone && !bsuid && !igId) {
    const id = crypto.randomUUID();
    await db
      .prepare("INSERT INTO contacts(id,tenant_id,name) VALUES(?1,?2,?3)")
      .bind(id, tenantId, name)
      .run();
    const created = await getContactById(db, tenantId, id);
    if (!created) throw new Error("Contato indisponível.");
    return created;
  }

  const match = `SELECT id FROM contacts WHERE tenant_id=?1 AND (
    (?3 IS NOT NULL AND whatsapp_bsuid=?3)
    OR (?2 IS NOT NULL AND phone=?2 AND (?3 IS NULL OR whatsapp_bsuid IS NULL OR whatsapp_bsuid=?3))
    OR (?4 IS NOT NULL AND instagram_id=?4)
  ) ORDER BY
    CASE WHEN whatsapp_bsuid IS NOT NULL AND phone IS NOT NULL THEN 0
         WHEN (?3 IS NOT NULL AND whatsapp_bsuid=?3) THEN 1
         WHEN (?2 IS NOT NULL AND phone=?2) THEN 2
         ELSE 3 END, id LIMIT 1`;

  const [, , selected] = await db.batch<ContactRecord>([
    db
      .prepare(
        `INSERT OR IGNORE INTO contacts(id,tenant_id,name,phone,whatsapp_bsuid,instagram_id)
         SELECT ?5,?1,?6,?2,?3,?4 WHERE NOT EXISTS (${match})`,
      )
      .bind(tenantId, phone, bsuid, igId, crypto.randomUUID(), name),
    db
      .prepare(
        `UPDATE contacts SET
           phone=COALESCE(?2,phone),
           whatsapp_bsuid=COALESCE(?3,whatsapp_bsuid),
           instagram_id=COALESCE(?4,instagram_id),
           name=COALESCE(name,?5),
           updated_at=datetime('now')
         WHERE id=(${match}) AND tenant_id=?1`,
      )
      .bind(tenantId, phone, bsuid, igId, name),
    db
      .prepare(`SELECT * FROM contacts WHERE id=(${match}) AND tenant_id=?1`)
      .bind(tenantId, phone, bsuid, igId),
  ]);

  const row = selected?.results[0];
  if (!row) throw new Error("Contato indisponível.");
  return row;
}

export async function getContactById(
  db: D1Database,
  tenantId: string,
  id: string,
): Promise<ContactRecord | null> {
  return db
    .prepare("SELECT * FROM contacts WHERE id=?1 AND tenant_id=?2")
    .bind(id, tenantId)
    .first<ContactRecord>();
}

export async function listContacts(
  db: D1Database,
  tenantId: string,
): Promise<ContactRecord[]> {
  const { results } = await db
    .prepare(
      "SELECT * FROM contacts WHERE tenant_id=?1 ORDER BY updated_at DESC, id DESC",
    )
    .bind(tenantId)
    .all<ContactRecord>();
  return results || [];
}

export async function updateContactNotes(
  db: D1Database,
  tenantId: string,
  id: string,
  notes: string | null,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE contacts SET notes=?3, updated_at=datetime('now') WHERE id=?1 AND tenant_id=?2`,
    )
    .bind(id, tenantId, notes)
    .run();
  return Boolean(result.meta.changes);
}

/**
 * Peça de gravação do dono (`contacts`): atualiza o nome do contato.
 * Com `onlyWhenMissing = true`, só preenche quando o nome ainda está nulo.
 */
/** Grava o e-mail que o cliente passou (já conferido por `normalizeContactEmail`). */
export function updateContactEmailStatement(
  db: D1Database,
  tenantId: string,
  contactId: string,
  email: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE contacts SET email=?3, updated_at=datetime('now') WHERE id=?1 AND tenant_id=?2`,
    )
    .bind(contactId, tenantId, email);
}

export function updateContactNameStatement(
  db: D1Database,
  tenantId: string,
  contactId: string,
  name: string | null,
  onlyWhenMissing = false,
): D1PreparedStatement {
  const sql = onlyWhenMissing
    ? `UPDATE contacts SET name=COALESCE(name,?3), updated_at=datetime('now') WHERE id=?1 AND tenant_id=?2 AND name IS NULL`
    : `UPDATE contacts SET name=COALESCE(?3,name), updated_at=datetime('now') WHERE id=?1 AND tenant_id=?2`;
  return db.prepare(sql).bind(contactId, tenantId, name);
}

export async function createContactAddress(
  db: D1Database,
  tenantId: string,
  contactId: string,
  input: {
    label?: string | null;
    street: string;
    number?: string | null;
    complement?: string | null;
    neighborhood?: string | null;
    city?: string | null;
    postalCode?: string | null;
    reference?: string | null;
    isDefault?: boolean;
  },
): Promise<string> {
  const id = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [];
  if (input.isDefault) {
    statements.push(
      db
        .prepare(
          "UPDATE contact_addresses SET is_default=0 WHERE tenant_id=?1 AND contact_id=?2",
        )
        .bind(tenantId, contactId),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO contact_addresses
           (id, tenant_id, contact_id, label, street, number, complement, neighborhood, city, postal_code, reference, is_default)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
      )
      .bind(
        id,
        tenantId,
        contactId,
        input.label?.trim() || null,
        input.street.trim(),
        input.number?.trim() || null,
        input.complement?.trim() || null,
        input.neighborhood?.trim() || null,
        input.city?.trim() || null,
        input.postalCode?.trim() || null,
        input.reference?.trim() || null,
        input.isDefault ? 1 : 0,
      ),
  );
  await db.batch(statements);
  return id;
}

export async function listContactAddresses(
  db: D1Database,
  tenantId: string,
  contactId: string,
): Promise<ContactAddressRecord[]> {
  const { results } = await db
    .prepare(
      "SELECT * FROM contact_addresses WHERE tenant_id=?1 AND contact_id=?2 ORDER BY is_default DESC, created_at DESC, id DESC",
    )
    .bind(tenantId, contactId)
    .all<ContactAddressRecord>();
  return results || [];
}

export async function deleteContactAddress(
  db: D1Database,
  tenantId: string,
  addressId: string,
): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM contact_addresses WHERE id=?1 AND tenant_id=?2")
    .bind(addressId, tenantId)
    .run();
  return Boolean(result.meta.changes);
}
