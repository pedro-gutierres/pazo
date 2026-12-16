import { attendanceActivationRoutes } from '../../attendance/profiles/activation-contract';
import { callApi } from '../core/api-client';
import { showToast } from '../core/feedback';
import { confirmPendingEdits } from '../core/pending-edits';
import { confirmAction } from '../ui/confirmation-ui';
import { refreshAttendanceSimulation } from '../simulation/simulation-hooks';
import { connectionRoutes, type ManagedConnection } from '../../channels/core/connection-contract';
import { activeAttendanceContext, currentAccess } from '../core/state';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import { loadAttendanceOffers } from './attendance-offers';
import { saveWithImpact } from './attendance-confirmation';
import {
  attendanceProfileRoutes,
  type AttendanceProfileSummary,
  type BehaviorOverridesPatch,
} from '../../attendance/profiles/attendance-profile-contract';

export interface AttendanceProfilesState {
  loaded: boolean;
  busy: boolean;
  canCreateExtra: boolean;
  activeId: string;
  profiles: AttendanceProfileSummary[];
  connections?: ManagedConnection[];
  error: string;
}

const SINGLE_PROFILE_VERTICALS = new Set(['orders', 'quotes']);

let loadedWorkspace = '';
let loadSeq = 0;
let activeProfileId = 'default';
let cachedProfiles: AttendanceProfileSummary[] = [];
let cachedConnections: ManagedConnection[] = [];
let isLoaded = false;
let isBusy = false;
let lastError = '';

export function currentAttendanceProfileId(): string {
  return activeProfileId;
}

function syncAttendanceContext() {
  const active = cachedProfiles.find((p) => p.id === activeProfileId);
  activeAttendanceContext.value =
    isLoaded && loadedWorkspace && active
      ? {
          workspace: loadedWorkspace,
          profileId: activeProfileId,
          profileRevision: active.revision,
          profileName: active.name,
          ready: active.ready,
          selectionRevision:
            activeAttendanceContext.value?.profileId === active.id &&
            activeAttendanceContext.value.workspace === loadedWorkspace
              ? activeAttendanceContext.value.selectionRevision
              : undefined,
          boundAccounts: (active?.boundAccounts ?? []).map((b) => ({
            channel: b.channel,
            channelAccountId: b.channelAccountId,
          })),
        }
      : null;
}

export function attendanceProfilesView(): AttendanceProfilesState {
  const workspace = ruleWorkspace();
  const same = loadedWorkspace === workspace;
  const vertical = currentAccess.value?.vertical;
  return {
    loaded: same && isLoaded,
    busy: isBusy,
    canCreateExtra: !vertical || !SINGLE_PROFILE_VERTICALS.has(vertical),
    activeId: same ? activeProfileId : 'default',
    profiles: same ? cachedProfiles : [],
    connections: same ? cachedConnections : [],
    error: same ? lastError : '',
  };
}

export async function loadAttendanceProfiles(preferredId?: string) {
  const workspace = ruleWorkspace();
  const seq = ++loadSeq;
  const previousWorkspace = loadedWorkspace;
  lastError = '';
  try {
    const [data, connData] = await Promise.all([
      callApi(attendanceProfileRoutes.list, {
        workspaceSlug: workspace,
        fallbackError: 'Não foi possível carregar os atendimentos.',
      }),
      callApi(connectionRoutes.list, { workspaceSlug: workspace }),
    ]);
    if (seq !== loadSeq || workspace !== ruleWorkspace()) return;
    loadedWorkspace = workspace;
    cachedProfiles = data.profiles;
    cachedConnections = connData.connections;
    isLoaded = true;
    const previousProfile = activeProfileId;
    const requested =
      preferredId ?? (previousWorkspace === workspace ? previousProfile : 'default');
    if (cachedProfiles.some((p) => p.id === requested)) {
      activeProfileId = requested;
    } else {
      activeProfileId = cachedProfiles.find((p) => p.isDefault)?.id ?? 'default';
    }
    syncAttendanceContext();
    refreshAttendanceSimulation();
    if (previousWorkspace !== workspace || previousProfile !== activeProfileId || !preferredId) {
      await loadAttendanceOffers(activeProfileId);
    }
  } catch (err) {
    if (seq !== loadSeq || workspace !== ruleWorkspace()) return;
    if (loadedWorkspace !== workspace) {
      cachedProfiles = [];
      cachedConnections = [];
      isLoaded = false;
    }
    loadedWorkspace = workspace;
    syncAttendanceContext();
    lastError = err instanceof Error ? err.message : 'Não foi possível carregar os atendimentos.';
  }
  refreshAttendanceSimulation();
  refreshAttendanceControls();
}

export async function selectAttendanceProfile(profileId: string) {
  const workspace = ruleWorkspace();
  if (isBusy || profileId === activeProfileId) return;
  if (!(await confirmPendingEdits({ leavingTab: 'atendimento' }))) {
    refreshAttendanceControls();
    return;
  }
  if (isBusy || workspace !== ruleWorkspace() || loadedWorkspace !== workspace) return;
  if (!cachedProfiles.some((p) => p.id === profileId)) return;
  activeProfileId = profileId;
  syncAttendanceContext();
  refreshAttendanceSimulation();
  await loadAttendanceOffers(profileId);
  refreshAttendanceControls();
}

export async function createAttendanceProfileAction(input: {
  name: string;
  copyFromId?: string;
}): Promise<boolean> {
  const workspace = ruleWorkspace();
  if (isBusy || !(await confirmPendingEdits({ leavingTab: 'atendimento' }))) return false;
  if (isBusy || workspace !== ruleWorkspace()) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    const data = await callApi(attendanceProfileRoutes.create, {
      workspaceSlug: workspace,
      body: {
        name: input.name.trim(),
        requestId: crypto.randomUUID(),
        ...(input.copyFromId ? { copyFromId: input.copyFromId } : {}),
      },
      fallbackError: 'Não foi possível criar o atendimento.',
    });
    await loadAttendanceProfiles(data.profile.id);
    showToast('Novo atendimento criado.', 'emerald');
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Não foi possível criar o atendimento.';
    showToast(lastError, 'rose');
    return false;
  } finally {
    isBusy = false;
    refreshAttendanceControls();
  }
}

export async function renameAttendanceProfileAction(
  profileId: string,
  name: string,
): Promise<boolean> {
  const workspace = ruleWorkspace();
  const profile = cachedProfiles.find((p) => p.id === profileId);
  if (!profile || isBusy) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    await callApi(attendanceProfileRoutes.update, {
      params: { id: profileId },
      workspaceSlug: workspace,
      body: { expectedRevision: profile.revision, name: name.trim() },
      fallbackError: 'Não foi possível renomear o atendimento.',
    });
    await loadAttendanceProfiles(profileId);
    showToast('Nome atualizado.', 'emerald');
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Não foi possível renomear o atendimento.';
    showToast(lastError, 'rose');
    return false;
  } finally {
    isBusy = false;
    refreshAttendanceControls();
  }
}

export async function archiveAttendanceProfileAction(profileId: string): Promise<boolean> {
  const workspace = ruleWorkspace();
  const profile = cachedProfiles.find((p) => p.id === profileId);
  if (!profile || profile.isDefault || isBusy) return false;
  if (!(await confirmPendingEdits({ leavingTab: 'atendimento' }))) return false;
  if (isBusy || workspace !== ruleWorkspace()) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    await callApi(attendanceProfileRoutes.update, {
      params: { id: profileId },
      workspaceSlug: workspace,
      body: { expectedRevision: profile.revision, archive: true },
      fallbackError: 'Não foi possível arquivar o atendimento.',
    });
    await loadAttendanceProfiles('default');
    showToast('Atendimento arquivado.', 'emerald');
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Não foi possível arquivar o atendimento.';
    showToast(lastError, 'rose');
    return false;
  } finally {
    isBusy = false;
    refreshAttendanceControls();
  }
}

export async function saveProfileOverridesAction(
  profileId: string,
  overrides: BehaviorOverridesPatch,
): Promise<boolean> {
  const workspace = ruleWorkspace();
  const profile = cachedProfiles.find((p) => p.id === profileId);
  if (!profile || isBusy) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    await callApi(attendanceProfileRoutes.update, {
      params: { id: profileId },
      workspaceSlug: workspace,
      body: { expectedRevision: profile.revision, overrides },
      fallbackError: 'Não foi possível salvar as preferências deste atendimento.',
    });
    await loadAttendanceProfiles(profileId);
    showToast('Preferências deste atendimento atualizadas.', 'emerald');
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Não foi possível salvar as preferências.';
    showToast(lastError, 'rose');
    return false;
  } finally {
    isBusy = false;
    refreshAttendanceControls();
  }
}

export async function switchAccountBindingAction(input: {
  channelAccountId: number;
  attendanceId: string;
  expectedBindingRevision: number | null;
  expectedConnectionVersion: number;
}): Promise<boolean> {
  const workspace = ruleWorkspace();
  if (isBusy) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    const result = await saveWithImpact(
      () => ruleWorkspace() === workspace,
      (impactId) =>
        callApi(attendanceProfileRoutes.saveBinding, {
          params: { channelAccountId: String(input.channelAccountId) },
          workspaceSlug: workspace,
          body: {
            attendanceId: input.attendanceId,
            expectedBindingRevision: input.expectedBindingRevision,
            expectedConnectionVersion: input.expectedConnectionVersion,
            ...(impactId ? { impactId } : {}),
          },
          fallbackError: 'Não foi possível trocar o atendimento desta conexão.',
        }),
    );
    if (!result) return false;
    await Promise.all([loadAttendanceProfiles(), loadOnboarding()]);
    showToast('Atendimento da conexão atualizado.', 'emerald');
    return true;
  } catch (err) {
    lastError =
      err instanceof Error ? err.message : 'Não foi possível trocar o atendimento desta conexão.';
    showToast(lastError, 'rose');
    return false;
  } finally {
    isBusy = false;
    refreshAttendanceControls();
  }
}

export async function toggleConnectionAiAction(item: ManagedConnection): Promise<boolean> {
  const workspace = ruleWorkspace();
  if (isBusy) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    const nextEnabled = !item.aiEnabled;
    let reviewId: string | undefined;
    if (nextEnabled) {
      const profile = cachedProfiles.find((entry) => entry.id === item.attendanceId);
      const snapshot = await callApi(attendanceActivationRoutes.review, {
        query: { channelAccountId: String(item.id) },
        workspaceSlug: workspace,
        fallbackError: 'Não foi possível revisar esta conexão.',
      });
      if (
        !profile ||
        !snapshot.review?.id ||
        snapshot.review.channel !== item.channel ||
        snapshot.review.channelAccountId !== item.id ||
        snapshot.channelAccountId !== item.id ||
        snapshot.connectionVersion !== item.connectionVersion ||
        snapshot.aiVersion !== item.aiVersion ||
        snapshot.profile?.id !== profile.id ||
        snapshot.profile.revision !== profile.revision
      )
        throw new Error('A conexão mudou. Atualize a página antes de ativar.');
      if (ruleWorkspace() !== workspace) return false;
      const confirmed = await confirmAction({
        title: 'Ativar IA nesta conexão?',
        message: 'A IA começará a responder às próximas mensagens reais de ' + snapshot.label + '.',
        action: 'Ativar IA',
      });
      if (!confirmed || ruleWorkspace() !== workspace) return false;
      reviewId = snapshot.review.id;
    }
    await callApi(attendanceActivationRoutes.toggle, {
      workspaceSlug: workspace,
      body: {
        channelAccountId: item.id,
        enabled: nextEnabled,
        expectedConnectionVersion: item.connectionVersion,
        expectedAiVersion: item.aiVersion,
        ...(reviewId ? { reviewId } : {}),
      },
      fallbackError: nextEnabled ? 'Não foi possível ligar a IA.' : 'Não foi possível pausar a IA.',
    });
    await Promise.all([loadAttendanceProfiles(), loadOnboarding()]);
    showToast(nextEnabled ? 'IA ligada nesta conexão.' : 'IA pausada nesta conexão.', 'emerald');
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Não foi possível atualizar a conexão.';
    showToast(lastError, 'rose');
    return false;
  } finally {
    isBusy = false;
    refreshAttendanceControls();
  }
}

export const attendanceProfileActions = {
  onSelectProfile: (profileId: string) => void selectAttendanceProfile(profileId),
  onCreateProfile: (input: { name: string; copyFromId?: string }) =>
    createAttendanceProfileAction(input),
  onRenameProfile: (profileId: string, name: string) =>
    renameAttendanceProfileAction(profileId, name),
  onArchiveProfile: (profileId: string) => archiveAttendanceProfileAction(profileId),
  onSaveProfileOverrides: (profileId: string, overrides: BehaviorOverridesPatch) =>
    saveProfileOverridesAction(profileId, overrides),
  onSwitchBinding: (input: {
    channelAccountId: number;
    attendanceId: string;
    expectedBindingRevision: number | null;
    expectedConnectionVersion: number;
  }) => switchAccountBindingAction(input),
  onToggleConnectionAi: (item: ManagedConnection) => toggleConnectionAiAction(item),
};
