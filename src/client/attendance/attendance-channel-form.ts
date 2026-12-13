import { apiJson } from '../core/fetch';
import { showToast } from '../core/feedback';
import { registerPendingEdit } from '../core/pending-edits';
import { selectNavigationTab } from '../core/router';
import { currentAccess } from '../core/state';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { refreshAttendanceSimulation } from '../simulation/simulation-hooks';
import type { WorkspaceAccess } from '../../account/workspace-contract';
import { firstOfferTab } from '../../shared/business-presets';
import type { SupportedChannel } from '../../shared/types';
import { configApi } from '../business/config-api';
import { ruleWorkspace, rulesApi } from '../rules/rules-api';
import { ruleDescriptions, type ListedRule } from '../../rules/contract';
import { saveWithImpact } from './attendance-confirmation';
import {
  ownOffersWords,
  type ReadinessAction,
  type ReadinessBlocker,
} from './attendance-readiness-rows';
import type { ChannelFormView } from './attendance-screen';

type ProfileEntry = {
  id: string;
  name: string;
  isDefault: boolean;
  revision: number;
  allowCatalogActions: boolean;
  ruleId: string | null;
};

type ChannelForm = {
  loadedWorkspace: string;
  loadRevision: number;
  loaded: boolean;
  sharedOffers: boolean;
  status: string;
  rules: ListedRule[];
  profileId: string;
  profileRevision: number;
  channelAccountId: number | null;
  configRevision: number | null;
  savedRule: string | null;
  selected: string;
  allowCatalog: boolean;
  savedAllowCatalog: boolean;
  /** `null` no Instagram ou quando ainda não há conta WhatsApp conectada. */
  typing: boolean | null;
  savedTyping: boolean;
  saving: boolean;
};

const blankForm = (channel: SupportedChannel): ChannelForm => ({
  loadedWorkspace: '',
  loadRevision: 0,
  loaded: false,
  sharedOffers: false,
  status: '',
  rules: [],
  profileId: 'default',
  profileRevision: 1,
  channelAccountId: null,
  configRevision: null,
  savedRule: null,
  selected: '',
  allowCatalog: false,
  savedAllowCatalog: false,
  typing: channel === 'whatsapp' ? false : null,
  savedTyping: false,
  saving: false,
});

const forms: Record<SupportedChannel, ChannelForm> = {
  whatsapp: blankForm('whatsapp'),
  instagram: blankForm('instagram'),
};

const pending = (form: ChannelForm) =>
  !form.sharedOffers && form.loaded && (form.selected || null) !== form.savedRule;
const hasChanges = (form: ChannelForm) =>
  form.loaded &&
  (pending(form) ||
    (!form.sharedOffers && form.allowCatalog !== form.savedAllowCatalog) ||
    (form.typing !== null && form.channelAccountId !== null && form.typing !== form.savedTyping));

function changed() {
  refreshAttendanceSimulation();
  refreshAttendanceControls();
}

export function channelFormView(channel: SupportedChannel): ChannelFormView {
  const form = forms[channel];
  const selected = form.rules.find((rule) => rule.id === form.selected);
  const hint = selected
    ? ruleDescriptions[selected.kind].label
    : form.rules.length
      ? 'Selecione uma regra para preparar o atendimento.'
      : '';
  return {
    status: form.loaded ? '' : form.status,
    loaded: form.loaded,
    rules: form.rules.map((rule) => ({ id: rule.id, name: rule.name })),
    selected: selected ? selected.id : '',
    hint: [hint, pending(form) ? 'Salve a seleção para aplicar a regra.' : '']
      .filter(Boolean)
      .join(' '),
    allowCatalog: form.allowCatalog,
    typing: form.channelAccountId !== null ? form.typing : null,
    canSave: !form.saving && hasChanges(form),
  };
}

export function savedRuleLabel(channel: SupportedChannel) {
  const form = forms[channel];
  const saved = form.loaded ? form.rules.find((rule) => rule.id === form.savedRule) : undefined;
  return saved ? 'Em uso: ' + saved.name + ' · ' + ruleDescriptions[saved.kind].label : '';
}

export function hasChannelRules(channel: SupportedChannel) {
  return forms[channel].rules.length > 0;
}

export function hasPendingRule(channel: SupportedChannel) {
  return pending(forms[channel]);
}

export const channelFormActions = {
  rule(channel: SupportedChannel, ruleId: string) {
    forms[channel].selected = ruleId;
    changed();
  },
  allowCatalog(channel: SupportedChannel, allow: boolean) {
    forms[channel].allowCatalog = allow;
    changed();
  },
  typing(enabled: boolean) {
    forms.whatsapp.typing = enabled;
    changed();
  },
  save: (channel: SupportedChannel) => void saveRuleBinding(channel),
  editRule(channel: SupportedChannel) {
    const ruleId = forms[channel].selected;
    if (ruleId) selectNavigationTab('atendimento', { ruleId, returnChannel: channel });
  },
};

async function loadProfilesList(workspace: string): Promise<ProfileEntry[]> {
  try {
    const data = await apiJson<{ profiles?: ProfileEntry[] }>(
      '/api/attendance/profiles',
      { headers: { 'X-Workspace-Slug': workspace } },
      'Não foi possível carregar os atendimentos.',
    );
    return data.profiles ?? [];
  } catch {
    return [];
  }
}

async function loadChannelConfig(
  channel: SupportedChannel,
  directory: Promise<ListedRule[]>,
  profilesPromise: Promise<ProfileEntry[]>,
  sharedOffers: boolean,
) {
  const form = forms[channel];
  const workspace = ruleWorkspace();
  const revision = ++form.loadRevision;
  form.loaded = false;
  form.sharedOffers = sharedOffers;
  form.status = 'Carregando atendimento…';
  changed();
  try {
    const conn = currentAccess.value?.channels?.[channel]?.connection;
    const channelAccountId = conn?.channelAccountId ?? null;
    const [rules, profiles, configData] = await Promise.all([
      directory,
      profilesPromise,
      channel === 'whatsapp' && channelAccountId !== null
        ? configApi.channel('whatsapp', workspace, channelAccountId).then(async (res) => {
            const data = (await res.json()) as {
              config?: { typing_indicator?: boolean; revision?: number | null };
              error?: string;
            };
            if (!res.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
            return data.config ?? null;
          })
        : Promise.resolve(null),
    ]);
    if (revision !== form.loadRevision || workspace !== ruleWorkspace()) return;
    const targetProfileId = conn?.attendanceId ?? 'default';
    const profile =
      profiles.find((p) => p.id === targetProfileId) ??
      profiles.find((p) => p.isDefault) ??
      profiles[0];
    form.loadedWorkspace = workspace;
    form.rules = rules;
    form.profileId = profile?.id ?? 'default';
    form.profileRevision = profile?.revision ?? 1;
    form.channelAccountId = channelAccountId;
    form.configRevision = configData?.revision ?? null;
    form.savedRule = profile?.ruleId ?? null;
    form.savedAllowCatalog = profile?.allowCatalogActions === true;
    form.allowCatalog = form.savedAllowCatalog;
    form.selected =
      form.savedRule && rules.some((rule) => rule.id === form.savedRule) ? form.savedRule : '';
    if (channel === 'whatsapp') {
      form.typing = form.savedTyping = configData?.typing_indicator === true;
    } else {
      form.typing = null;
      form.savedTyping = false;
    }
    form.loaded = true;
    form.status = '';
  } catch {
    if (revision !== form.loadRevision || workspace !== ruleWorkspace()) return;
    form.status =
      'Não foi possível carregar o vínculo deste canal. Reabra a página para tentar novamente.';
  }
  changed();
}

async function saveRuleBinding(channel: SupportedChannel) {
  const form = forms[channel];
  if (form.saving || !hasChanges(form)) return;
  const revision = form.loadRevision;
  const workspace = ruleWorkspace();
  const current = () => revision === form.loadRevision && workspace === ruleWorkspace();
  const ruleChanged =
    !form.sharedOffers && (pending(form) || form.allowCatalog !== form.savedAllowCatalog);
  const typingChanged =
    channel === 'whatsapp' &&
    form.channelAccountId !== null &&
    form.typing !== null &&
    form.typing !== form.savedTyping;

  form.saving = true;
  changed();
  try {
    if (ruleChanged) {
      const result = await saveWithImpact(current, (impactId) =>
        apiJson<{ profile?: ProfileEntry }>(
          `/api/attendance/profiles/${encodeURIComponent(form.profileId)}/rule`,
          {
            method: 'PUT',
            headers: {
              'content-type': 'application/json',
              'X-Workspace-Slug': workspace,
            },
            body: JSON.stringify({
              ruleId: form.selected || null,
              allowCatalogActions: form.allowCatalog,
              expectedRevision: form.profileRevision,
              ...(impactId ? { impactId } : {}),
            }),
          },
          'Não foi possível salvar o vínculo.',
        ),
      );
      if (!result || !current()) return;
      if (result.profile) {
        form.profileRevision = result.profile.revision;
        form.savedRule = result.profile.ruleId;
        form.savedAllowCatalog = result.profile.allowCatalogActions;
      } else {
        form.savedRule = form.selected || null;
        form.savedAllowCatalog = form.allowCatalog;
      }
    }

    if (typingChanged && form.channelAccountId !== null && form.typing !== null) {
      const res = await configApi.saveChannel(
        'whatsapp',
        {
          channelAccountId: form.channelAccountId,
          expectedRevision: form.configRevision,
          typing_indicator: form.typing,
        },
        workspace,
      );
      const data = (await res.json()) as {
        config?: { typing_indicator?: boolean; revision?: number | null };
        error?: string;
      };
      if (!current()) return;
      if (!res.ok) throw new Error(data.error || 'Não foi possível salvar o vínculo.');
      form.configRevision = data.config?.revision ?? form.configRevision;
      form.typing = form.savedTyping = data.config?.typing_indicator === true;
    }

    await loadOnboarding();
    if (!current()) return;
    showToast('Atendimento do canal atualizado.', 'emerald');
  } catch (err) {
    if (current())
      showToast(err instanceof Error ? err.message : 'Não foi possível salvar o vínculo.', 'rose');
  } finally {
    form.saving = false;
    changed();
  }
}

export async function loadRuleChannels(sharedOffers = false) {
  const workspace = ruleWorkspace();
  const directory = sharedOffers ? Promise.resolve([]) : rulesApi.list(workspace);
  const profilesPromise = sharedOffers ? Promise.resolve([]) : loadProfilesList(workspace);
  await Promise.all([
    loadChannelConfig('whatsapp', directory, profilesPromise, sharedOffers),
    loadChannelConfig('instagram', directory, profilesPromise, sharedOffers),
  ]);
}

export function refreshRuleOptions(rules: ListedRule[]) {
  let touched = false;
  for (const form of Object.values(forms)) {
    if (form.loadedWorkspace !== ruleWorkspace() || !form.loaded) continue;
    form.rules = rules;
    if (!rules.some((rule) => rule.id === form.selected)) form.selected = '';
    touched = true;
  }
  if (touched) changed();
}

export function readinessAction(
  blocker: Exclude<ReadinessBlocker, 'rule'>,
  channel: SupportedChannel,
  access: WorkspaceAccess | null,
): ReadinessAction {
  const focusRule = 'channelRule' + (channel === 'instagram' ? '-instagram' : '');
  const solo = access?.team_structure === 'solo';
  const actions: Record<typeof blocker, ReadinessAction> = {
    business_info: { label: 'Abrir Configurações', tab: 'workspace-settings', focus: 'wsStepTeam' },
    bookable_offer: {
      label: 'Cadastrar um serviço com duração',
      tab: 'servicos',
      focus: 'createService',
    },
    offer_catalog: {
      label: `Cadastrar ${ownOffersWords(access)?.plural ?? 'itens'}`,
      tab: firstOfferTab(access?.preset_id) ?? 'atendimento',
      focus: 'createProduct',
    },
    catalog_items: { label: 'Revisar os itens da regra', tab: 'atendimento', focus: focusRule },
    agenda_setup: { label: 'Escolher regra sem Agenda', tab: 'atendimento', focus: focusRule },
    agenda: solo
      ? {
          label: 'Configurar seus horários em Configurações',
          tab: 'workspace-settings',
          focus: 'cfgSoloName',
        }
      : {
          label: 'Configurar disponibilidade na Agenda',
          tab: 'agenda',
          focus: 'agendaProfessionalsLink',
        },
    closer_professional: solo
      ? {
          label: 'Configurar seus horários em Configurações',
          tab: 'workspace-settings',
          focus: 'cfgSoloName',
        }
      : { label: 'Revisar o profissional da regra', tab: 'atendimento', focus: focusRule },
    whatsapp_connection: {
      label: 'Conectar WhatsApp',
      tab: 'conexoes/whatsapp',
      focus: 'btnLaunchEmbeddedSignup',
    },
    instagram_connection: {
      label: 'Conectar Instagram',
      tab: 'conexoes/instagram',
      focus: 'settingsInstagramConnect',
    },
  };
  return actions[blocker];
}

registerPendingEdit({
  id: 'attendance-channels',
  screenKey: 'atendimento',
  sectionLabel: 'Atendimento dos canais',
  workspaceSlug: ruleWorkspace(),
  isDirty: () => hasChanges(forms.whatsapp) || hasChanges(forms.instagram),
  isSaving: () => forms.whatsapp.saving || forms.instagram.saving,
  canSave: () => false,
  save: async () => false,
  discard: () => {
    for (const form of Object.values(forms)) {
      form.selected = form.savedRule ?? '';
      form.allowCatalog = form.savedAllowCatalog;
      if (form.typing !== null) form.typing = form.savedTyping;
    }
    changed();
  },
});
