import { workspaceSettingsMissing } from '../../account/business-rules-contract';
import { blockingIssues } from '../../shared/readiness-contract';
import { chatHooks } from './chat-hooks';
import { isWorkspaceSelected, followupAvailable } from './workspaces';
import {
  currentUser,
  currentConfig,
  currentAccess,
  teamStructure,
  syncTeamStructure,
  sidebarSettingsWarning,
  sidebarVisibility,
  viewOnly,
} from './state';
import { selectNavigationTab } from './router';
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
    const access = currentAccess.value;
    if (Array.isArray(access?.issues)) {
      const settingsBlockers = blockingIssues(access.issues).filter(
        (issue) => issue.target.tab === 'workspace-settings',
      );
      if (settingsBlockers.length === 0) {
        missing = [];
      } else if (Array.isArray(access.settings_missing) && access.settings_missing.length) {
        missing = access.settings_missing;
      } else {
        missing = ['dados obrigatórios'];
      }
    } else if (Array.isArray(access?.settings_missing)) {
      missing = access.settings_missing;
    } else if (currentConfig.value) {
      missing = workspaceSettingsMissing(currentConfig.value);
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
  const canManage = hasWs && currentUser.value?.canManageWorkspace === true;
  const modules = currentAccess.value?.modules;
  const trackingEnabled = canManage && modules?.tracking === true;
  const crmEnabled = modules?.crm === true;
  const followupEnabled = hasWs && followupAvailable();
  connectionCheckFailed.value = false;
  void refreshAttendance();
  void refreshPaymentClaims();

  const hiddenTabs = new Set<string>();
  if (hasWs && modules?.agenda !== true) hiddenTabs.add('agenda');
  if (hasWs && !trackingEnabled) hiddenTabs.add('tracking');
  if (hasWs && !crmEnabled) hiddenTabs.add('crm');
  if (!followupEnabled) hiddenTabs.add('followup');
  if (hasWs && !canManage) {
    for (const tab of [
      'atendimento',
      'servicos',
      'produtos',
      'cardapio',
      'conexoes',
      'pessoas',
      'workspace-settings',
    ])
      hiddenTabs.add(tab);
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
    selectNavigationTab(viewOnly.value ? 'inicio' : 'conversas', { replace: true });
  if (hasWs && activeTab === 'pessoas' && !canManage) {
    selectNavigationTab(viewOnly.value ? 'inicio' : 'conversas', { replace: true });
  }
  chatHooks.refresh();
  syncSettingsWarningBadge();
}
