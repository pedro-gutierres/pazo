import { apiJson } from '../core/fetch';
import { showToast } from '../core/feedback';
import { activeAttendanceContext, currentAccess } from '../core/state';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { ruleWorkspace } from '../rules/rules-api';
import { loadAttendanceOffers } from './attendance-offers';
import { saveWithImpact } from './attendance-confirmation';
import type { BehaviorOverridesPatch } from '../../attendance/attendance-profile-contract';

export interface AttendanceProfileView {
  id: string;
  name: string;
  isDefault: boolean;
  revision: number;
  overrides: {
    tone?: string;
    emoji_style?: string;
    response_delay_seconds?: number;
    custom_instructions?: string;
    voice_replies?: boolean;
    split_messages?: boolean;
  };
  validOfferIds: string[];
  allowCatalogActions: boolean;
  ruleId: string | null;
  ready: boolean;
  boundAccounts: Array<{
    channelAccountId: number;
    channel: 'whatsapp' | 'instagram';
    label: string;
    aiEnabled: boolean;
    status: string;
    connectionVersion: number;
    aiVersion: number;
    bindingRevision: number | null;
  }>;
  reach: {
    connectedCount: number;
    enabledCount: number;
  };
}

export interface AttendanceConnectionItem {
  id: number;
  channel: 'whatsapp' | 'instagram';
  label: string;
  status: 'connected' | 'disconnected' | 'error';
  healthStatus: string;
  connectionVersion: number;
  aiEnabled: boolean;
  aiVersion: number;
  attendanceId: string | null;
  bindingRevision?: number | null;
}

export interface AttendanceProfilesState {
  loaded: boolean;
  busy: boolean;
  canCreateExtra: boolean;
  activeId: string;
  profiles: AttendanceProfileView[];
  connections?: AttendanceConnectionItem[];
  error: string;
}

const SINGLE_PROFILE_VERTICALS = new Set(['orders', 'quotes']);

let loadedWorkspace = '';
let loadSeq = 0;
let activeProfileId = 'default';
let cachedProfiles: AttendanceProfileView[] = [];
let cachedConnections: AttendanceConnectionItem[] = [];
let isLoaded = false;
let isBusy = false;
let lastError = '';

export function currentAttendanceProfileId(): string {
  return activeProfileId;
}

function syncAttendanceContext() {
  const active = cachedProfiles.find((p) => p.id === activeProfileId);
  activeAttendanceContext.value =
    isLoaded && loadedWorkspace
      ? {
          workspace: loadedWorkspace,
          profileId: activeProfileId,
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
  lastError = '';
  try {
    const [data, connData] = await Promise.all([
      apiJson<{ profiles?: AttendanceProfileView[] }>(
        '/api/attendance/profiles',
        { headers: { 'X-Workspace-Slug': workspace } },
        'Não foi possível carregar os atendimentos.',
      ),
      apiJson<{ connections?: AttendanceConnectionItem[] }>('/api/connections', {
        headers: { 'X-Workspace-Slug': workspace },
      }).catch(() => ({ connections: [] as AttendanceConnectionItem[] })),
    ]);
    if (seq !== loadSeq || workspace !== ruleWorkspace()) return;
    loadedWorkspace = workspace;
    cachedProfiles = data.profiles ?? [];
    cachedConnections = connData.connections ?? [];
    isLoaded = true;
    const requested = preferredId ?? activeProfileId;
    if (cachedProfiles.some((p) => p.id === requested)) {
      activeProfileId = requested;
    } else {
      activeProfileId = cachedProfiles.find((p) => p.isDefault)?.id ?? 'default';
    }
    syncAttendanceContext();
  } catch (err) {
    if (seq !== loadSeq || workspace !== ruleWorkspace()) return;
    loadedWorkspace = workspace;
    lastError = err instanceof Error ? err.message : 'Não foi possível carregar os atendimentos.';
  }
  refreshAttendanceControls();
}

export async function selectAttendanceProfile(profileId: string) {
  if (profileId === activeProfileId) return;
  if (!cachedProfiles.some((p) => p.id === profileId)) return;
  activeProfileId = profileId;
  syncAttendanceContext();
  refreshAttendanceControls();
  await loadAttendanceOffers(profileId);
}

export async function createAttendanceProfileAction(input: {
  name: string;
  copyFromId?: string;
}): Promise<boolean> {
  const workspace = ruleWorkspace();
  if (isBusy) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    const data = await apiJson<{ profile: AttendanceProfileView }>(
      '/api/attendance/profiles',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
        body: JSON.stringify({
          name: input.name.trim(),
          requestId: crypto.randomUUID(),
          ...(input.copyFromId ? { copyFromId: input.copyFromId } : {}),
        }),
      },
      'Não foi possível criar o atendimento.',
    );
    await loadAttendanceProfiles(data.profile.id);
    await loadAttendanceOffers(data.profile.id);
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
    await apiJson<{ profile: AttendanceProfileView }>(
      `/api/attendance/profiles/${encodeURIComponent(profileId)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
        body: JSON.stringify({
          expectedRevision: profile.revision,
          name: name.trim(),
        }),
      },
      'Não foi possível renomear o atendimento.',
    );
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
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    await apiJson<{ archived: boolean }>(
      `/api/attendance/profiles/${encodeURIComponent(profileId)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
        body: JSON.stringify({
          expectedRevision: profile.revision,
          archive: true,
        }),
      },
      'Não foi possível arquivar o atendimento.',
    );
    await loadAttendanceProfiles('default');
    await loadAttendanceOffers('default');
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
    await apiJson<{ profile: AttendanceProfileView }>(
      `/api/attendance/profiles/${encodeURIComponent(profileId)}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
        body: JSON.stringify({
          expectedRevision: profile.revision,
          overrides,
        }),
      },
      'Não foi possível salvar as preferências deste atendimento.',
    );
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
        apiJson<{ binding: unknown }>(
          `/api/attendance/bindings/${input.channelAccountId}`,
          {
            method: 'PUT',
            headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
            body: JSON.stringify({
              attendanceId: input.attendanceId,
              expectedBindingRevision: input.expectedBindingRevision,
              expectedConnectionVersion: input.expectedConnectionVersion,
              ...(impactId ? { impactId } : {}),
            }),
          },
          'Não foi possível trocar o atendimento desta conexão.',
        ),
    );
    if (!result) return false;
    await Promise.all([loadAttendanceProfiles(input.attendanceId), loadOnboarding()]);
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

export async function toggleConnectionAiAction(item: AttendanceConnectionItem): Promise<boolean> {
  const workspace = ruleWorkspace();
  if (isBusy) return false;
  isBusy = true;
  lastError = '';
  refreshAttendanceControls();
  try {
    const nextEnabled = !item.aiEnabled;
    let reviewId: string | undefined;
    if (nextEnabled) {
      const review = await apiJson<{ reviewId?: string; canEnable?: boolean; blockers?: string[] }>(
        `/api/workspace/operational?channelAccountId=${item.id}`,
        { headers: { 'X-Workspace-Slug': workspace } },
        'Não foi possível revisar esta conexão.',
      );
      if (!review.reviewId) {
        throw new Error(review.blockers?.[0] || 'Revise as pendências antes de ligar a IA.');
      }
      reviewId = review.reviewId;
    }
    await apiJson(
      '/api/workspace/operational',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Workspace-Slug': workspace },
        body: JSON.stringify({
          channelAccountId: item.id,
          enabled: nextEnabled,
          expectedConnectionVersion: item.connectionVersion,
          expectedAiVersion: item.aiVersion,
          ...(reviewId ? { reviewId } : {}),
        }),
      },
      nextEnabled ? 'Não foi possível ligar a IA.' : 'Não foi possível pausar a IA.',
    );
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
  onToggleConnectionAi: (item: AttendanceConnectionItem) => toggleConnectionAiAction(item),
};
