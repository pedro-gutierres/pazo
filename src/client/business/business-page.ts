import { dashboardMounts } from '../dashboard/mounts';
import { agendaHooks } from '../core/agenda-hooks';
import { dashboardContext } from '../core/context';
import { businessConfigRoutes } from '../../account/business-profile-contract';
import { overviewRoutes } from '../../app/workspace/overview-contract';
import { accountPath } from '../../shared/dashboard-navigation';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { workspaceRoutes } from '../../account/workspace-contract';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import { registerPendingEdit } from '../core/pending-edits';
import { selectNavigationTab } from '../core/router';
import { currentAccess, currentConfig, currentUser } from '../core/state';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { showToast } from '../core/feedback';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { h } from 'preact';
import type { PresetId } from '../../shared/business-presets';
import type { BotConfig } from '../../shared/types';
import type { GrowthAddonId, VerticalId } from '../../shared/vertical-contract';
import { mountScreen } from '../components';
import {
  type BusinessDraft,
  type BusinessMeta,
  businessPayload,
  draftFromConfig,
  draftMissing,
  joinPt,
} from './business-draft';
import { BusinessSettingsScreen } from './business-screen';
import { deliveryProps, onDeliveryChange } from './business-delivery';
import { onReceiptsChange, receiptsProps } from './business-receipts';
import { updateCrucialTrainingLockUI } from './business-readiness';
import { reportError } from '../core/report';

// Página Configurações: o rascunho vive aqui, a tela (business-screen.tsx) só desenha.
const root = dashboardMounts.businessSettingsRoot;
let meta: BusinessMeta = { panelName: '' };
let config: BotConfig | null = null;
let profileRevision: string | undefined;
let draft: BusinessDraft | null = null;
/** A pessoa mexeu no formulário: dados que chegam depois não sobrescrevem o que ela digitou. */
let dirty = false;
let saving = false;
let conflict = false;
let toolsBusy = false;
let error = '';

function draw() {
  if (!root || !draft) return;
  const access = currentAccess.value;
  const effectiveMeta: BusinessMeta = {
    ...meta,
    vertical: meta.vertical ?? access?.vertical,
    presetId: meta.presetId ?? access?.preset_id ?? null,
    nicheTemplate:
      meta.nicheTemplate !== undefined ? meta.nicheTemplate : (access?.niche_template ?? null),
    addons: meta.addons ?? access?.addons ?? [],
  };
  mountScreen(
    root,
    h(BusinessSettingsScreen, {
      state: {
        draft,
        meta: effectiveMeta,
        dirty,
        saving,
        conflict,
        toolsBusy,
        error,
        delivery: deliveryProps(),
        receipts: receiptsProps(),
      },
      actions: {
        onChange: (patch) => {
          draft = { ...draft!, ...patch };
          dirty = true;
          error = '';
          draw();
        },
        onSave: (focus) => void saveBusinessConfig(focus),
        onReload: () => void loadBusinessConfig(),
        onToggleAddon: (addon, enabled) => void toggleWorkspaceAddon(addon, enabled),
        onOpenAttendance: () => selectNavigationTab('atendimento'),
        onOpenConnections: () => selectNavigationTab('conexoes'),
        onArchive: currentUser.value?.canManageBilling
          ? () => void archiveBusiness(effectiveMeta.panelName)
          : undefined,
      },
    }),
  );
}

async function archiveBusiness(name: string) {
  const slug = dashboardContext.workspaceSlug;
  if (!slug || toolsBusy) return;
  await runConfirmedAction(
    {
      title: `Arquivar ${name || 'este negócio'}?`,
      message:
        'Ele para de atender e sai da sua lista. Conversas e configurações ficam guardadas, e você pode trazer de volta em Meus negócios.',
      action: 'Arquivar',
    },
    async () => {
      toolsBusy = true;
      draw();
      try {
        await callApi(overviewRoutes.archive, {
          params: { slug },
          fallbackError: 'Não deu para arquivar agora. Tente de novo.',
        });
        dirty = false;
        location.assign(accountPath(dashboardContext.userSlug));
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Não deu para arquivar agora. Tente de novo.',
          'rose',
        );
      } finally {
        toolsBusy = false;
        draw();
      }
    },
  );
}

async function toggleWorkspaceAddon(addon: GrowthAddonId, enabled: boolean) {
  if (toolsBusy) return;
  const base = meta.addons ?? currentAccess.value?.addons ?? [];
  const nextAddons = enabled
    ? Array.from(new Set([...base, addon]))
    : base.filter((item) => item !== addon);
  toolsBusy = true;
  draw();
  try {
    await callApi(workspaceRoutes.update, {
      body: { addons: nextAddons },
      fallbackError: 'Não consegui atualizar a ferramenta agora.',
    });
    meta = { ...meta, addons: nextAddons };
    await loadOnboarding();
    showToast(enabled ? 'Ferramenta ligada no menu.' : 'Ferramenta desligada.', 'emerald');
  } catch (err) {
    showToast(
      err instanceof Error ? err.message : 'Não consegui atualizar a ferramenta agora.',
      'rose',
    );
  } finally {
    toolsBusy = false;
    draw();
  }
}

function rebuild() {
  if (dirty && draft) {
    // Mantém o que foi digitado; só atualiza o que vem do negócio e ainda está vazio.
    if (!draft.panelName) draft = { ...draft, panelName: meta.panelName };
  } else draft = draftFromConfig(config, meta);
  draw();
}

export async function loadBusinessConfig() {
  try {
    const saved = await callApi(businessConfigRoutes.read);
    config = saved.config;
    profileRevision = saved.profileRevision;
    currentConfig.value = saved.config;
    dirty = false;
    conflict = false;
    error = '';
    rebuild();
    updateCrucialTrainingLockUI();
  } catch (err) {
    reportError('Erro ao carregar configurações do negócio:', err);
  }
}

/** Chamado por `business/settings-page.ts` com os dados do negócio que não estão no `business_profile`. */
export function setBusinessWorkspaceMeta(next: {
  name?: string;
  presetId?: PresetId | null;
  services?: boolean;
  vertical?: VerticalId;
  nicheTemplate?: string | null;
  addons?: GrowthAddonId[];
}) {
  meta = {
    panelName: next.name ?? meta.panelName,
    presetId: next.presetId !== undefined ? next.presetId : meta.presetId,
    services: next.services ?? meta.services,
    vertical: next.vertical ?? meta.vertical,
    nicheTemplate: next.nicheTemplate !== undefined ? next.nicheTemplate : meta.nicheTemplate,
    addons: next.addons ?? meta.addons,
  };
  if (config) rebuild();
}

export async function saveBusinessConfig(focusField?: (id: string) => void): Promise<boolean> {
  if (!draft || saving) return false;
  const missing = draftMissing(draft);
  const firstMissing = missing[0];
  if (firstMissing) {
    error = `Para salvar, falta informar ${joinPt(missing.map((item) => item.label))}.`;
    draw();
    focusField?.(firstMissing.field);
    return false;
  }
  const sent = draft;
  saving = true;
  conflict = false;
  error = '';
  draw();
  try {
    const saved = await callApi(businessConfigRoutes.update, {
      body: {
        ...businessPayload(sent),
        ...(profileRevision ? { expectedRevision: profileRevision } : {}),
      },
      fallbackError: 'Não foi possível salvar as configurações.',
    });
    config = saved.config;
    profileRevision = saved.profileRevision ?? profileRevision;
    currentConfig.value = saved.config;
    // A resposta do nicho pode ter feito o negócio crescer (salão que passa a vender produtos).
    meta = { ...meta, panelName: sent.panelName.trim() || meta.panelName, presetId: undefined };
    // Volta a ler o salvo, a não ser que a pessoa tenha mexido enquanto salvava.
    if (draft === sent) {
      dirty = false;
      draft = draftFromConfig(config, meta);
    }
  } catch (err) {
    conflict = err instanceof ApiError && err.status === 409;
    error = err instanceof Error ? err.message : 'Não foi possível salvar as configurações.';
    return false;
  } finally {
    saving = false;
    draw();
  }
  showToast('Tudo pronto por aqui.', 'emerald');
  // O resto do painel (menu, alertas, Agenda) se atualiza depois; uma falha aqui não desfaz o salvo.
  try {
    await loadOnboarding();
    await loadSidebarWorkspaces();
    await agendaHooks.loadProfessionals();
    updateCrucialTrainingLockUI();
  } catch (err) {
    reportError('Erro ao atualizar o painel depois de salvar as configurações:', err);
  }
  return true;
}

onReceiptsChange(draw);
onDeliveryChange(draw);

registerPendingEdit({
  id: 'business-settings',
  screenKey: 'workspace-settings',
  sectionLabel: 'Configurações do negócio',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  workspaceName: () => meta.panelName || draft?.panelName || undefined,
  isDirty: () => dirty,
  isSaving: () => saving,
  canSave: () => Boolean(draft && draftMissing(draft).length === 0),
  save: () => saveBusinessConfig(),
  discard: () => {
    dirty = false;
    error = '';
    draft = draftFromConfig(config, meta);
    draw();
  },
});
