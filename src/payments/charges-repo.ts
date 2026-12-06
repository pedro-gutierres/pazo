// Cobranças (`charges`): pagamento ligado a produto, pedido, agendamento, orçamento ou reserva.
// A IA registra o pagamento informado (`status='informed'`); a venda entra quando alguém confirma.
import { insertSale } from '../crm';
import { AppError } from '../shared/errors';
import { splitTotal, totalColumn } from '../shared/list-total';

export type ChargeSubjectType = 'order' | 'appointment' | 'quote' | 'reservation' | 'product';
export type ChargeMethod = 'pix' | 'card_on_delivery' | 'cash' | 'link' | 'provider';
export type ChargeStatus = 'pending' | 'informed' | 'confirmed' | 'discarded';

export type InformedCharge = {
  id: string;
  conversation_id: string | null;
  channel: string | null;
  contact_name: string | null;
  external_contact_id: string | null;
  product_name: string;
  value_cents: number | null;
  created_at: string;
};

export class ChargeError extends AppError {
  constructor(message: string, status = 400) {
    super(status, undefined, message);
  }
}

/**
 * Grava o pagamento informado uma vez por item pendente; repetir "paguei" não duplica.
 * O gatilho `crm_charge_new_cycle` abre um novo ciclo no Funil se a conversa já estiver ganha.
 */
export async function recordInformedCharge(
  db: D1Database,
  input: {
    tenantId: string;
    conversationId: string;
    subjectType?: ChargeSubjectType;
    subjectId: string;
    subjectName: string;
    amountCents: number | null;
    method?: ChargeMethod;
    proofMediaId?: string | null;
    proofReference?: string | null;
  },
) {
  await db
    .prepare(`INSERT OR IGNORE INTO charges
      (id,tenant_id,contact_id,conversation_id,subject_type,subject_id,subject_name,amount_cents,method,status,proof_media_id,proof_reference)
      SELECT ?1,?2,c.contact_id,c.id,?4,?5,?6,?7,?8,'informed',?9,?10
      FROM conversations c
      WHERE c.id=?3 AND c.tenant_id=?2`)
    .bind(
      crypto.randomUUID(),
      input.tenantId,
      input.conversationId,
      input.subjectType ?? 'product',
      input.subjectId,
      input.subjectName,
      input.amountCents,
      input.method ?? 'pix',
      input.proofMediaId ?? null,
      input.proofReference ?? null,
    )
    .run();
}

const chargeColumns = `ch.id,ch.conversation_id,c.channel,ct.name AS contact_name,c.external_contact_id,
  ch.subject_name AS product_name,ch.amount_cents AS value_cents,ch.created_at`;
const chargeTables = `FROM charges ch
  LEFT JOIN conversations c ON c.id=ch.conversation_id AND c.tenant_id=ch.tenant_id
  LEFT JOIN contacts ct ON ct.id=COALESCE(ch.contact_id,c.contact_id) AND ct.tenant_id=ch.tenant_id`;

/** Os 100 pagamentos informados mais antigos e o total pendente de conferência. */
export async function pendingInformedCharges(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(`SELECT ${chargeColumns},${totalColumn} ${chargeTables}
      WHERE ch.tenant_id=?1 AND ch.status='informed' ORDER BY ch.created_at,ch.id LIMIT 100`)
    .bind(tenantId)
    .all<InformedCharge & { total: number }>();
  const { items, total } = splitTotal(results);
  return { claims: items, total };
}

/** Confirma (registra a venda e fecha o lead) ou descarta a cobrança informada. Devolve se entrou venda. */
export async function resolveInformedCharge(
  db: D1Database,
  input: {
    tenantId: string;
    id: string;
    confirm: boolean;
    actor: { id: number; name: string };
    valueCents?: number | null;
  },
) {
  const charge = await db
    .prepare(`SELECT ${chargeColumns},ch.status ${chargeTables} WHERE ch.tenant_id=?1 AND ch.id=?2`)
    .bind(input.tenantId, input.id)
    .first<InformedCharge & { status: ChargeStatus }>();
  if (!charge) throw new ChargeError('Pagamento informado não encontrado.', 404);
  if (charge.status !== 'informed')
    throw new ChargeError('Este pagamento já foi resolvido. Atualize a página.', 409);
  const alreadyResolved = () =>
    new ChargeError('Este pagamento já foi resolvido. Atualize a página.', 409);
  if (!input.confirm) {
    const discard = db
      .prepare(`UPDATE charges SET status='discarded',resolved_at=datetime('now'),resolved_by=?3
        WHERE tenant_id=?1 AND id=?2 AND status='informed'`)
      .bind(input.tenantId, input.id, input.actor.id);
    if (!(await discard.run()).meta.changes) throw alreadyResolved();
    return { sale: false };
  }
  const cents = input.valueCents ?? charge.value_cents;
  if (cents === null) throw new ChargeError('Informe o valor recebido.');
  const confirm = db
    .prepare(`UPDATE charges SET status='confirmed',amount_cents=?4,resolved_at=datetime('now'),resolved_by=?3
      WHERE tenant_id=?1 AND id=?2 AND status='informed'`)
    .bind(input.tenantId, input.id, input.actor.id, cents);
  if (!charge.conversation_id || !charge.channel) {
    if (!(await confirm.run()).meta.changes) throw alreadyResolved();
    return { sale: false };
  }
  // A venda depende de a confirmação ter entrado: se outra pessoa resolveu a cobrança entre a
  // leitura e a gravação, nada é gravado e quem chegou depois é avisado.
  const [resolved, sale] = await db.batch([
    confirm,
    insertSale(db, {
      id: crypto.randomUUID(),
      tenantId: input.tenantId,
      conversationId: charge.conversation_id,
      channel: charge.channel,
      actor: input.actor,
      cents,
      notes: charge.product_name,
      key: `claim:${charge.id}`,
      claimId: charge.id,
    }),
  ]);
  if (!resolved?.meta.changes) throw alreadyResolved();
  return { sale: Boolean(sale?.meta.changes) };
}
