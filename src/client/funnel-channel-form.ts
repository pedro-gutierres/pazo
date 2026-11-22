import type { SupportedChannel } from '../channels';
import { configApi } from './config-api';
import { dashboardState } from './state';
import { simulationTab } from '../dashboard-navigation';
import { studioChannelFields } from './studio-fields';
import { confirmFunnelImpact, funnelWorkspace, funnelsApi } from './funnels-api';
import { funnelDescriptions, type ListedFunnel } from '../funnel-contract';

function mountChannelForm(channel: SupportedChannel) {
  const field = (id: string) => document.getElementById(id + (channel === 'instagram' ? '-instagram' : ''));
  const form = field('clinicConfigForm');
  if (!form) return null;
  field('studioVoiceOptions').hidden = channel === 'instagram';
  if (channel === 'instagram') field('studioToneHeading').textContent = 'Tom da conversa';
  const controls = studioChannelFields(form, field);
  let loadedWorkspace = '';
  let studioLoad = 0;

  let studioFunnels: ListedFunnel[] = [];
  let savedFunnel: string | null = null;
  const studioFunnel = field('cfgFunnel') as unknown as HTMLSelectElement;
  const pending = () => (studioFunnel.value || null) !== savedFunnel;

  function renderFunnelHint() {
    const selected = studioFunnels.find(funnel => funnel.id === studioFunnel?.value);
    const saved = studioFunnels.find(funnel => funnel.id === savedFunnel);
    const savedLabel = document.getElementById(channel + 'SavedFunnel');
    if (savedLabel) savedLabel.textContent = saved ? 'Em uso: ' + saved.name : 'Sem funil vinculado';
    const simulation = form.querySelector('[data-config-nav="simulation"]');
    const changed = pending();
    if (simulation) simulation.textContent = changed ? 'Salvar vínculo para simular' : 'Simular atendimento';
    window.refreshAttendanceJourney?.();
    const message = field('studioFunnelHint');
    if (message) {
      const hint = selected ? funnelDescriptions[selected.objective_type].label : studioFunnels.length
        ? 'Selecione um funil para preparar o atendimento.' : 'Crie um funil para usar neste canal.';
      message.textContent = hint + (changed ? ' Salve o canal para aplicar a seleção.' : '');
    }
    const priceHint = field('studioPriceHint');
    if (priceHint) {
      const price = selected?.objective_type === 'schedule_paid' ? 'Neste funil, o valor do atendimento é definido no wizard.'
        : selected?.objective_type === 'schedule_free' ? 'Neste funil, a IA apresenta o atendimento como cortesia.' : '';
      priceHint.textContent = price;
      priceHint.hidden = !price;
    }
    const edit = form.querySelector('[data-studio-funnel="edit"]') as unknown as HTMLButtonElement;
    if (edit) {
      edit.hidden = !selected;
      edit.classList.toggle('hidden', !selected);
    }
  }

  function renderStudioFunnel(value: string | null) {
    if (!studioFunnel) return;
    studioFunnel.replaceChildren();
    for (const funnel of [{ id: '', name: 'Sem funil selecionado' }, ...studioFunnels]) {
      const option = document.createElement('option');
      option.value = funnel.id;
      option.textContent = funnel.name;
      studioFunnel.append(option);
    }
    studioFunnel.value = value && studioFunnels.some(funnel => funnel.id === value) ? value : '';
    renderFunnelHint();
  }

  studioFunnel?.addEventListener('change', renderFunnelHint);

  function renderStudioAttendance(attendance) {
    controls.load(attendance);
    field('cfgTone').value = attendance.tone || 'acolhedor';
    field('cfgPricesNote').value = attendance.prices_note || '';
    field('cfgVoiceReplies').checked = Boolean(attendance.voice_replies);
    field('cfgSendSecondaryContact').checked = Boolean(attendance.send_secondary_contact_on_finish);
    for (const [id,key] of [['cfgMessageStyle','message_style'],['cfgEmojiStyle','emoji_style'],['cfgBookingGuidance','booking_guidance'],['cfgChannelInstructions','custom_instructions']]) {
      const el = field(id);
      if (el) el.value = attendance[key] || '';
    }
    for (const [name,value] of [['unfilledFallbackRadio',attendance.unfilled_fallback],['priceStrategyRadio',attendance.price_strategy]]) {
      for (const radio of form.querySelectorAll('[name=' + name + ']')) radio.checked = radio.value === (value || 'avaliacao');
    }
  }

  async function loadChannelConfig(funnelSelection?: string, reload = false, directory?: Promise<ListedFunnel[]>) {
    const workspace = funnelWorkspace();
    if (!reload && loadedWorkspace === workspace && workspace) {
      if (funnelSelection && !studioFunnels.some(funnel => funnel.id === funnelSelection)) {
        try { refreshOptions(await funnelsApi.list(workspace)); }
        catch { showToast('Não foi possível atualizar os funis deste canal.', 'amber'); }
      }
      if (funnelSelection && workspace === funnelWorkspace() && studioFunnels.some(funnel => funnel.id === funnelSelection)) {
        studioFunnel.value = funnelSelection;
        renderFunnelHint();
      }
      return;
    }
    const revision = ++studioLoad;
    const button = field('btnSaveConfig');
    const status = field('studioChannelStatus');
    const form = field('clinicConfigForm');
    button.disabled = true;
    form.hidden = true;
    status.hidden = false;
    status.textContent = 'Carregando atendimento…';
    try {
      const [response, funnels] = await Promise.all([configApi.channel(channel, workspace), directory ?? funnelsApi.list(workspace)]);
      const data = await response.json();
      if (revision !== studioLoad || workspace !== funnelWorkspace()) return;
      if (!response.ok) throw new Error(data.error || 'Não foi possível carregar o canal.');
      loadedWorkspace = workspace;
      dashboardState.currentConfig = { ...dashboardState.currentConfig,
        channels: { ...dashboardState.currentConfig?.channels,[channel]:data.config } };
      studioFunnels = funnels.filter(funnel => funnel.active);
      savedFunnel = data.config.funnel_id ?? null;
      renderStudioAttendance(data.config);
      renderStudioFunnel(funnelSelection || savedFunnel);
      form.hidden = false;
      button.disabled = false;
      status.hidden = true;
    } catch {
      if (revision !== studioLoad || workspace !== funnelWorkspace()) return;
      status.textContent = 'Não foi possível carregar os ajustes deste canal. Reabra a página para tentar novamente.';
    }
  }

  async function saveClinicConfig() {
    const btn=field('btnSaveConfig');
    if (btn?.disabled) return;
    const revision = studioLoad;
    const workspace = funnelWorkspace();
    const current = () => revision === studioLoad && workspace === funnelWorkspace();
    if(btn)btn.disabled=true;
    const selected=name=>[...form.querySelectorAll('[name=' + name + ']')].find(r=>r.checked)?.value;
    const patch: Record<string,unknown> = {
      ...controls.read(),
      ...((studioFunnel?.value || null) !== savedFunnel ? { funnel_id: studioFunnel.value || null, previous_funnel_id: savedFunnel } : {}),
      tone:field('cfgTone').value,
      ...(channel === 'whatsapp' ? { voice_replies:field('cfgVoiceReplies').checked } : {}),
      price_strategy:selected('priceStrategyRadio')||'avaliacao',
      prices_note:field('cfgPricesNote').value.trim(),
      unfilled_fallback:selected('unfilledFallbackRadio')||'avaliacao',
      send_secondary_contact_on_finish:field('cfgSendSecondaryContact').checked,
      message_style:field('cfgMessageStyle').value.trim(),
      emoji_style:field('cfgEmojiStyle').value.trim(),
      booking_guidance:field('cfgBookingGuidance').value.trim(),
      custom_instructions:field('cfgChannelInstructions').value.trim(),
    };
    try {
      if (channel === 'instagram') delete patch.voice_id;
      let res = await configApi.saveChannel(channel,patch,workspace);
      let data = await res.json();
      if (!current()) return;
      if (data.code === 'FUNNEL_CONFIRMATION') {
        if (!await confirmFunnelImpact(data) || !current()) return;
        res = await configApi.saveChannel(channel,{ ...patch, confirmation: data.confirmation },workspace);
        data = await res.json();
      }
      if (!current()) return;
      if(!res.ok)throw new Error(data.error||'Não foi possível salvar o canal.');
      savedFunnel = data.config.funnel_id ?? null;
      renderFunnelHint();
      dashboardState.currentConfig={...dashboardState.currentConfig,channels:{...dashboardState.currentConfig?.channels,[channel]:data.config}};
      await loadOnboarding();
      showToast('Canal salvo.','emerald');
    } catch(err) { if (current()) showToast(err.message,'rose'); }
    finally { if (btn && current()) btn.disabled=false; }
  }

  (Array.from(form.querySelectorAll('[data-studio-funnel]')) as unknown as HTMLButtonElement[]).forEach(button => button.addEventListener('click', () => {
    const edit = button.dataset.studioFunnel === 'edit';
    const funnelId = studioFunnel?.value;
    if (edit && !funnelId) return;
    selectNavigationTab('funis', edit ? { funnelId, returnChannel: channel } : { createFunnel: true, returnChannel: channel });
  }));

  form.addEventListener('submit', event => {
    event.preventDefault();
    void saveClinicConfig();
  });
  form.querySelector('[data-config-nav="simulation"]')?.addEventListener('click', () => {
    if (pending()) { field('btnSaveConfig').focus(); return; }
    selectNavigationTab(simulationTab(channel));
  });
  function refreshOptions(funnels: ListedFunnel[]) {
    if (loadedWorkspace !== funnelWorkspace() || form.hidden) return;
    const selected = studioFunnel.value;
    studioFunnels = funnels.filter(funnel => funnel.active);
    renderStudioFunnel(selected);
    window.pazoUI?.refresh();
  }
  return {
    load: loadChannelConfig,
    pending,
    refreshOptions,
  };
}

const channelForms = { whatsapp: mountChannelForm('whatsapp'), instagram: mountChannelForm('instagram') };

window.loadFunnelChannels = async (channel, selection, reload) => {
  const workspace = funnelWorkspace();
  if (reload) {
    const directory = funnelsApi.list(workspace);
    await Promise.all([channelForms.whatsapp?.load(undefined, true, directory), channelForms.instagram?.load(undefined, true, directory)]);
  }
  if (channel && selection && workspace === funnelWorkspace()) await channelForms[channel]?.load(selection);
  window.pazoUI?.refresh();
};

window.hasPendingFunnel = channel => channelForms[channel]?.pending() === true;
window.refreshFunnelOptions = funnels => {
  for (const form of Object.values(channelForms)) form?.refreshOptions(funnels);
};
