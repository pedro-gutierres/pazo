import { durationMinutes } from './dates';
import type { BotConfig } from './types';
import { defaultWorkspaceModules, type WorkspaceModules } from './workspace-modules';

function hasText(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isCrucialConfigComplete(cfg: BotConfig | null | undefined, modules: WorkspaceModules = defaultWorkspaceModules): boolean {
  if (!cfg || !hasText(cfg.clinic_name)) return false;

  const services = Array.isArray(cfg.procedure_items)
    ? cfg.procedure_items.filter(item => item && item.checked !== false)
    : [];
  if (!modules.agenda) {
    return hasText(cfg.hours) || hasText(cfg.extra)
      || services.some(item => hasText(item.name))
      || (Array.isArray(cfg.procedures) && cfg.procedures.some(hasText))
      || (Array.isArray(cfg.custom_procedures) && cfg.custom_procedures.some(item => hasText(item?.name)));
  }
  return hasText(cfg.hours) && typeof cfg.initial_consultation?.duration === 'string'
    && durationMinutes(cfg.initial_consultation.duration) !== null && services.length > 0
    && services.every(item => hasText(item.name) && typeof item.duration === 'string' && durationMinutes(item.duration) !== null);
}
