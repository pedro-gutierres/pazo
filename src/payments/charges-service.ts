import { startIntegrationDeliveries, type Actor } from '../crm';
import type { Env } from '../shared/types';
import type { ChargeResolution, ChargeResolutionInput } from './charges-contract';
import { ChargeError, pendingInformedCharges, resolveInformedCharge } from './charges-repo';

function validReaisCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return cents > 0 && cents <= 100_000_000 ? cents : null;
}

export function listPendingCharges(db: D1Database, tenantId: string) {
  return pendingInformedCharges(db, tenantId);
}

export async function submitChargeResolution(
  env: Env,
  tenantId: string,
  actor: Actor,
  body: ChargeResolutionInput,
  ctx?: ExecutionContext,
): Promise<ChargeResolution> {
  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id || id.length > 100) throw new ChargeError('Pagamento inválido.');
  if (body.confirm === undefined) throw new ChargeError('Confirmação inválida.');
  const hasValue = body.value != null;
  const valueCents = hasValue ? validReaisCents(body.value) : null;
  if (hasValue && valueCents === null) {
    throw new ChargeError('Informe um valor positivo em reais.');
  }
  const result = await resolveInformedCharge(env.DB, {
    tenantId,
    id,
    confirm: body.confirm,
    actor,
    valueCents,
  });
  if (result.sale) startIntegrationDeliveries(env, ctx, tenantId);
  return { ok: true, ...result };
}
