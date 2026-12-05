// Regras puras de completude do perfil do negócio e serviços agendáveis.
// Contrato compartilhado entre Worker e painel: não importe dependências do Worker.
import { durationMinutes } from '../shared/dates';
import type { BotConfig, CatalogItem, WorkspaceModules } from '../shared/types';
import {
  businessHasAddress,
  offers,
  offersServices,
  offersShipping,
} from './business-profile-contract';

const DEFAULT_MODULES: WorkspaceModules = {
  agenda: true,
  crm: true,
  followup: false,
  tracking: true,
  health: false,
};

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasBusinessHours(cfg: BotConfig | null | undefined): boolean {
  if (!cfg) return false;
  return cfg.team_structure === 'team' || cfg.hours_mode === 'always' || hasText(cfg.hours);
}

export type BusinessDataBlocker = 'business_data' | 'business_hours' | 'bookable_offer';

export function businessSetup(config: BotConfig, catalog: readonly CatalogItem[] = []) {
  const hasProfile = Boolean(config.team_structure && config.offerings?.length);
  return {
    has_offer: catalog.some(
      (offer) => offer && offer.checked !== false && hasText(offer.name) && hasText(offer.note),
    ),
    has_business_info:
      hasProfile ||
      hasBusinessHours(config) ||
      [
        config.business_description,
        config.address,
        config.online_service_details,
        config.delivery_details,
      ].some(hasText),
  };
}

export function businessDataBlockers(
  cfg: BotConfig | null | undefined,
  agenda: boolean,
  catalog: readonly CatalogItem[] = [],
): BusinessDataBlocker[] {
  if (!cfg || !hasText(cfg.business_name)) return ['business_data'];

  if (!agenda) {
    const ready =
      hasBusinessHours(cfg) ||
      hasText(cfg.online_service_details) ||
      hasText(cfg.business_description) ||
      catalog.some((item) => item && item.checked !== false && hasText(item.name));
    return ready ? [] : ['business_data'];
  }
  const blockers: BusinessDataBlocker[] = [];
  if (!hasBusinessHours(cfg)) blockers.push('business_hours');
  if (!bookableOffers(catalog).length) blockers.push('bookable_offer');
  return blockers;
}

export function isCrucialConfigComplete(
  cfg: BotConfig | null | undefined,
  modules: WorkspaceModules = DEFAULT_MODULES,
  catalog: readonly CatalogItem[] = [],
): boolean {
  return businessDataBlockers(cfg, modules.agenda, catalog).length === 0;
}

/** O que falta na página Configurações; alimenta o aviso amarelo do menu. */
export function workspaceSettingsMissing(
  cfg: BotConfig | null | undefined,
  modules: Pick<WorkspaceModules, 'health'> = DEFAULT_MODULES,
): string[] {
  const missing: string[] = [];
  const teamStructure = cfg?.team_structure;
  const hoursMode = cfg?.hours_mode;

  if (!teamStructure) missing.push('Estrutura (trabalho sozinho ou equipe)');
  if (!cfg?.offerings?.length) missing.push('O que o negócio oferece');
  if (!hasText(cfg?.business_description)) missing.push('O que o negócio faz');
  if (offers(cfg, 'in_person_services') && !cfg?.in_person_location)
    missing.push('Onde acontece o atendimento presencial');
  if (offers(cfg, 'physical_products') && !cfg?.product_delivery?.length)
    missing.push('Como o cliente recebe os produtos');
  if (offersShipping(cfg) && !hasText(cfg?.delivery_details)) missing.push('Área de entrega');

  if (teamStructure === 'solo') {
    if (!hoursMode) missing.push('Como funcionam seus horários');
    const identityMode = cfg?.solo_identity_mode === 'brand' ? 'brand' : 'personal';
    if (identityMode === 'brand' && !hasText(cfg?.business_name)) {
      missing.push('Nome do negócio / marca');
    }
    if (!hasText(cfg?.solo_profile_name)) {
      missing.push('Seu nome');
    }
    if (hoursMode === 'scheduled') {
      const hasDays =
        (Array.isArray(cfg?.schedule_days) && cfg.schedule_days.some((d) => d?.enabled)) ||
        hasText(cfg?.hours);
      if (!hasDays) missing.push('Seus horários de atendimento');
    }
  } else if (teamStructure === 'team') {
    if (!hasText(cfg?.business_name)) missing.push('Nome do negócio');
  }

  if (businessHasAddress(cfg) && !hasText(cfg?.address)) {
    missing.push('Endereço completo');
  }

  if (modules.health === true && offersServices(cfg)) {
    if (teamStructure !== 'solo' && !hasText(cfg?.doctor_name)) {
      missing.push('Responsável técnico');
    }
    if (!hasText(cfg?.doctor_cro)) {
      missing.push('Registro profissional (CRO/CRM)');
    }
  }

  return missing;
}

export function bookableOffers(catalog?: readonly CatalogItem[] | null) {
  const items = Array.isArray(catalog) ? catalog : [];
  return items.filter(
    (offer) =>
      offer &&
      offer.checked !== false &&
      (!offer.kind || offer.kind === 'service') &&
      hasText(offer.name) &&
      durationMinutes(offer.duration) !== null,
  );
}
