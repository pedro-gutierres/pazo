import {
  type BusinessConfigPatch,
  normalizeBusinessSchedule,
  patchTenantConfig,
  settleNicheAnswers,
  tenantConfig,
} from '../../account';
import type { BotConfig, Tenant } from '../../shared/types';
import { ordersOperations } from '../runtime/verticals-registry';

/**
 * Grava o que o dono contou sobre o negócio. As respostas do nicho passam pelo pacote (e podem
 * fazer o negócio crescer) e, em Pedidos, o horário do negócio é também o horário de pedidos.
 */
export async function saveBusinessSettings(
  db: D1Database,
  tenant: Tenant,
  userId: number,
  {
    config: patch,
    workspace,
    expectedRevision,
  }: { config: BusinessConfigPatch; workspace?: { name?: string }; expectedRevision?: string },
): Promise<BotConfig> {
  const config = { ...patch };
  normalizeBusinessSchedule(config);
  if (config.niche_answers)
    config.niche_answers = await settleNicheAnswers(
      db,
      tenant,
      userId,
      config.niche_answers,
      tenantConfig(tenant).niche_answers,
    );
  const saved = await patchTenantConfig(
    db,
    tenant.id,
    config,
    workspace,
    tenant.catalog,
    expectedRevision,
  );
  if (tenant.vertical === 'orders' && config.hours != null)
    await ordersOperations.saveHours(db, tenant.id, tenant.niche_template, config.hours);
  return saved;
}
