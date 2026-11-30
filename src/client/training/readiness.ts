import type { SupportedChannel } from '../../channels/core/channels';
import type { BotConfig } from '../../shared/types';
import { businessDataBlockers } from '../../shared/business-rules';
import { dashboardState } from '../state';

function requiresSchedulingData(channel?: SupportedChannel) {
  const channels = currentAccess?.channels;
  if (!channels) return currentAccess?.modules?.agenda !== false;
  return channel
    ? channels[channel].requires_catalog
    : Object.values(channels).some((item) => item.requires_catalog);
}

export function getMissingListFromConfig(cfg: BotConfig | null, agenda = requiresSchedulingData()) {
  const solo = (cfg?.team_structure ?? currentAccess?.team_structure) === 'solo';
  if (!cfg?.clinic_name?.trim()) return [solo ? 'Seu nome' : 'Nome do negócio'];
  const labels = {
    business_data: 'Horário, serviço ou oferta',
    business_hours: solo ? 'Seus dias e horários' : 'Dias e horários da equipe',
    bookable_offer: 'Ao menos um serviço com duração',
  };
  return businessDataBlockers(cfg, agenda).map((blocker) => labels[blocker]);
}

export function isCrucialTrainingComplete(channel?: SupportedChannel) {
  return (
    (channel ? currentAccess?.channels?.[channel]?.readiness?.training : undefined) ??
    currentAccess?.readiness?.training ??
    getMissingListFromConfig(dashboardState.currentConfig).length === 0
  );
}

export function goToTrainingAndHighlightMissing() {
  selectNavigationTab('workspace-settings');
  setTimeout(() => {
    updateTrainingValidationHighlights();
    const mainConfig = document.getElementById('viewWorkspaceSettings');
    if (mainConfig) mainConfig.scrollTo({ top: 0, behavior: 'smooth' });
  }, 120);
}

export function updateTrainingValidationHighlights() {
  const banner = document.getElementById('configCrucialStatusBanner');
  if (!banner) return;
  banner.hidden = true;
  banner.textContent = '';
}

export function updateCrucialTrainingLockUI() {
  const missingSaved = getMissingListFromConfig(
    dashboardState.currentConfig,
    requiresSchedulingData(dashboardState.activeChannel),
  );
  const complete = missingSaved.length === 0;
  const missingText =
    missingSaved.length > 0
      ? 'Complete em Configurações: ' + missingSaved.join(' • ') + '.'
      : 'As informações essenciais estão salvas.';

  // Badge global na sidebar do chat (desativado/oculto)
  const sidebarBadge = document.getElementById('sidebarAiGlobalBadge');
  if (sidebarBadge) {
    sidebarBadge.className = 'hidden';
  }

  // Banner do Chat
  const chatBanner = document.getElementById('chatCrucialLockBanner');
  const chatDetails = document.getElementById('chatCrucialLockDetails');
  if (chatBanner) {
    if (complete || !currentUser?.canManageWorkspace) chatBanner.classList.add('hidden');
    else chatBanner.classList.remove('hidden');
  }
  if (chatDetails) {
    chatDetails.innerText = missingText;
  }

  // Banner da Agenda
  const agendaBanner = document.getElementById('agendaCrucialLockBanner');
  const agendaDetails = document.getElementById('agendaCrucialLockDetails');
  if (agendaBanner) {
    if (complete || !currentUser?.canManageWorkspace) agendaBanner.classList.add('hidden');
    else agendaBanner.classList.remove('hidden');
  }
  if (agendaDetails) {
    agendaDetails.innerText = missingText;
  }

  // Botão da Agenda
  const newAppBtn = document.getElementById('btnNewAppointmentAgenda');
  if (newAppBtn) {
    newAppBtn.title = complete
      ? 'Criar agendamento'
      : 'Preencha as informações essenciais para agendar';
  }

  // Botão no card do paciente ativo
  const schedPatientBtn = document.getElementById('btnScheduleThisPatient');
  if (schedPatientBtn && dashboardState.activePhone) {
    schedPatientBtn.disabled = !complete;
    schedPatientBtn.title = complete
      ? 'Agendar horário para este contato'
      : 'Complete os dados do negócio para agendar';
  }

  if (dashboardState.activePhone) {
    updateAiStatusUI();
  }
  renderConversationList();
  if (typeof applyCommercialLocks === 'function') applyCommercialLocks();
  if (typeof window.syncSettingsWarningBadge === 'function') window.syncSettingsWarningBadge();
  if (typeof window.syncAdaptiveTeamCopy === 'function') window.syncAdaptiveTeamCopy();
}
