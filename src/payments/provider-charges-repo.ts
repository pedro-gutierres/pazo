// Cobranças pagas por um serviço de pagamento (hoje, o Mercado Pago): a cobrança pendente do
// assunto ganha um link com validade; o aviso do serviço, já relido e conferido, confirma sozinho;
// o que passa da validade vence (`expired`), diferente de descartada pelo dono.
import { insertSale } from '../crm';
import type { ChargeSubjectType } from './charges-contract';

export type ProviderName = 'mercadopago';

export interface ProviderChargeRow {
  id: string;
  tenant_id: string;
  conversation_id: string | null;
  channel: string | null;
  subject_type: ChargeSubjectType;
  subject_id: string;
  subject_name: string;
  amount_cents: number | null;
  status: 'pending' | 'informed' | 'confirmed' | 'discarded' | 'expired';
  provider: ProviderName | null;
  provider_kind: 'pix' | 'link' | null;
  provider_url: string | null;
  provider_code: string | null;
  expires_at: string | null;
}

const providerChargeColumns = `ch.id,ch.tenant_id,ch.conversation_id,c.channel,ch.subject_type,
  ch.subject_id,ch.subject_name,ch.amount_cents,ch.status,ch.provider,ch.provider_kind,ch.provider_url,
  ch.provider_code,ch.expires_at`;

/** Cobrança aberta do assunto (pendente ou com comprovante esperando conferência). */
export function openSubjectCharge(
  db: D1Database,
  tenantId: string,
  subjectType: ChargeSubjectType,
  subjectId: string,
) {
  return db
    .prepare(
      `SELECT ${providerChargeColumns} FROM charges ch
      LEFT JOIN conversations c ON c.id=ch.conversation_id AND c.tenant_id=ch.tenant_id
      WHERE ch.tenant_id=?1 AND ch.subject_type=?2 AND ch.subject_id=?3
        AND ch.status IN ('pending','informed')
      ORDER BY ch.created_at DESC LIMIT 1`,
    )
    .bind(tenantId, subjectType, subjectId)
    .first<ProviderChargeRow>();
}

/** Cria a cobrança pendente do assunto (orçamento ou agendamento com sinal). */
export async function createPendingCharge(
  db: D1Database,
  input: {
    tenantId: string;
    contactId: string | null;
    conversationId: string | null;
    subjectType: ChargeSubjectType;
    subjectId: string;
    subjectName: string;
    amountCents: number;
  },
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO charges
      (id,tenant_id,contact_id,conversation_id,subject_type,subject_id,subject_name,amount_cents,method,status)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'provider','pending')`,
    )
    .bind(
      id,
      input.tenantId,
      input.contactId,
      input.conversationId,
      input.subjectType,
      input.subjectId,
      input.subjectName,
      input.amountCents,
    )
    .run();
  return id;
}

/** Prende o link do serviço à cobrança ainda pendente. */
export async function attachProviderLink(
  db: D1Database,
  input: {
    tenantId: string;
    chargeId: string;
    provider: ProviderName;
    providerRef: string;
    url: string;
    amountCents: number;
    expiresAt: string;
  },
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE charges SET method='provider', provider=?3, provider_kind='link',
        provider_ref=?4, provider_url=?5, provider_code=NULL, amount_cents=?6, expires_at=?7
      WHERE tenant_id=?1 AND id=?2 AND status='pending'`,
    )
    .bind(
      input.tenantId,
      input.chargeId,
      input.provider,
      input.providerRef,
      input.url,
      input.amountCents,
      input.expiresAt,
    )
    .run();
  return result.meta.changes === 1;
}

/** Prende o Pix direto do serviço à cobrança ainda pendente (o código fica para reaproveitar). */
export async function attachProviderPix(
  db: D1Database,
  input: {
    tenantId: string;
    chargeId: string;
    provider: ProviderName;
    providerRef: string;
    code: string;
    amountCents: number;
    expiresAt: string;
  },
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE charges SET method='provider', provider=?3, provider_kind='pix',
        provider_ref=?4, provider_url=NULL, provider_code=?5, amount_cents=?6, expires_at=?7
      WHERE tenant_id=?1 AND id=?2 AND status='pending'`,
    )
    .bind(
      input.tenantId,
      input.chargeId,
      input.provider,
      input.providerRef,
      input.code,
      input.amountCents,
      input.expiresAt,
    )
    .run();
  return result.meta.changes === 1;
}

/** A cobrança que um aviso do serviço aponta (`external_reference`). */
export function providerChargeById(db: D1Database, chargeId: string) {
  return db
    .prepare(
      `SELECT ${providerChargeColumns} FROM charges ch
      LEFT JOIN conversations c ON c.id=ch.conversation_id AND c.tenant_id=ch.tenant_id
      WHERE ch.id=?1 AND ch.provider IS NOT NULL`,
    )
    .bind(chargeId)
    .first<ProviderChargeRow>();
}

/**
 * Confirma a cobrança paga no serviço (sem pessoa: `resolved_by` nulo) e registra a venda na
 * conversa, no mesmo lote. Vale também com comprovante já mandado (`informed`). `false` quando
 * ela já tinha sido resolvida.
 */
export async function settleProviderCharge(
  db: D1Database,
  charge: ProviderChargeRow,
  input: { paymentRef: string; amountCents: number },
): Promise<boolean> {
  const confirm = db
    .prepare(
      `UPDATE charges SET status='confirmed', proof_reference=?3, resolved_at=datetime('now')
      WHERE tenant_id=?1 AND id=?2 AND status IN ('pending','informed')`,
    )
    .bind(charge.tenant_id, charge.id, input.paymentRef);
  if (!charge.conversation_id || !charge.channel) return (await confirm.run()).meta.changes === 1;
  const [confirmed] = await db.batch([
    confirm,
    insertSale(db, {
      id: crypto.randomUUID(),
      tenantId: charge.tenant_id,
      conversationId: charge.conversation_id,
      channel: charge.channel,
      actor: { id: null, name: 'Mercado Pago' },
      cents: input.amountCents,
      notes: charge.subject_name,
      key: `charge:${charge.id}`,
      claimId: charge.id,
    }),
  ]);
  return confirmed?.meta.changes === 1;
}

/** Até 50 cobranças com link vencido; cada uma vence uma vez só (status condicional). */
export async function expireDueProviderCharges(
  db: D1Database,
  nowIso: string,
): Promise<ProviderChargeRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${providerChargeColumns} FROM charges ch
      LEFT JOIN conversations c ON c.id=ch.conversation_id AND c.tenant_id=ch.tenant_id
      WHERE ch.status='pending' AND ch.provider IS NOT NULL AND ch.expires_at<?1
      ORDER BY ch.expires_at LIMIT 50`,
    )
    .bind(nowIso)
    .all<ProviderChargeRow>();
  const expired: ProviderChargeRow[] = [];
  for (const charge of results) {
    const result = await db
      .prepare(
        `UPDATE charges SET status='expired', resolved_at=datetime('now')
        WHERE tenant_id=?1 AND id=?2 AND status='pending'`,
      )
      .bind(charge.tenant_id, charge.id)
      .run();
    if (result.meta.changes === 1) expired.push({ ...charge, status: 'expired' });
  }
  return expired;
}

/** Peça de gravação do dono (`payments`): descarta a cobrança aberta do assunto cancelado. */
export function discardSubjectChargesStatement(
  db: D1Database,
  input: {
    tenantId: string;
    subjectType: ChargeSubjectType;
    subjectId: string;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE charges SET status='discarded', resolved_at=datetime('now')
      WHERE tenant_id=?1 AND subject_type=?2 AND subject_id=?3 AND status='pending'`,
    )
    .bind(input.tenantId, input.subjectType, input.subjectId);
}

/** Pix conferidos à mão pelo dono (para sugerir o Mercado Pago no Início). */
export async function countManuallyConfirmedCharges(db: D1Database, tenantId: string) {
  const row = await db
    .prepare(
      `SELECT count(*) AS total FROM charges
      WHERE tenant_id=?1 AND status='confirmed' AND provider IS NULL AND resolved_by IS NOT NULL`,
    )
    .bind(tenantId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}
