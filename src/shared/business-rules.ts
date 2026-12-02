import { durationMinutes } from './dates';
import type { BotConfig } from './types';
import { defaultWorkspaceModules, type WorkspaceModules } from '../account/workspace-modules';

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasBusinessHours(cfg: BotConfig | null | undefined): boolean {
  if (!cfg) return false;
  return cfg.team_structure === 'team' || cfg.hours_mode === 'always' || hasText(cfg.hours);
}

export type BusinessDataBlocker = 'business_data' | 'business_hours' | 'bookable_offer';

export function businessSetup(config: BotConfig) {
  const hasProfile = Boolean(config.team_structure && config.service_mode);
  return {
    has_offer:
      Array.isArray(config.procedure_items) &&
      config.procedure_items.some(
        (offer) => offer && offer.checked !== false && hasText(offer.name) && hasText(offer.note),
      ),
    has_business_info:
      hasProfile ||
      hasBusinessHours(config) ||
      [config.address, config.online_service_details, config.payment_methods, config.extra].some(
        hasText,
      ),
  };
}

export function businessDataBlockers(
  cfg: BotConfig | null | undefined,
  agenda: boolean,
): BusinessDataBlocker[] {
  if (!cfg || !hasText(cfg.business_name)) return ['business_data'];

  if (!agenda) {
    const ready =
      hasBusinessHours(cfg) ||
      hasText(cfg.online_service_details) ||
      hasText(cfg.extra) ||
      (Array.isArray(cfg.procedure_items) &&
        cfg.procedure_items.some((item) => item && item.checked !== false && hasText(item.name)));
    return ready ? [] : ['business_data'];
  }
  const blockers: BusinessDataBlocker[] = [];
  if (!hasBusinessHours(cfg)) blockers.push('business_hours');
  if (!bookableOffers(cfg).length) blockers.push('bookable_offer');
  return blockers;
}

export function isCrucialConfigComplete(
  cfg: BotConfig | null | undefined,
  modules: WorkspaceModules = defaultWorkspaceModules,
): boolean {
  return businessDataBlockers(cfg, modules.agenda).length === 0;
}

export function workspaceSettingsMissing(
  cfg: BotConfig | null | undefined,
  modules: Pick<WorkspaceModules, 'health'> = defaultWorkspaceModules,
): string[] {
  const missing: string[] = [];
  const teamStructure = cfg?.team_structure;
  const serviceMode = cfg?.service_mode;
  const hasPhysical = cfg?.has_physical_address;
  const hoursMode = cfg?.hours_mode;

  if (!teamStructure) missing.push('Estrutura (trabalho sozinho ou equipe)');
  if (!serviceMode) missing.push('Formato de atendimento');
  if (typeof hasPhysical !== 'boolean') missing.push('Endereço físico');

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
        (Array.isArray(cfg?.schedule_days) && cfg!.schedule_days!.some((d) => d?.enabled)) ||
        hasText(cfg?.hours);
      if (!hasDays) missing.push('Seus horários de atendimento');
    }
  } else if (teamStructure === 'team') {
    if (!hasText(cfg?.business_name)) missing.push('Nome do negócio');
  }

  if (hasPhysical === true && !hasText(cfg?.address)) {
    missing.push('Endereço completo');
  }

  if (modules.health === true) {
    if (teamStructure !== 'solo' && !hasText(cfg?.doctor_name)) {
      missing.push('Responsável técnico');
    }
    if (!hasText(cfg?.doctor_cro)) {
      missing.push('Registro profissional (CRO/CRM)');
    }
  }

  return missing;
}

export function bookableOffers(cfg: BotConfig | null | undefined) {
  const offers = Array.isArray(cfg?.procedure_items) ? cfg.procedure_items : [];
  return offers.filter(
    (offer) =>
      offer &&
      offer.checked !== false &&
      (!offer.kind || offer.kind === 'service') &&
      hasText(offer.name) &&
      durationMinutes(offer.duration) !== null,
  );
}
