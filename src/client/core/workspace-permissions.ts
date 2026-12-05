import { ruleObjectiveSummary } from '../../rules/contract';
import { workspaceSettingsMissing } from '../../account/business-rules-contract';
import { refresh as refreshControls } from '../ui';
import { chatHooks } from './chat-hooks';
import { isWorkspaceSelected, followupAvailable } from './workspaces';
import { currentUser, currentConfig, currentAccess } from './state';
import { isTeamPortal, isTeamMember, teamNavAvailable, selectNavigationTab } from './router';
import { syncConnectionStatus } from './navigation';
import { refreshAttendance } from '../agenda/attendance-panel';
import { refreshPaymentClaims } from '../crm/payment-claims-panel';

export function workspaceTeamStructure(): 'solo' | 'team' | null {
  const structure = currentAccess.value?.team_structure ?? currentConfig.value?.team_structure;
  return structure === 'solo' || structure === 'team' ? structure : null;
}

export function isSoloWorkspace(): boolean {
  return workspaceTeamStructure() === 'solo';
}

export function syncSettingsWarningBadge() {
  const icon = document.getElementById('workspaceSettingsWarningIcon');
  const btn = document.getElementById('workspaceSettingsIconBtn');
  if (!icon || !btn) return;
  const hasWs = isWorkspaceSelected();
  const canManage = hasWs && currentUser.value?.canManageWorkspace === true;
  let missing: string[] = [];
  if (hasWs && canManage) {
    if (Array.isArray(currentAccess.value?.settings_missing)) {
      missing = currentAccess.value.settings_missing;
    } else if (currentConfig.value) {
      missing = workspaceSettingsMissing(currentConfig.value, currentAccess.value?.modules);
    }
  }
  const incomplete = hasWs && canManage && missing.length > 0;
  icon.hidden = !incomplete;
  if (incomplete) {
    const detail = 'Faltam informações em Configurações: ' + missing.join(', ');
    btn.title = detail;
    icon.title = detail;
    btn.setAttribute('aria-label', 'Configurações — ' + detail);
  } else {
    btn.title = 'Configurações';
    icon.title = '';
    btn.setAttribute('aria-label', 'Configurações');
  }
}

export function syncAdaptiveTeamCopy() {
  const mode = workspaceTeamStructure();
  const solo = mode === 'solo';
  const team = mode === 'team';

  for (const btn of document.querySelectorAll('[data-rule-objective-help]')) {
    if (!(btn instanceof HTMLElement)) continue;
    const key = btn.dataset.ruleObjectiveHelp;
    if (
      key === 'schedule_service' ||
      key === 'qualify_handoff' ||
      key === 'sell_link' ||
      key === 'support_triage'
    ) {
      btn.dataset.pazoHelp = ruleObjectiveSummary(key, mode);
    }
  }

  const catalogHelpText = solo
    ? 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você.'
    : team
      ? 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para a sua equipe.'
      : 'Marcado: a IA continua priorizando as ofertas da regra selecionada, mas também pode vender ou agendar outros produtos e serviços do catálogo caso o cliente peça uma alternativa.\n\nDesmarcado: a IA ainda pode tirar dúvidas sobre qualquer item do catálogo, mas não vende nem agenda itens fora da regra — se o cliente insistir, ela orienta ou encaminha para você ou sua equipe.';
  for (const btn of document.querySelectorAll('[data-allow-catalog-help]')) {
    if (btn instanceof HTMLElement) btn.dataset.pazoHelp = catalogHelpText;
  }

  let fallbackChanged = false;
  for (const opt of document.querySelectorAll('[data-fallback-option="wait"]')) {
    const next = solo
      ? 'Pedir para aguardar o seu retorno no mesmo chat (ou avisar sobre o seu horário de atendimento)'
      : 'Pedir para aguardar um especialista no mesmo chat (ou avisar sobre o horário comercial)';
    if (opt.textContent !== next) {
      opt.textContent = next;
      fallbackChanged = true;
    }
  }
  for (const opt of document.querySelectorAll('[data-fallback-option="support"]')) {
    const next = solo
      ? 'Pedir para entrar em contato no seu WhatsApp (enviando o link com a dúvida)'
      : 'Pedir para entrar em contato com o suporte especializado (enviando o link com a dúvida)';
    if (opt.textContent !== next) {
      opt.textContent = next;
      fallbackChanged = true;
    }
  }
  if (fallbackChanged) refreshControls();

  const agendaLockTitle = document.getElementById('agendaCrucialLockTitle');
  if (agendaLockTitle)
    agendaLockTitle.textContent = solo
      ? 'Complete suas informações em Configurações'
      : 'Complete as informações em Configurações';
}

export function syncWorkspaceGatingUI() {
  const hasWs = isWorkspaceSelected();
  const teamPortal = isTeamPortal();
  const teamMember = isTeamMember();
  const canManage = hasWs && currentUser.value?.canManageWorkspace === true;
  const modules = currentAccess.value?.modules;
  const trackingEnabled = canManage && modules?.tracking === true;
  const crmEnabled = modules?.crm === true;
  const followupEnabled = hasWs && followupAvailable();
  const solo = hasWs && isSoloWorkspace();
  const workspaceMenu = document.getElementById('verticalMenuDropdown');
  if (workspaceMenu) workspaceMenu.hidden = !hasWs;
  const createWsWrap = document.getElementById('sidebarCreateWorkspaceWrap');
  if (createWsWrap) createWsWrap.hidden = teamPortal;
  syncConnectionStatus(hasWs, canManage);
  void refreshAttendance();
  void refreshPaymentClaims();
  for (const item of document.querySelectorAll('[data-nav-channel], [data-channel-admin]'))
    if (item instanceof HTMLElement) item.hidden = hasWs && !canManage;
  for (const item of document.querySelectorAll('[data-nav-tab]')) {
    if (!(item instanceof HTMLElement)) continue;
    const tab = item.dataset.navTab;
    if (!tab) continue;
    if (tab === 'overview') item.hidden = teamMember;
    if (tab === 'equipe') item.hidden = !teamNavAvailable();
    if (tab === 'plan') item.hidden = teamPortal || !hasWs || !currentUser.value?.canManageBilling;
    if (tab === 'agenda') item.hidden = hasWs && modules?.agenda !== true;
    if (tab === 'tracking') item.hidden = hasWs && !trackingEnabled;
    if (tab === 'crm') item.hidden = hasWs && !crmEnabled;
    if (tab === 'followup') item.hidden = !followupEnabled;
    if (['regras', 'ativacao', 'offers', 'workspace-settings'].includes(tab))
      item.hidden = hasWs && !canManage;
  }
  const activeTab = document.body.dataset.view;
  if (
    hasWs &&
    ((activeTab === 'tracking' && !trackingEnabled) ||
      (activeTab === 'crm' && !crmEnabled) ||
      (activeTab === 'followup' && !followupEnabled) ||
      (!canManage && activeTab === 'workspace-settings'))
  )
    selectNavigationTab('chat');
  if (
    hasWs &&
    activeTab === 'agenda/profissionais' &&
    (!canManage || modules?.agenda !== true || solo)
  ) {
    selectNavigationTab('agenda');
  }
  chatHooks.refresh();
  for (const item of document.querySelectorAll('[data-manage-workspace],[data-whatsapp-only]')) {
    const hideForSolo = solo && item.hasAttribute('data-team-only');
    item.classList.toggle(
      'hidden',
      hideForSolo ||
        !canManage ||
        (item.hasAttribute('data-whatsapp-only') && document.body.dataset.channel === 'instagram'),
    );
  }
  for (const item of document.querySelectorAll('[data-team-only]')) {
    if (item instanceof HTMLElement) item.hidden = solo;
    if (solo) item.classList.add('hidden');
    else if (!item.hasAttribute('data-manage-workspace')) item.classList.remove('hidden');
  }
  syncSettingsWarningBadge();
  syncAdaptiveTeamCopy();
}
