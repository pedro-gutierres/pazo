import type { SupportedChannel } from '../channels';
import { configApi } from './config-api';
import { dashboardState } from './state';
import { simulationTab } from '../dashboard-navigation';
import { confirmFunnelImpact, funnelWorkspace, funnelsApi } from './funnels-api';
import { funnelDescriptions, type ListedFunnel } from '../funnel-contract';

function mountChannelForm(channel: SupportedChannel) {
  const field = (id: string) => document.getElementById(id + (channel === 'instagram' ? '-instagram' : ''));
  const form = field('funnelBindingForm');
  if (!form) return null;
  let loadedWorkspace = '';
  let loadRevision = 0;

  let availableFunnels: ListedFunnel[] = [];
  let savedFunnel: string | null = null;
  const selector = field('channelFunnel') as unknown as HTMLSelectElement;
  const pending = () => (selector.value || null) !== savedFunnel;

  function renderFunnelHint() {
    const selected = availableFunnels.find(funnel => funnel.id === selector?.value);
    const saved = availableFunnels.find(funnel => funnel.id === savedFunnel);
    const savedLabel = document.getElementById(channel + 'SavedFunnel');
    if (savedLabel) savedLabel.textContent = saved ? 'Em uso: ' + saved.name : 'Sem funil vinculado';
    const simulation = form.querySelector('[data-simulate-linked-funnel]');
    const changed = pending();
    if (simulation) simulation.textContent = changed ? 'Salvar vínculo para simular' : 'Simular atendimento';
    window.refreshAttendanceJourney?.();
    const message = field('funnelBindingHint');
    if (message) {
      const hint = selected ? funnelDescriptions[selected.objective_type].label : availableFunnels.length
        ? 'Selecione um funil para preparar o atendimento.' : 'Crie um funil para usar neste canal.';
      message.textContent = hint + (changed ? ' Salve o vínculo para aplicar a seleção.' : '');
    }
    const edit = form.querySelector('[data-edit-linked-funnel]') as unknown as HTMLButtonElement;
    if (edit) {
      edit.hidden = !selected;
      edit.classList.toggle('hidden', !selected);
    }
  }

  function renderOptions(value: string | null) {
    if (!selector) return;
    selector.replaceChildren();
    for (const funnel of [{ id: '', name: 'Sem funil selecionado' }, ...availableFunnels]) {
      const option = document.createElement('option');
      option.value = funnel.id;
      option.textContent = funnel.name;
      selector.append(option);
    }
    selector.value = value && availableFunnels.some(funnel => funnel.id === value) ? value : '';
    renderFunnelHint();
  }

  selector?.addEventListener('change', renderFunnelHint);

  async function loadChannelConfig(directory: Promise<ListedFunnel[]>) {
    const workspace = funnelWorkspace();
    const revision = ++loadRevision;
    const button = field('saveFunnelBinding');
    const status = field('funnelBindingStatus');
    const form = field('funnelBindingForm');
    button.disabled = true;
    form.hidden = true;
    status.hidden = false;
    status.textContent = 'Carregando atendimento…';
    try {
      const [response, funnels] = await Promise.all([configApi.channel(channel, workspace), directory]);
      const data = await response.json();
      if (revision !== loadRevision || workspace !== funnelWorkspace()) return;
      if (!response.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
      loadedWorkspace = workspace;
      dashboardState.currentConfig = { ...dashboardState.currentConfig,
        channels: { ...dashboardState.currentConfig?.channels,[channel]:data.config } };
      availableFunnels = funnels.filter(funnel => funnel.active);
      savedFunnel = data.config.funnel_id ?? null;
      renderOptions(savedFunnel);
      form.hidden = false;
      button.disabled = false;
      status.hidden = true;
    } catch {
      if (revision !== loadRevision || workspace !== funnelWorkspace()) return;
      status.textContent = 'Não foi possível carregar o vínculo deste canal. Reabra a página para tentar novamente.';
    }
  }

  async function saveFunnelBinding() {
    const button = field('saveFunnelBinding');
    if (button.disabled || !pending()) return;
    const revision = loadRevision;
    const workspace = funnelWorkspace();
    const current = () => revision === loadRevision && workspace === funnelWorkspace();
    const patch = { funnel_id: selector.value || null, previous_funnel_id: savedFunnel };
    button.disabled = true;
    try {
      let res = await configApi.saveChannel(channel,patch,workspace);
      let data = await res.json();
      if (!current()) return;
      if (data.code === 'FUNNEL_CONFIRMATION') {
        if (!await confirmFunnelImpact(data) || !current()) return;
        res = await configApi.saveChannel(channel,{ ...patch, confirmation: data.confirmation },workspace);
        data = await res.json();
      }
      if (!current()) return;
      if(!res.ok)throw new Error(data.error||'Não foi possível salvar o vínculo.');
      savedFunnel = data.config.funnel_id ?? null;
      renderFunnelHint();
      dashboardState.currentConfig={...dashboardState.currentConfig,channels:{...dashboardState.currentConfig?.channels,[channel]:data.config}};
      await loadOnboarding();
      showToast('Vínculo salvo.','emerald');
    } catch(err) { if (current()) showToast(err.message,'rose'); }
    finally { if (current()) button.disabled = false; }
  }

  form.querySelector('[data-edit-linked-funnel]')?.addEventListener('click', () => {
    const funnelId = selector.value;
    if (funnelId) selectNavigationTab('funis', { funnelId, returnChannel: channel });
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    void saveFunnelBinding();
  });
  form.querySelector('[data-simulate-linked-funnel]')?.addEventListener('click', () => {
    if (pending()) { field('saveFunnelBinding').focus(); return; }
    selectNavigationTab(simulationTab(channel));
  });
  function refreshOptions(funnels: ListedFunnel[]) {
    if (loadedWorkspace !== funnelWorkspace() || form.hidden) return;
    const selected = selector.value;
    availableFunnels = funnels.filter(funnel => funnel.active);
    renderOptions(selected);
    window.pazoUI?.refresh();
  }
  return {
    load: loadChannelConfig,
    pending,
    refreshOptions,
  };
}

const channelForms = { whatsapp: mountChannelForm('whatsapp'), instagram: mountChannelForm('instagram') };

window.loadFunnelChannels = async () => {
  const directory = funnelsApi.list(funnelWorkspace());
  await Promise.all([channelForms.whatsapp?.load(directory), channelForms.instagram?.load(directory)]);
  window.pazoUI?.refresh();
};

window.hasPendingFunnel = channel => channelForms[channel]?.pending() === true;
window.refreshFunnelOptions = funnels => {
  for (const form of Object.values(channelForms)) form?.refreshOptions(funnels);
};
