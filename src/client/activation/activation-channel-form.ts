import { currentConfig } from '../core/state';
import { showToast } from '../core/feedback';
import { selectNavigationTab } from '../core/router';
import { loadOnboarding, refreshAttendanceControls } from '../onboarding/onboarding-page';
import { refreshAttendanceSimulation } from '../simulation/simulation-hooks';
import type { SupportedChannel } from '../../shared/types';
import { configApi } from '../business/config-api';
import { confirmRuleImpact, ruleWorkspace, rulesApi } from '../rules/rules-api';
import { ruleDescriptions, type ListedRule } from '../../rules/contract';
import type { ChannelFormView } from './activation-screen';
import type { ChannelAttendanceConfig } from '../core/client-types';

// Regra de cada canal em Ativação: o estado mora aqui e a tela é desenhada por
// `refreshAttendanceControls` (`onboarding/onboarding-page.ts`) a partir de `channelFormView`.
type ChannelForm = {
  loadedWorkspace: string;
  loadRevision: number;
  loaded: boolean;
  status: string;
  rules: ListedRule[];
  savedRule: string | null;
  selected: string;
  allowCatalog: boolean;
  savedAllowCatalog: boolean;
  /** `null` no Instagram, que não tem a opção de "digitando". */
  typing: boolean | null;
  savedTyping: boolean;
  saving: boolean;
};

const blankForm = (channel: SupportedChannel): ChannelForm => ({
  loadedWorkspace: '',
  loadRevision: 0,
  loaded: false,
  status: '',
  rules: [],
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

const pending = (form: ChannelForm) => form.loaded && (form.selected || null) !== form.savedRule;
const hasChanges = (form: ChannelForm) =>
  form.loaded &&
  (pending(form) ||
    form.allowCatalog !== form.savedAllowCatalog ||
    (form.typing !== null && form.typing !== form.savedTyping));

/** Redesenha a Ativação e o aviso do Simulador, que dependem da regra escolhida. */
function changed() {
  refreshAttendanceSimulation();
  refreshAttendanceControls();
}

/** O que a tela mostra do formulário de um canal. */
export function channelFormView(channel: SupportedChannel): ChannelFormView {
  const form = forms[channel];
  const selected = form.rules.find((rule) => rule.id === form.selected);
  const hint = selected
    ? ruleDescriptions[selected.objective_type].label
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
    typing: form.typing,
    canSave: !form.saving && hasChanges(form),
  };
}

/** "Em uso: …" com a regra salva no canal, ou vazio. */
export function savedRuleLabel(channel: SupportedChannel) {
  const form = forms[channel];
  const saved = form.loaded ? form.rules.find((rule) => rule.id === form.savedRule) : undefined;
  return saved
    ? 'Em uso: ' + saved.name + ' · ' + ruleDescriptions[saved.objective_type].label
    : '';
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
    if (ruleId) selectNavigationTab('regras', { ruleId, returnChannel: channel });
  },
};

function applySaved(form: ChannelForm, config: Record<string, unknown>) {
  form.savedRule = (config.rule_id as string | null) ?? null;
  form.savedAllowCatalog = config.allow_catalog_actions === true;
  if (form.typing !== null) form.typing = form.savedTyping = config.typing_indicator === true;
}

function storeConfig(channel: SupportedChannel, config: ChannelAttendanceConfig) {
  currentConfig.value = {
    business_name: '',
    ...currentConfig.value,
    channels: { ...currentConfig.value?.channels, [channel]: config },
  };
}

async function loadChannelConfig(channel: SupportedChannel, directory: Promise<ListedRule[]>) {
  const form = forms[channel];
  const workspace = ruleWorkspace();
  const revision = ++form.loadRevision;
  form.loaded = false;
  form.status = 'Carregando ativação…';
  changed();
  try {
    const [response, rules] = await Promise.all([configApi.channel(channel, workspace), directory]);
    const data = await response.json();
    if (revision !== form.loadRevision || workspace !== ruleWorkspace()) return;
    if (!response.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
    form.loadedWorkspace = workspace;
    storeConfig(channel, data.config);
    form.rules = rules;
    applySaved(form, data.config);
    form.allowCatalog = form.savedAllowCatalog;
    form.selected =
      form.savedRule && rules.some((rule) => rule.id === form.savedRule) ? form.savedRule : '';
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
  const patch = {
    ...(form.typing !== null && form.typing !== form.savedTyping
      ? { typing_indicator: form.typing }
      : {}),
    ...(pending(form) ? { rule_id: form.selected || null, previous_rule_id: form.savedRule } : {}),
    ...(form.allowCatalog !== form.savedAllowCatalog
      ? { allow_catalog_actions: form.allowCatalog }
      : {}),
  };
  form.saving = true;
  changed();
  try {
    let res = await configApi.saveChannel(channel, patch, workspace);
    let data = await res.json();
    if (!current()) return;
    if (data.code === 'RULE_CONFIRMATION') {
      if (!(await confirmRuleImpact(data)) || !current()) return;
      res = await configApi.saveChannel(
        channel,
        { ...patch, confirmation: data.confirmation },
        workspace,
      );
      data = await res.json();
    }
    if (!current()) return;
    if (!res.ok) throw new Error(data.error || 'Não foi possível salvar o vínculo.');
    storeConfig(channel, data.config);
    applySaved(form, data.config);
    await loadOnboarding();
    if (!current()) return;
    showToast('Configurações do canal salvas.', 'emerald');
  } catch (err) {
    if (current())
      showToast(err instanceof Error ? err.message : 'Não foi possível salvar o vínculo.', 'rose');
  } finally {
    form.saving = false;
    changed();
  }
}

export async function loadRuleChannels() {
  const directory = rulesApi.list(ruleWorkspace());
  await Promise.all([
    loadChannelConfig('whatsapp', directory),
    loadChannelConfig('instagram', directory),
  ]);
}

/** A lista de regras mudou em Regras: troca as opções sem perder a escolha ainda não salva. */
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
