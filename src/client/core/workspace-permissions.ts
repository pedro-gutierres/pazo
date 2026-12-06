import { workspaceSettingsMissing } from '../../account/business-rules-contract';
import { chatHooks } from './chat-hooks';
import { isWorkspaceSelected, followupAvailable } from './workspaces';
import {
  currentUser,
  currentConfig,
  currentAccess,
  usesBusinessAttendance,
  teamStructure,
  syncTeamStructure,
  sidebarSettingsWarning,
  sidebarVisibility,
} from './state';
import { isTeamMember, teamNavAvailable, selectNavigationTab } from './router';
import { connectionCheckFailed } from './header-state';
import { refreshAttendance } from '../agenda/attendance-panel';
import { refreshPaymentClaims } from '../crm/payment-claims-panel';

export function isSoloWorkspace(): boolean {
  return teamStructure.value === 'solo';
}

export function syncSettingsWarningBadge() {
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
  sidebarSettingsWarning.value =
    hasWs && canManage && missing.length
      ? 'Faltam informações em Configurações: ' + missing.join(', ')
      : '';
}

export function syncWorkspaceGatingUI() {
  syncTeamStructure();
  const hasWs = isWorkspaceSelected();
  const teamMember = isTeamMember();
  const canManage = hasWs && currentUser.value?.canManageWorkspace === true;
  const modules = currentAccess.value?.modules;
  const trackingEnabled = canManage && modules?.tracking === true;
  const crmEnabled = modules?.crm === true;
  const followupEnabled = hasWs && followupAvailable();
  const solo = hasWs && isSoloWorkspace();
  connectionCheckFailed.value = false;
  void refreshAttendance();
  void refreshPaymentClaims();

  const hiddenTabs = new Set<string>();
  if (teamMember) hiddenTabs.add('overview');
  if (usesBusinessAttendance()) hiddenTabs.add('regras');
  if (!teamNavAvailable()) hiddenTabs.add('equipe');
  if (hasWs && modules?.agenda !== true) hiddenTabs.add('agenda');
  if (hasWs && !trackingEnabled) hiddenTabs.add('tracking');
  if (hasWs && !crmEnabled) hiddenTabs.add('crm');
  if (!followupEnabled) hiddenTabs.add('followup');
  if (hasWs && !canManage) {
    for (const tab of ['regras', 'ativacao', 'offers', 'workspace-settings']) hiddenTabs.add(tab);
  }
  sidebarVisibility.value = { canManage: !hasWs || canManage, hiddenTabs };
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
  syncSettingsWarningBadge();
}
