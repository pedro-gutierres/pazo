import {
  attendanceSettingsRoutes,
  type AttendanceSettings,
} from '../../attendance/profiles/attendance-settings-contract';
import { showToast } from '../core/feedback';
import { callApi } from '../core/api-client';
import { refreshAttendanceControls } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import type { AttendancePreferencesView } from './attendance-preferences-form';

const fallbackError = 'Não consegui acessar as preferências. Tente novamente.';
let current: { workspace: string; view: AttendancePreferencesView } | undefined;
let request = 0;

export function attendancePreferencesView() {
  return current?.workspace === ruleWorkspace() ? current.view : undefined;
}

export async function loadAttendancePreferences() {
  const workspace = ruleWorkspace();
  const revision = ++request;
  try {
    const { settings } = await callApi(attendanceSettingsRoutes.read, {
      workspaceSlug: workspace,
      fallbackError,
    });
    if (revision !== request || workspace !== ruleWorkspace()) return;
    if (attendancePreferencesView()?.dirty) return;
    current = { workspace, view: { settings, error: '', dirty: false, saving: false } };
    refreshAttendanceControls();
  } catch {
    if (revision === request && workspace === ruleWorkspace())
      showToast(
        'Não consegui carregar as preferências. Reabra a página para tentar novamente.',
        'rose',
      );
  }
}

export function changeAttendancePreferences(settings: AttendanceSettings) {
  const view = attendancePreferencesView();
  if (!view) return;
  Object.assign(view, { settings, dirty: true, error: '' });
  refreshAttendanceControls();
}

export async function saveAttendancePreferences() {
  const view = attendancePreferencesView();
  if (!view || view.saving || !view.dirty) return;
  view.saving = true;
  refreshAttendanceControls();
  try {
    const { settings } = await callApi(attendanceSettingsRoutes.save, {
      workspaceSlug: ruleWorkspace(),
      body: view.settings,
      fallbackError,
    });
    if (attendancePreferencesView() !== view) return;
    Object.assign(view, { settings, dirty: false, error: '' });
    showToast('Preferências atualizadas.', 'emerald');
  } catch (error) {
    if (attendancePreferencesView() === view)
      view.error = error instanceof Error ? error.message : 'Não consegui salvar as preferências.';
  } finally {
    view.saving = false;
    if (attendancePreferencesView() === view) refreshAttendanceControls();
  }
}
