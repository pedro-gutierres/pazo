import type {
  ConversationCrmInput,
  CrmStagesInput,
  LostReasonsInput,
  PaymentClaimInput,
} from './crm-contract';
import {
  crmPipeline,
  CrmInputError,
  editCrmConversation,
  object,
  replaceLostReasons,
  replaceStages,
  requiredText,
  type Actor,
  type Input,
} from './crm-repo';
import { startIntegrationDeliveries } from './integration-deliveries';
import { pendingPaymentClaims, resolvePaymentClaim } from './payment-claims-repo';
import { validReais } from './tracking-repo';
import type { Env } from '../shared/types';

function dateFilter(value: string | null, end = false) {
  if (value === null || value === '') return null;
  const date = Date.parse(value + 'T00:00:00-03:00');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date) ||
    new Date(date).toISOString().slice(0, 10) !== value
  ) {
    throw new CrmInputError('Data inválida.');
  }
  return date / 1000 + (end ? 86400 : 0);
}

const pipelineSources = [
  '',
  'meta_ctwa',
  'meta_instagram',
  'text_rule',
  'organic',
  'unattributed',
] as const;

export function getCrmPipeline(
  db: D1Database,
  tenantId: string,
  params: URLSearchParams,
  tracking: boolean,
) {
  const page = Number(params.get('page') || '1');
  if (!Number.isInteger(page) || page < 1 || page > 10_000) {
    throw new CrmInputError('Página inválida.');
  }
  const source = params.get('source') ?? '';
  if (!(pipelineSources as readonly string[]).includes(source)) {
    throw new CrmInputError('Origem inválida.');
  }
  const from = dateFilter(params.get('from'));
  const to = dateFilter(params.get('to'), true);
  if (from !== null && to !== null && from >= to) throw new CrmInputError('Período inválido.');

  let kanban: Record<string, number> | undefined;
  if (params.get('view') === 'kanban') {
    let pages: Input;
    try {
      pages = object(JSON.parse(params.get('stage_pages') || '{}'));
    } catch {
      throw new CrmInputError('Páginas do Kanban inválidas.');
    }
    if (
      Object.entries(pages).length > 30 ||
      Object.entries(pages).some(
        ([id, n]) =>
          id.length > 100 || typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 10000,
      )
    ) {
      throw new CrmInputError('Páginas do Kanban inválidas.');
    }
    kanban = pages as Record<string, number>;
  }

  return crmPipeline(db, tenantId, {
    search: (params.get('search') ?? '').trim().slice(0, 120),
    tag: (params.get('tag') ?? '').slice(0, 100),
    stage: (params.get('stage') ?? '').slice(0, 100),
    source,
    from,
    to,
    page,
    kanban,
    tracking,
  });
}

export function saveCrmStages(db: D1Database, tenantId: string, input: CrmStagesInput) {
  return replaceStages(db, tenantId, input);
}

export async function saveCrmLostReasons(
  db: D1Database,
  tenantId: string,
  input: LostReasonsInput,
) {
  return {
    lost_reasons: await replaceLostReasons(db, tenantId, input.lost_reasons),
  };
}

export function listPendingPaymentClaims(db: D1Database, tenantId: string) {
  return pendingPaymentClaims(db, tenantId);
}

export async function submitPaymentClaimResolution(
  env: Env,
  tenantId: string,
  actor: Actor,
  body: PaymentClaimInput,
  ctx?: ExecutionContext,
) {
  const id = requiredText(body.id, 100, 'Pagamento');
  const confirm = body.confirm;
  if (confirm === undefined) throw new CrmInputError('Confirmação inválido.');
  const hasValue = body.value != null;
  const valueCents = hasValue ? validReais(body.value) : null;
  if (hasValue && valueCents === null) {
    throw new CrmInputError('Informe um valor positivo em reais.');
  }
  const result = await resolvePaymentClaim(env.DB, {
    tenantId,
    id,
    confirm,
    actor,
    valueCents,
  });
  if (result.sale) startIntegrationDeliveries(env, ctx, tenantId);
  return { ok: true, ...result };
}

export function updateConversationCrm(
  env: Env,
  tenantId: string,
  id: string,
  channel: string,
  actor: Actor,
  body: ConversationCrmInput,
  modules: { crm: boolean; followup: boolean },
  idempotencyKey?: string,
  ctx?: ExecutionContext,
) {
  let sale: { cents: number; key: string; notes: string } | undefined;
  if (body.record_sale === true) {
    const cents = validReais(body.sale_value);
    const notes =
      body.sale_notes === undefined || body.sale_notes === ''
        ? ''
        : requiredText(body.sale_notes, 1000, 'Observação da venda');
    if (!idempotencyKey || cents === null) {
      throw new CrmInputError('Informe o valor da venda e uma chave de idempotência.');
    }
    sale = { cents, key: idempotencyKey, notes };
  }
  return editCrmConversation(env, tenantId, id, channel, actor, body, modules, sale, ctx);
}
