// Pagamento informado pelo cliente na conversa ("paguei", comprovante). A IA só registra o aviso;
// a venda entra quando alguém do negócio confirma no Funil.
import { splitTotal, totalColumn } from '../shared/list-total';
import { CrmInputError } from './crm-repo';
import { insertSale } from './tracking-repo';

export type PaymentClaim = {
  id: string;
  conversation_id: string;
  channel: string;
  contact_name: string | null;
  external_contact_id: string;
  product_name: string;
  value_cents: number | null;
  created_at: string;
};

/**
 * Grava o aviso uma vez por produto pendente; repetir "paguei" não duplica.
 * O gatilho `crm_claim_new_cycle` abre um novo ciclo no Funil se a conversa já estiver ganha.
 */
export async function recordPaymentClaim(
  db: D1Database,
  input: {
    tenantId: string;
    conversationId: string;
    productId: string;
    productName: string;
    valueCents: number | null;
  },
) {
  await db
    .prepare(`INSERT OR IGNORE INTO payment_claims(id,tenant_id,conversation_id,product_id,product_name,value_cents)
      SELECT ?1,?2,c.id,?4,?5,?6 FROM conversations c
      WHERE c.id=?3 AND c.tenant_id=?2 AND EXISTS (SELECT 1 FROM crm_workspaces WHERE id=?2)`)
    .bind(
      crypto.randomUUID(),
      input.tenantId,
      input.conversationId,
      input.productId,
      input.productName,
      input.valueCents,
    )
    .run();
}

const claimColumns = `p.id,p.conversation_id,c.channel,c.contact_name,c.external_contact_id,
  p.product_name,p.value_cents,p.created_at`;
const claimTables = `FROM payment_claims p
  JOIN conversations c ON c.id=p.conversation_id AND c.tenant_id=p.tenant_id`;

/** Os 100 avisos pendentes mais antigos e o total pendente. */
export async function pendingPaymentClaims(db: D1Database, tenantId: string) {
  const { results } = await db
    .prepare(`SELECT ${claimColumns},${totalColumn} ${claimTables}
      WHERE p.tenant_id=?1 AND p.status='pending' ORDER BY p.created_at,p.id LIMIT 100`)
    .bind(tenantId)
    .all<PaymentClaim & { total: number }>();
  const { items, total } = splitTotal(results);
  return { claims: items, total };
}

/** Confirma (registra a venda e fecha o lead) ou descarta o aviso. Devolve se entrou venda. */
export async function resolvePaymentClaim(
  db: D1Database,
  input: {
    tenantId: string;
    id: string;
    confirm: boolean;
    actor: { id: number; name: string };
    valueCents?: number | null;
  },
) {
  const claim = await db
    .prepare(`SELECT ${claimColumns},p.status ${claimTables} WHERE p.tenant_id=?1 AND p.id=?2`)
    .bind(input.tenantId, input.id)
    .first<PaymentClaim & { status: string }>();
  if (!claim) throw new CrmInputError('Pagamento informado não encontrado.', 404);
  if (claim.status !== 'pending')
    throw new CrmInputError('Este pagamento já foi resolvido. Atualize a página.', 409);
  const resolve = db
    .prepare(`UPDATE payment_claims SET status=?3,resolved_at=datetime('now'),resolved_by=?4
      WHERE tenant_id=?1 AND id=?2 AND status='pending'`)
    .bind(input.tenantId, input.id, input.confirm ? 'confirmed' : 'rejected', input.actor.id);
  const alreadyResolved = () =>
    new CrmInputError('Este pagamento já foi resolvido. Atualize a página.', 409);
  if (!input.confirm) {
    if (!(await resolve.run()).meta.changes) throw alreadyResolved();
    return { sale: false };
  }
  const cents = input.valueCents ?? claim.value_cents;
  if (cents === null) throw new CrmInputError('Informe o valor recebido.');
  // A venda depende de a confirmação ter entrado: se outra pessoa resolveu o aviso entre a
  // leitura e a gravação, nada é gravado e quem chegou depois é avisado.
  const [resolved, sale] = await db.batch([
    resolve,
    insertSale(db, {
      id: crypto.randomUUID(),
      tenantId: input.tenantId,
      conversationId: claim.conversation_id,
      channel: claim.channel,
      actor: input.actor,
      cents,
      notes: claim.product_name,
      key: `claim:${claim.id}`,
      claimId: claim.id,
    }),
  ]);
  if (!resolved?.meta.changes) throw alreadyResolved();
  return { sale: Boolean(sale?.meta.changes) };
}
