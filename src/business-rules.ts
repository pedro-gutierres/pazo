import { durationMinutes } from './dates';
import type { BotConfig } from './types';
import { defaultWorkspaceModules, type WorkspaceModules } from './workspace-modules';

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export type BusinessDataBlocker = 'business_data' | 'business_hours' | 'bookable_offer';

export function businessSetup(config: BotConfig) {
  return {
    has_offer: Array.isArray(config.procedure_items) && config.procedure_items.some(offer =>
      offer && offer.checked !== false && hasText(offer.name) && hasText(offer.note)),
    has_business_info: [config.hours, config.address, config.payment_methods, config.extra].some(hasText),
  };
}

export function businessDataBlockers(cfg: BotConfig | null | undefined, agenda: boolean): BusinessDataBlocker[] {
  if (!cfg || !hasText(cfg.clinic_name)) return ['business_data'];

  if (!agenda) {
    const ready = hasText(cfg.hours) || hasText(cfg.extra)
      || (Array.isArray(cfg.procedure_items) && cfg.procedure_items.some(item =>
        item && item.checked !== false && hasText(item.name)))
      || (Array.isArray(cfg.procedures) && cfg.procedures.some(hasText))
      || (Array.isArray(cfg.custom_procedures) && cfg.custom_procedures.some(item => hasText(item?.name)));
    return ready ? [] : ['business_data'];
  }
  const blockers: BusinessDataBlocker[] = [];
  if (!hasText(cfg.hours)) blockers.push('business_hours');
  if (!bookableOffers(cfg).length) blockers.push('bookable_offer');
  return blockers;
}

export function isCrucialConfigComplete(cfg: BotConfig | null | undefined, modules: WorkspaceModules = defaultWorkspaceModules): boolean {
  return businessDataBlockers(cfg, modules.agenda).length === 0;
}

export function bookableOffers(cfg: BotConfig | null | undefined) {
  const offers = Array.isArray(cfg?.procedure_items) ? cfg.procedure_items : [];
  return offers.filter(offer => offer && offer.checked !== false && (!offer.kind || offer.kind === 'service')
    && hasText(offer.name) && durationMinutes(offer.duration) !== null);
}
