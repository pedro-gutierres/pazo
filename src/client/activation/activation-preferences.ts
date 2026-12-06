import type { AttendanceSettings } from '../../attendance/attendance-settings-contract';
import { showToast } from '../core/feedback';
import { apiJson } from '../core/fetch';
import { refreshAttendanceControls } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import type { ActivationPreferencesView } from './activation-preferences-form';

const endpoint = '/api/attendance/settings';
let current: { workspace: string; view: ActivationPreferencesView } | undefined;
let request = 0;

export function activationPreferencesView() {
  return current?.workspace === ruleWorkspace() ? current.view : undefined;
}

function send(workspace: string, settings?: AttendanceSettings) {
  return apiJson<{ settings: AttendanceSettings }>(
    endpoint,
    {
      headers: { 'X-Workspace-Slug': workspace, 'content-type': 'application/json' },
      ...(settings ? { method: 'PUT', body: JSON.stringify(settings) } : {}),
    },
    'Não consegui acessar as preferências. Tente novamente.',
  );
}

export async function loadActivationPreferences() {
  const workspace = ruleWorkspace();
  const revision = ++request;
  try {
    const { settings } = await send(workspace);
    if (revision !== request || workspace !== ruleWorkspace()) return;
    if (activationPreferencesView()?.dirty) return;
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

export function changeActivationPreferences(settings: AttendanceSettings) {
  const view = activationPreferencesView();
  if (!view) return;
  Object.assign(view, { settings, dirty: true, error: '' });
  refreshAttendanceControls();
}

export async function saveActivationPreferences() {
  const view = activationPreferencesView();
  if (!view || view.saving || !view.dirty) return;
  view.saving = true;
  refreshAttendanceControls();
  try {
    const { settings } = await send(ruleWorkspace(), view.settings);
    if (activationPreferencesView() !== view) return;
    Object.assign(view, { settings, dirty: false, error: '' });
    showToast('Preferências atualizadas.', 'emerald');
  } catch (error) {
    if (activationPreferencesView() === view)
      view.error = error instanceof Error ? error.message : 'Não consegui salvar as preferências.';
  } finally {
    view.saving = false;
    if (activationPreferencesView() === view) refreshAttendanceControls();
  }
}
