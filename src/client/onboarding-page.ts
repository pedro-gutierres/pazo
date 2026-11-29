import { channelNames } from '../shared/dashboard-navigation';
import { ruleWorkspace } from './rules-api';
import type { SupportedChannel } from '../channels/core/channels';

type WorkspaceAccess = ReturnType<typeof import('../account/onboarding').publicWorkspaceAccess>;
type ChannelAccess = WorkspaceAccess['channels'][SupportedChannel];
type ReadinessBlocker = ChannelAccess['blockers'][number];
let currentAccess: WorkspaceAccess | null = null;
const getCurrentUser = () =>
  typeof window !== 'undefined' && window.currentUser
    ? window.currentUser
    : typeof currentUser !== 'undefined'
      ? currentUser
      : null;
let onboardingBusy = false;
let onboardingRequestId = 0;
let onboardingRequests = 0;
async function loadOnboarding({ background = false } = {}) {
  if (background && (onboardingRequests || onboardingBusy)) return false;
  const requestId = ++onboardingRequestId;
  onboardingRequests++;
  let networkFailure = false,
    status = 0;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    let response: Response;
    try {
      response = await fetch('/api/onboarding', { signal: controller.signal });
    } catch (error) {
      networkFailure = true;
      throw error;
    }
    status = response.status;
    if (status === 401 || status === 403) {
      const error = new Error(
        status === 401
          ? 'Sua sessão expirou. Entre novamente para continuar.'
          : 'Seu acesso à conta está indisponível. Entre novamente para verificar.',
      );
      throw error;
    }
    const data = await response.json();
    if (requestId !== onboardingRequestId) return false;
    if (!response.ok) throw new Error(data.error);
    if (!data.access || typeof data.access !== 'object')
      throw new Error('INVALID_ONBOARDING_RESPONSE');
    const hadHistory = currentAccess && currentAccess.can_read_history;
    currentAccess = data.access;
    const renderFn =
      typeof window !== 'undefined' &&
      window.renderOnboarding &&
      window.renderOnboarding !== renderOnboarding
        ? window.renderOnboarding
        : renderOnboarding;
    renderFn();
    setOnboardingRefreshNotice('');
    if (!hadHistory && currentAccess.can_read_history && typeof startPolling === 'function') {
      startPolling();
      if (document.body.dataset.view === 'chat') {
        await loadConversations(false);
      }
    }
    return true;
  } catch (error) {
    if (requestId !== onboardingRequestId) return false;
    const temporary =
      networkFailure || controller.signal.aborted || status === 429 || status >= 500;
    if (background && temporary) {
      setOnboardingRefreshNotice(
        'Atualização automática temporariamente indisponível. Seus dados em edição foram mantidos. Tentaremos novamente.',
      );
    } else {
      const message =
        status === 401 || status === 403
          ? error.message
          : temporary
            ? 'Não foi possível atualizar o status da conta. Verifique sua conexão e tente novamente.'
            : 'Não foi possível verificar o status da conta. Recarregue a página para tentar novamente.';
      showToast(message, 'rose');
    }
    if (!temporary && status !== 401 && status !== 403)
      console.error('[ONBOARDING_REFRESH]', error);
    else console.warn('[ONBOARDING_REFRESH]', { status, networkFailure });
    return false;
  } finally {
    clearTimeout(timeout);
    onboardingRequests--;
  }
}
function setOnboardingRefreshNotice(message) {
  const notice = document.getElementById('onboardingRefreshNotice');
  if (notice) {
    notice.textContent = message;
    notice.classList.toggle('hidden', !message);
  }
}
type ReadinessAction = { label: string; tab: string; focus: string };
const attendanceChannels = ['whatsapp', 'instagram'] as const;
function readinessAction(
  blocker: Exclude<ReadinessBlocker, 'rule'>,
  channel: SupportedChannel,
): ReadinessAction {
  const focusRule = 'channelRule' + (channel === 'instagram' ? '-instagram' : '');
  const solo = currentAccess?.team_structure === 'solo';
  const actions: Record<typeof blocker, ReadinessAction> = {
    business_info: { label: 'Abrir Configurações', tab: 'workspace-settings', focus: 'wsStepTeam' },
    bookable_offer: {
      label: 'Cadastrar um serviço com duração',
      tab: 'catalogo/servicos',
      focus: 'createService',
    },
    catalog_items: { label: 'Revisar os itens da regra', tab: 'ativacao', focus: focusRule },
    agenda_setup: { label: 'Escolher regra sem Agenda', tab: 'ativacao', focus: focusRule },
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
      : { label: 'Revisar o profissional da regra', tab: 'ativacao', focus: focusRule },
    whatsapp_connection: {
      label: 'Conectar WhatsApp',
      tab: 'whatsapp-conexao',
      focus: 'btnLaunchEmbeddedSignup',
    },
    instagram_connection: {
      label: 'Conectar Instagram',
      tab: 'instagram-conexao',
      focus: 'settingsInstagramConnect',
    },
  };
  return actions[blocker];
}

function selectAttendanceChannel(selected: SupportedChannel, focus = false) {
  for (const channel of attendanceChannels) {
    const active = channel === selected;
    const tab = document.getElementById(channel + 'AttendanceTab');
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(channel + 'RuleCard').hidden = !active;
    if (active && focus) tab.focus();
  }
  if (document.body.dataset.view === 'ativacao') {
    document.body.dataset.channel = selected;
  }
}
window.selectAttendanceChannel = selectAttendanceChannel;
for (const channel of attendanceChannels) {
  const tab = document.getElementById(channel + 'AttendanceTab');
  tab?.addEventListener('click', () => selectAttendanceChannel(channel));
  tab?.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const next =
      key === 'Home'
        ? 'whatsapp'
        : key === 'End'
          ? 'instagram'
          : channel === 'whatsapp'
            ? 'instagram'
            : 'whatsapp';
    selectAttendanceChannel(next, true);
  });
}

function renderReadiness(channel: SupportedChannel, state: ChannelAccess, agendaEnabled: boolean) {
  const connection = channel === 'whatsapp' ? 'whatsapp_connection' : 'instagram_connection';
  const solo = currentAccess?.team_structure === 'solo';
  const items: { key: ReadinessBlocker; title: string; detail?: string }[] = [
    {
      key: connection,
      title: channel === 'whatsapp' ? 'Número do WhatsApp' : 'Conta do Instagram',
      detail: state.account_label,
    },
    { key: 'business_info', title: 'Configurações' },
    { key: 'rule', title: 'Regra do canal', detail: state.rule?.name },
  ];
  if (state.requires_catalog)
    items.push({ key: 'bookable_offer', title: 'Serviços para agendamento' });
  if (
    state.requires_catalog ||
    state.rule?.objective_type === 'sell_link' ||
    state.blockers.includes('catalog_items')
  ) {
    items.push({ key: 'catalog_items', title: 'Itens selecionados na regra' });
  }
  if (state.requires_agenda) {
    items.push({
      key: agendaEnabled ? 'agenda' : 'agenda_setup',
      title: 'Agenda',
      detail: agendaEnabled ? undefined : 'Desativada neste negócio',
    });
    if (
      state.rule?.objective_type === 'qualify_handoff' &&
      (!solo || state.blockers.includes('closer_professional'))
    ) {
      items.push({
        key: 'closer_professional',
        title: solo ? 'Sua agenda para a reunião' : 'Profissional da regra',
      });
    }
  }
  const rows = items.map((item) => ({
    ...item,
    pending: state.blockers.includes(item.key) || (item.key === connection && !state.connected),
  }));
  const table = document.getElementById(channel + 'ReadinessActions');
  const signature = JSON.stringify(rows);
  if (table.dataset.rows === signature) return;
  table.dataset.rows = signature;
  table.replaceChildren(
    ...rows.map(({ key, title, detail, pending }) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = title;
      if (detail) {
        const value = document.createElement('span');
        value.className = 'pazo-field-hint';
        value.textContent = detail;
        heading.append(value);
      }
      const cell = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = 'pazo-readiness-badge ' + (pending ? 'is-pending' : 'is-ready');
      badge.textContent = pending ? 'Pendente' : 'Pronto';
      cell.append(badge);
      if (pending && key !== 'rule') {
        const action = readinessAction(key, channel);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pazo-text-button';
        button.textContent = action.label;
        button.onclick = () => {
          if (action.tab === 'ativacao') {
            const ruleId = currentAccess?.channels[channel].rule?.id;
            if ((key === 'catalog_items' || key === 'closer_professional') && ruleId) {
              selectNavigationTab('regras', { ruleId, returnChannel: channel });
            } else {
              const control =
                document.querySelector(`[data-for="${action.focus}"] button`) ||
                document.getElementById(action.focus);
              control?.scrollIntoView({ block: 'center' });
              control?.focus?.({ preventScroll: true });
            }
            return;
          }
          selectNavigationTab(action.tab, action);
        };
        cell.append(button);
      }
      row.append(heading, cell);
      return row;
    }),
  );
}

let attendanceVersion = 0;

function renderChannelStatus(access: WorkspaceAccess, canManage: boolean) {
  const card = document.getElementById('automaticServiceCard');
  if (!card) return;
  card.hidden = !canManage;
  const active = attendanceChannels.filter((channel) => access.channels[channel].can_operate);
  const statusEl = document.getElementById('onboardingStatus');
  if (statusEl) {
    statusEl.textContent = active.length
      ? 'Atendimento automático ativo em ' +
        active.map((channel) => channelNames[channel]).join(' e ') +
        '.'
      : '';
  }
  for (const channel of attendanceChannels) {
    const state = access.channels[channel];
    const status = document.getElementById(channel + 'AttendanceStatus');
    status.textContent = state.can_operate
      ? 'IA ativa'
      : state.enabled
        ? 'IA interrompida'
        : state.ready
          ? 'IA pausada'
          : 'Com pendências';
    status.classList.toggle('is-ready', state.can_operate);
    status.classList.toggle('is-pending', !state.ready);
    renderReadiness(channel, state, access.modules?.agenda === true);
    const button = document.getElementById(channel + 'OperationalButton');
    button.textContent = state.enabled ? 'Pausar IA' : 'Ativar IA';
    button.disabled =
      onboardingBusy ||
      (!state.enabled &&
        (!state.ready || !access.can_prepare || window.hasPendingRule?.(channel) === true));
    button.onclick = () => void operateChannel(channel, button);
  }
}

window.refreshAttendanceControls = () => {
  if (currentAccess)
    renderChannelStatus(currentAccess, getCurrentUser()?.canManageWorkspace === true);
};

function renderOnboarding() {
  const access = currentAccess;
  window.refreshAttendanceSimulation?.();
  if (!access) return;
  const profileLabel = access.modules?.health ? 'Saúde' : 'Negócio';
  const canManage = getCurrentUser()?.canManageWorkspace === true;
  const agenda = access.modules?.agenda === true;
  const lbl = document.getElementById('businessProfileLabel');
  if (lbl) lbl.textContent = profileLabel;
  const sub = document.getElementById('businessSubtitle');
  if (sub) sub.textContent = profileLabel;
  renderChannelStatus(access, canManage);
  for (const element of document.querySelectorAll('[data-module="health"]')) {
    if (element.closest?.('#viewWorkspaceSettings')) continue;
    element.classList.toggle('hidden', access.modules?.health !== true);
  }
  for (const element of document.querySelectorAll('[data-agenda-only]')) {
    element.classList.toggle('hidden', !agenda);
  }
  const solo = access.team_structure === 'solo';
  for (const element of document.querySelectorAll('[data-team-only]')) {
    element.hidden = solo;
    if (solo) element.classList.add('hidden');
    else if (!element.hasAttribute('data-manage-workspace')) element.classList.remove('hidden');
  }
  applyCommercialLocks();
  if (typeof window.syncWorkspaceGatingUI === 'function') window.syncWorkspaceGatingUI();
  if (window.pazoState?.activePhone && typeof updateAiStatusUI === 'function') updateAiStatusUI();
}

window.leaveAttendancePage = () => {
  attendanceVersion++;
};

async function operateChannel(channel: SupportedChannel, trigger: HTMLElement) {
  if (trigger.disabled || onboardingBusy || !currentAccess || !getCurrentUser()?.canManageWorkspace)
    return;
  const enabled = !currentAccess.channels[channel].enabled;
  const workspace = ruleWorkspace();
  const version = attendanceVersion;
  const inWorkspace = () => workspace === ruleWorkspace();
  const isCurrent = () =>
    inWorkspace() && version === attendanceVersion && document.body.dataset.view === 'ativacao';
  const message = document.getElementById(channel + 'OperationalMessage');
  const announce = (text: string) => {
    message.textContent = text;
    message.hidden = !text;
  };
  const endpoint = '/api/workspace/operational';
  const headers = { 'X-Workspace-Slug': workspace };
  announce('');
  onboardingBusy = true;
  renderOnboarding();

  async function requestOperation(response: Response) {
    const data = await response.json();
    if (data.access && inWorkspace()) {
      onboardingRequestId++;
      currentAccess = data.access;
      renderOnboarding();
    }
    if (!response.ok) {
      if (response.status === 409) {
        const state = data.access?.channels?.[channel];
        if (isCurrent() && !window.hasPendingRule?.(channel)) void window.loadRuleChannels?.();
        throw new Error(
          state?.blockers?.length
            ? 'Confira as pendências atualizadas neste quadro antes de ativar a IA.'
            : 'O canal foi atualizado. Confira a conta e a regra neste quadro e tente novamente.',
        );
      }
      throw new Error(data.error || 'Não foi possível atualizar o atendimento automático.');
    }
    return data;
  }

  try {
    let reviewId: string | undefined;
    if (enabled) {
      const snapshot = await requestOperation(
        await fetch(endpoint + '?channel=' + channel, { headers, cache: 'no-store' }),
      );
      if (!isCurrent()) return;
      const account = snapshot.access?.channels?.[channel]?.account_label || channelNames[channel];
      reviewId = snapshot.review?.id;
      if (!reviewId || snapshot.review?.channel !== channel)
        throw new Error('Não foi possível confirmar a conta deste canal.');
      const confirmed = await window.pazoUI.confirmAction({
        title: 'Ativar IA no ' + channelNames[channel] + '?',
        message: 'A IA começará a responder às próximas mensagens reais de ' + account + '.',
        action: 'Ativar IA',
        opener: trigger,
      });
      if (!confirmed || !isCurrent()) return;
      if (window.hasPendingRule?.(channel)) {
        announce('Salve a regra escolhida antes de ativar a IA.');
        return;
      }
    }
    await requestOperation(
      await fetch(endpoint, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ channel, enabled, reviewId }),
      }),
    );
    if (isCurrent()) announce(enabled ? 'IA ativada.' : 'IA pausada.');
  } catch (error) {
    if (isCurrent())
      announce(
        error instanceof TypeError
          ? 'Não foi possível conectar. Tente novamente.'
          : error.message || 'Não foi possível atualizar o atendimento automático.',
      );
  } finally {
    onboardingBusy = false;
    renderOnboarding();
    if (isCurrent() && !trigger.disabled && !document.getElementById(channel + 'RuleCard').hidden)
      trigger.focus({ preventScroll: true });
  }
}

function applyCommercialLocks() {
  if (!currentAccess) return;
  const agenda = currentAccess.modules?.agenda === true;
  const canManage = getCurrentUser()?.canManageWorkspace === true;
  for (const id of ['btnNewAppointmentAgenda', 'btnScheduleThisPatient']) {
    const button = document.getElementById(id);
    if (button) button.disabled = !agenda;
  }
  window.updateChatComposer?.();
  const aiToggle = document.getElementById('toggleAiBtn');
  if (aiToggle) aiToggle.disabled = !window.pazoState?.activePhone;
  const form = document.getElementById('agendaBlockForm');
  if (form) {
    for (const control of form.elements) control.disabled = !agenda || !canManage;
    syncBlockPeriod(!agenda || !canManage);
  }
  for (const element of document.querySelectorAll(
    '#professionalsModal input,#professionalsModal select,#btnSaveProfessional',
  )) {
    element.disabled = !agenda || !canManage;
  }
}
let agendaBlocksRequest = 0;
async function loadAgendaBlocks() {
  const select = document.getElementById('blockProfessional');
  if (!select) return;
  const request = ++agendaBlocksRequest;
  const selected = select.value;
  select.replaceChildren();
  for (const professional of professionals.filter((p) => p.active)) {
    const option = document.createElement('option');
    option.value = String(professional.id);
    option.textContent = professional.name;
    select.append(option);
  }
  if ([...select.options].some((option) => option.value === selected)) select.value = selected;
  else if (select.options.length > 0) select.value = select.options[0].value;
  const response = await fetch('/api/agenda/blocks');
  if (!response.ok) return;
  const data = await response.json();
  if (request !== agendaBlocksRequest) return;
  const solo = window.isSoloWorkspace?.() === true;
  const list = document.getElementById('agendaBlocksList');
  list.replaceChildren();
  for (const block of data.blocks) {
    const row = document.createElement('div');
    row.className = 'pazo-block-item';
    const text = document.createElement('div');
    const period = document.createElement('p');
    period.className = 'pazo-block-time';
    period.textContent = formatBlockPeriod(block.starts_at, block.ends_at);
    if (!solo) {
      const name = document.createElement('p');
      name.className = 'pazo-block-name';
      name.textContent = block.professional_name;
      text.append(name, period);
    } else {
      text.append(period);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pazo-text-button';
    button.textContent = 'Remover';
    button.setAttribute(
      'aria-label',
      solo ? 'Remover bloqueio' : 'Remover bloqueio de ' + block.professional_name,
    );
    button.disabled = !currentAccess?.can_prepare || !getCurrentUser()?.canManageWorkspace;
    button.onclick = async () => {
      try {
        const res = await fetch('/api/agenda/blocks', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: block.id }),
        });
        const result = await res.json();
        if (!res.ok) throw new Error(result.error);
        await loadAgendaBlocks();
      } catch (error) {
        showToast(error.message, 'rose');
      }
    };
    row.append(text, button);
    list.append(row);
  }
  if (!data.blocks.length) {
    const empty = document.createElement('p');
    empty.className = 'pazo-field-hint';
    empty.textContent = 'Nenhum horário bloqueado.';
    list.append(empty);
  }
  applyCommercialLocks();
  window.pazoUI?.refresh();
}
async function saveAgendaBlock(event) {
  event.preventDefault();
  if (!syncBlockPeriod()) return;
  try {
    const response = await fetch('/api/agenda/blocks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        professionalId: Number(document.getElementById('blockProfessional').value),
        startsAt: document.getElementById('blockStart').value,
        endsAt: document.getElementById('blockEnd').value,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    await loadAgendaBlocks();
    document.getElementById('blockEditor').open = false;
    showToast('Horário bloqueado.', 'emerald');
  } catch (error) {
    showToast(error.message, 'rose');
  }
}
function openBlockEditor() {
  const editor = document.getElementById('blockEditor');
  editor.open = true;
  if (!document.getElementById('blockDate').value)
    document.getElementById('blockDate').value = window.pazoUI.today();
  if (!document.getElementById('blockStartTime').value)
    document.getElementById('blockStartTime').value = '09:00';
  if (!document.getElementById('blockEndTime').value)
    document.getElementById('blockEndTime').value = '10:00';
  syncBlockPeriod();
  window.pazoUI.refresh();
  document
    .getElementById('agendaBlocksSection')
    .scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function syncBlockPeriod(
  locked = currentAccess !== null &&
    (!currentAccess.modules?.agenda || getCurrentUser()?.canManageWorkspace !== true),
) {
  const date = document.getElementById('blockDate').value;
  const start = document.getElementById('blockStartTime').value;
  const sameDayEnd = document.getElementById('blockEndTime');
  const multiple = document.getElementById('blockMultipleDays').checked;
  const endDate = document.getElementById('blockEndDate');
  const endTime = document.getElementById('blockEndDayTime');

  document.getElementById('blockEndTimeLabel').hidden = multiple;
  document.getElementById('blockEndPeriod').hidden = !multiple;
  sameDayEnd.disabled = locked || multiple;
  sameDayEnd.required = !multiple;
  endDate.disabled = endTime.disabled = locked || !multiple;
  endDate.required = endTime.required = multiple;
  if (date) {
    const next = new Date(date + 'T12:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    endDate.min = next.toISOString().slice(0, 10);
    if (multiple && !endDate.value) endDate.value = endDate.min;
  } else {
    endDate.min = '';
  }

  const startsAt = date && start ? date + 'T' + start : '';
  const finalDate = multiple ? endDate.value : date;
  const finalTime = multiple ? endTime.value : sameDayEnd.value;
  const endsAt = finalDate && finalTime ? finalDate + 'T' + finalTime : '';
  const valid = Boolean(startsAt && endsAt && endsAt > startsAt && (!multiple || finalDate > date));
  document.getElementById('blockStart').value = startsAt;
  document.getElementById('blockEnd').value = valid ? endsAt : '';
  document.getElementById('blockPeriodError').textContent =
    startsAt && endsAt && !valid
      ? multiple
        ? 'Escolha um dia de término posterior ao dia inicial.'
        : 'O término precisa ser depois do início.'
      : '';
  window.pazoUI?.refresh();
  return valid;
}
function formatBlockPeriod(start, end) {
  const format = (value) => {
    const [date, time] = value.split(/[ T]/);
    const [year, month, day] = date.split('-');
    return day + '/' + month + '/' + year + ' às ' + time;
  };
  return start.slice(0, 10) === end.slice(0, 10)
    ? format(start) + '–' + end.slice(11, 16)
    : format(start) + ' até ' + format(end);
}

document.getElementById('btnOpenBlockEditor')?.addEventListener('click', () => {
  openBlockEditor();
});
document.getElementById('agendaBlockForm')?.addEventListener('submit', (event) => {
  void saveAgendaBlock(event);
});
for (const id of [
  'blockDate',
  'blockStartTime',
  'blockEndTime',
  'blockMultipleDays',
  'blockEndDate',
  'blockEndDayTime',
]) {
  document.getElementById(id)?.addEventListener('change', () => {
    syncBlockPeriod();
  });
}

Object.defineProperty(window, 'currentAccess', {
  configurable: true,
  get: () => currentAccess,
  set: (value) => {
    currentAccess = value;
  },
});

Object.assign(window, {
  loadOnboarding,
  setOnboardingRefreshNotice,
  renderOnboarding,
  applyCommercialLocks,
  loadAgendaBlocks,
  saveAgendaBlock,
  openBlockEditor,
  syncBlockPeriod,
  formatBlockPeriod,
});
