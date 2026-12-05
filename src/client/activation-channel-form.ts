import { currentConfig } from './core/state';
import { showToast } from './core/feedback';
import { selectNavigationTab } from './core/router';
import { loadOnboarding, refreshAttendanceControls } from './onboarding-page';
import { refreshAttendanceSimulation } from './simulation/simulation-hooks';
import { refresh as refreshControls } from './ui';
import type { SupportedChannel } from '../channels/core/channels';
import { configApi } from './config-api';
import { confirmRuleImpact, ruleWorkspace, rulesApi } from './rules-api';
import { ruleDescriptions, type ListedRule } from '../rules/contract';

function mountChannelForm(channel: SupportedChannel) {
  const field = (id: string) =>
    document.getElementById(id + (channel === 'instagram' ? '-instagram' : ''));
  const form = field('ruleBindingForm');
  if (!form) return null;
  let loadedWorkspace = '';
  let loadRevision = 0;

  let availableRules: ListedRule[] = [];
  let savedRule: string | null = null;
  const selector = field('channelRule') as unknown as HTMLSelectElement;
  const catalogActions = field('allowCatalogActions') as unknown as HTMLInputElement;
  const typing = field('whatsAppTypingIndicator') as HTMLInputElement | null;
  let savedTyping = false;
  let savedCatalogActions = false;
  let saving = false;
  const pending = () => !form.hidden && (selector.value || null) !== savedRule;
  const hasChanges = () =>
    !form.hidden &&
    (pending() ||
      catalogActions.checked !== savedCatalogActions ||
      (typing && typing.checked !== savedTyping));

  function renderRuleHint() {
    const selected = availableRules.find((rule) => rule.id === selector?.value);
    const saved = availableRules.find((rule) => rule.id === savedRule);
    const savedLabel = document.getElementById(channel + 'SavedRule');
    if (savedLabel) {
      savedLabel.textContent = saved
        ? 'Em uso: ' + saved.name + ' · ' + ruleDescriptions[saved.objective_type].label
        : '';
      savedLabel.hidden = !saved;
    }
    const changed = pending();
    field('saveRuleBinding').disabled = saving || !hasChanges();
    refreshAttendanceSimulation();
    refreshAttendanceControls();
    const message = field('ruleBindingHint');
    if (message) {
      const hint = selected
        ? ruleDescriptions[selected.objective_type].label
        : availableRules.length
          ? 'Selecione uma regra para preparar o atendimento.'
          : '';
      message.textContent = [hint, changed ? 'Salve a seleção para aplicar a regra.' : '']
        .filter(Boolean)
        .join(' ');
      message.hidden = !message.textContent;
    }
    const edit = form.querySelector('[data-edit-linked-rule]') as unknown as HTMLButtonElement;
    if (edit) {
      edit.hidden = !selected;
      edit.classList.toggle('hidden', !selected);
    }
  }

  function renderOptions(value: string | null) {
    if (!selector) return;
    selector.replaceChildren();
    for (const rule of [{ id: '', name: 'Sem regra selecionada' }, ...availableRules]) {
      const option = document.createElement('option');
      option.value = rule.id;
      option.textContent = rule.name;
      selector.append(option);
    }
    selector.value = value && availableRules.some((rule) => rule.id === value) ? value : '';
    renderRuleHint();
  }

  selector?.addEventListener('change', renderRuleHint);
  catalogActions.addEventListener('change', renderRuleHint);
  typing?.addEventListener('change', renderRuleHint);

  async function loadChannelConfig(directory: Promise<ListedRule[]>) {
    const workspace = ruleWorkspace();
    const revision = ++loadRevision;
    const button = field('saveRuleBinding');
    const status = field('ruleBindingStatus');
    const form = field('ruleBindingForm');
    button.disabled = true;
    form.hidden = true;
    status.hidden = false;
    status.textContent = 'Carregando ativação…';
    try {
      const [response, rules] = await Promise.all([
        configApi.channel(channel, workspace),
        directory,
      ]);
      const data = await response.json();
      if (revision !== loadRevision || workspace !== ruleWorkspace()) return;
      if (!response.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
      loadedWorkspace = workspace;
      currentConfig.value = {
        ...currentConfig.value,
        channels: { ...currentConfig.value?.channels, [channel]: data.config },
      };
      availableRules = rules;
      savedRule = data.config.rule_id ?? null;
      savedCatalogActions = catalogActions.checked = data.config.allow_catalog_actions === true;
      if (typing) savedTyping = typing.checked = data.config.typing_indicator === true;
      form.hidden = false;
      renderOptions(savedRule);
      status.hidden = true;
    } catch {
      if (revision !== loadRevision || workspace !== ruleWorkspace()) return;
      status.textContent =
        'Não foi possível carregar o vínculo deste canal. Reabra a página para tentar novamente.';
    }
  }

  async function saveRuleBinding() {
    const button = field('saveRuleBinding');
    if (button.disabled || !hasChanges()) return;
    const revision = loadRevision;
    const workspace = ruleWorkspace();
    const current = () => revision === loadRevision && workspace === ruleWorkspace();
    const patch = {
      ...(typing && typing.checked !== savedTyping ? { typing_indicator: typing.checked } : {}),
      ...(pending() ? { rule_id: selector.value || null, previous_rule_id: savedRule } : {}),
      ...(catalogActions.checked !== savedCatalogActions
        ? { allow_catalog_actions: catalogActions.checked }
        : {}),
    };
    saving = true;
    button.disabled = true;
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
      currentConfig.value = {
        ...currentConfig.value,
        channels: { ...currentConfig.value?.channels, [channel]: data.config },
      };
      savedRule = data.config.rule_id ?? null;
      savedCatalogActions = data.config.allow_catalog_actions === true;
      if (typing) savedTyping = typing.checked = data.config.typing_indicator === true;
      await loadOnboarding();
      if (!current()) return;
      renderRuleHint();
      showToast('Configurações do canal salvas.', 'emerald');
    } catch (err) {
      if (current()) showToast(err.message, 'rose');
    } finally {
      saving = false;
      if (loadedWorkspace === ruleWorkspace() && !form.hidden) renderRuleHint();
    }
  }

  form.querySelector('[data-edit-linked-rule]')?.addEventListener('click', () => {
    const ruleId = selector.value;
    if (ruleId) selectNavigationTab('regras', { ruleId, returnChannel: channel });
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveRuleBinding();
  });
  function refreshOptions(rules: ListedRule[]) {
    if (loadedWorkspace !== ruleWorkspace() || form.hidden) return;
    const selected = selector.value;
    availableRules = rules;
    renderOptions(selected);
    refreshControls();
  }
  return {
    load: loadChannelConfig,
    pending,
    refreshOptions,
  };
}

const channelForms = {
  whatsapp: mountChannelForm('whatsapp'),
  instagram: mountChannelForm('instagram'),
};

export async function loadRuleChannels() {
  const directory = rulesApi.list(ruleWorkspace());
  await Promise.all([
    channelForms.whatsapp?.load(directory),
    channelForms.instagram?.load(directory),
  ]);
  refreshControls();
}

export function hasPendingRule(channel: SupportedChannel) {
  return channelForms[channel]?.pending() === true;
}

export function refreshRuleOptions(rules: ListedRule[]) {
  for (const form of Object.values(channelForms)) form?.refreshOptions(rules);
}
