import { logError } from '../shared/log';
import type { BotConfig, Tenant } from '../shared/types';
import {
  catalogOfferings,
  teamStructureForPeople,
  validateStoredBotConfig,
} from './business-profile-contract';

/**
 * Único leitor validado de `tenants.business_profile`.
 *
 * Política em caso de dado inválido (JSON quebrado ou campo com tipo errado): registra o erro
 * estruturado com o `tenant_id` (`BOT_CONFIG_INVALID`) e devolve o padrão seguro
 * (`{ business_name }`) em vez de propagar campos com tipo errado ou derrubar a requisição.
 */
export function parseTenantConfig(
  raw: string | null | undefined,
  tenantId: string,
  fallbackName = '',
): BotConfig {
  const result = validateStoredBotConfig(raw, fallbackName);
  if (!result.ok) {
    logError('BOT_CONFIG_INVALID', {
      tenant_id: tenantId,
      details: { reason: result.reason },
    });
  }
  return result.config;
}

export function tenantConfig(
  tenant: Pick<Tenant, 'id' | 'business_profile' | 'catalog' | 'active_people_count'>,
): BotConfig {
  return {
    ...parseTenantConfig(tenant.business_profile, tenant.id),
    offerings: catalogOfferings(tenant.catalog),
    team_structure: teamStructureForPeople(tenant.active_people_count),
  };
}
