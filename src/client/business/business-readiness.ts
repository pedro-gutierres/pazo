import { dashboardMounts } from '../dashboard/mounts';
import type { SupportedChannel } from '../../shared/types';
import type { BotConfig } from '../../shared/types';
import { businessDataBlockers } from '../../account/business-rules-contract';
import { selectNavigationTab } from '../core/router';
import { currentAccess, currentCatalog, currentConfig } from '../core/state';
import { syncSettingsWarningBadge } from '../core/workspace-permissions';
import { applyCommercialLocks } from '../onboarding/onboarding-page';

function requiresSchedulingData(channel?: SupportedChannel) {
  const access = currentAccess.value;
  const channels = access?.channels;
  if (!channels) return access?.modules?.agenda !== false;
  return channel
    ? channels[channel].requires_catalog
    : Object.values(channels).some((item) => item.requires_catalog);
}

export function getMissingListFromConfig(cfg: BotConfig | null, agenda = requiresSchedulingData()) {
  const solo = (cfg?.team_structure ?? currentAccess.value?.team_structure) === 'solo';
  if (!cfg?.business_name?.trim()) return [solo ? 'Seu nome' : 'Nome do negócio'];
  const labels = {
    business_data: 'Horário, serviço ou oferta',
    business_hours: solo ? 'Seus dias e horários' : 'Dias e horários da equipe',
    bookable_offer: 'Ao menos um serviço com duração',
  };
  return businessDataBlockers(cfg, agenda, currentCatalog.value).map((blocker) => labels[blocker]);
}

export function agendaMissing(config: BotConfig | null, channel: SupportedChannel) {
  return getMissingListFromConfig(config, requiresSchedulingData(channel));
}

export function isCrucialTrainingComplete(channel?: SupportedChannel) {
  const access = currentAccess.value;
  return (
    (channel ? access?.channels?.[channel]?.readiness?.training : undefined) ??
    access?.readiness?.training ??
    getMissingListFromConfig(currentConfig.value).length === 0
  );
}

export function goToTrainingAndHighlightMissing() {
  selectNavigationTab('workspace-settings');
  dashboardMounts.viewWorkspaceSettings?.scrollTo({ top: 0, behavior: 'smooth' });
}

export function updateCrucialTrainingLockUI() {
  applyCommercialLocks();
  syncSettingsWarningBadge();
}
