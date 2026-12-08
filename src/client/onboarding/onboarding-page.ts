import {
  BUSINESS_PRESETS,
  businessVerticals,
  firstOfferTab,
  offerPageVocabulary,
} from '../../shared/business-presets';
import { dashboardMounts } from '../dashboard/mounts';
import {
  activePhone,
  attendanceChannel,
  currentAccess,
  currentUser,
  sidebarOnboardingNotice,
  teamStructure,
} from '../core/state';
import { apiFetch } from '../core/fetch';
import { chatHooks } from '../core/chat-hooks';
import { showToast } from '../core/feedback';
import { startPolling } from '../core/polling';
import { selectNavigationTab } from '../core/router';
import { syncWorkspaceGatingUI } from '../core/workspace-permissions';
import {
  channelFormActions,
  channelFormView,
  hasChannelRules,
  hasPendingRule,
  loadRuleChannels,
  savedRuleLabel,
} from '../attendance/attendance-channel-form';
import { confirmAction } from '../ui/confirmation-ui';
import {
  focusAttendanceSimulation,
  refreshAttendanceSimulation,
} from '../simulation/simulation-hooks';
import { channelNames } from '../../shared/dashboard-navigation';
import { ruleWorkspace } from '../rules/rules-api';
import type { WorkspaceAccess } from '../../account/workspace-contract';
import type { SupportedChannel } from '../../shared/types';
import { h } from 'preact';
import { effect } from '@preact/signals';
import { mountScreen } from '../components';
import {
  attendanceOffersError,
  attendanceOffersVertical,
  attendanceOffersView,
  changeAttendanceOffers,
  saveAttendanceOffers,
} from '../attendance/attendance-offers';
import {
  attendancePreferencesView,
  changeAttendancePreferences,
  saveAttendancePreferences,
} from '../attendance/attendance-preferences';
import type { AttendanceReadinessRow } from '../attendance/attendance-readiness-rows';
import {
  type AttendanceActions,
  type AttendanceRefs,
  AttendanceScreen,
  attendanceChannels,
  type ChannelView,
  formId,
} from '../attendance/attendance-screen';
import { renderAgendaBlocks } from '../agenda/agenda-blocks';
import { reportError } from '../core/report';

type ChannelAccess = WorkspaceAccess['channels'][SupportedChannel];
type ReadinessBlocker = ChannelAccess['blockers'][number];
let onboardingBusy = false;
let onboardingRequestId = 0;
let onboardingRequests = 0;
export async function loadOnboarding({ background = false } = {}) {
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
      response = await apiFetch('/api/onboarding', { signal: controller.signal });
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
    const hadHistory = currentAccess.value?.can_read_history;
    currentAccess.value = data.access;
    renderOnboarding();
    setOnboardingRefreshNotice('');
    if (!hadHistory && currentAccess.value?.can_read_history) {
      startPolling();
      if (document.body.dataset.view === 'chat') {
        await chatHooks.loadConversations(false);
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
          ? error instanceof Error
            ? error.message
            : 'Sessão sem permissão para atualizar a conta.'
          : temporary
            ? 'Não foi possível atualizar o status da conta. Verifique sua conexão e tente novamente.'
            : 'Não foi possível verificar o status da conta. Recarregue a página para tentar novamente.';
      showToast(message, 'rose');
    }
    if (!temporary && status !== 401 && status !== 403) reportError('[ONBOARDING_REFRESH]', error);
    else reportError('[ONBOARDING_REFRESH]', { status, networkFailure }, 'warn');
    return false;
  } finally {
    clearTimeout(timeout);
    onboardingRequests--;
  }
}
function setOnboardingRefreshNotice(message: string) {
  sidebarOnboardingNotice.value = message;
}
type ReadinessAction = { label: string; tab: string; focus: string };

/** Pedidos e Orçamentos só atendem com a própria página de ofertas preenchida. */
function ownOffersWords() {
  const access = currentAccess.value;
  if (!access?.preset_id) return null;
  if (access.vertical !== 'orders' && access.vertical !== 'quotes') return null;
  const page = BUSINESS_PRESETS[access.preset_id].offerPages[0]?.page;
  return page ? offerPageVocabulary(access.preset_id, page, access.niche_template) : null;
}
function readinessAction(
  blocker: Exclude<ReadinessBlocker, 'rule'>,
  channel: SupportedChannel,
): ReadinessAction {
  const focusRule = 'channelRule' + (channel === 'instagram' ? '-instagram' : '');
  const solo = currentAccess.value?.team_structure === 'solo';
  const actions: Record<typeof blocker, ReadinessAction> = {
    business_info: { label: 'Abrir Configurações', tab: 'workspace-settings', focus: 'wsStepTeam' },
    bookable_offer: {
      label: 'Cadastrar um serviço com duração',
      tab: 'servicos',
      focus: 'createService',
    },
    offer_catalog: {
      label: `Cadastrar ${ownOffersWords()?.plural ?? 'itens'}`,
      tab: firstOfferTab(currentAccess.value?.preset_id) ?? 'atendimento',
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

const operationalMessages: Record<SupportedChannel, string> = { whatsapp: '', instagram: '' };
const activationRefs: AttendanceRefs = {
  tabs: { whatsapp: null, instagram: null },
  operational: { whatsapp: null, instagram: null },
};

export function selectAttendanceChannel(selected: SupportedChannel, focus = false) {
  attendanceChannel.value = selected;
  refreshAttendanceControls();
  if (focus) activationRefs.tabs[selected]?.focus();
  if (document.body.dataset.view === 'atendimento') {
    document.body.dataset.channel = selected;
  }
}

/** Leva o foco ao controle que resolve a pendência (o seletor desenhado pelo `ui.ts` ou o campo). */
function focusControl(id: string) {
  const control =
    document.querySelector<HTMLElement>(`[data-for="${id}"] button`) || document.getElementById(id);
  control?.scrollIntoView({ block: 'center' });
  control?.focus?.({ preventScroll: true });
}

function readinessRows(
  channel: SupportedChannel,
  state: ChannelAccess,
  agendaEnabled: boolean,
): AttendanceReadinessRow[] {
  const connection = channel === 'whatsapp' ? 'whatsapp_connection' : 'instagram_connection';
  const solo = currentAccess.value?.team_structure === 'solo';
  const sharedOffers = attendanceOffersVertical();
  const items: { key: ReadinessBlocker; title: string; detail?: string }[] = [
    {
      key: connection,
      title: channel === 'whatsapp' ? 'Número do WhatsApp' : 'Conta do Instagram',
      detail: state.account_label ?? undefined,
    },
    { key: 'business_info', title: 'Configurações' },
    {
      key: 'rule',
      title: sharedOffers ? 'Ofertas do atendimento' : 'Regra do canal',
      detail: state.rule?.name,
    },
  ];
  if (state.requires_catalog)
    items.push({ key: 'bookable_offer', title: 'Serviços para agendamento' });
  const ownOffers = ownOffersWords();
  if (ownOffers || state.blockers.includes('offer_catalog')) {
    items.push({ key: 'offer_catalog', title: ownOffers?.label ?? 'Ofertas' });
  }
  if (
    state.requires_catalog ||
    state.rule?.kind === 'sales' ||
    state.blockers.includes('catalog_items')
  ) {
    items.push({
      key: 'catalog_items',
      title: sharedOffers ? 'Ofertas disponíveis' : 'Itens selecionados na regra',
    });
  }
  if (state.requires_agenda) {
    items.push({
      key: agendaEnabled ? 'agenda' : 'agenda_setup',
      title: 'Agenda',
      detail: agendaEnabled ? undefined : 'Desativada neste negócio',
    });
    if (
      state.rule?.kind === 'qualification' &&
      (!solo || state.blockers.includes('closer_professional'))
    ) {
      items.push({
        key: 'closer_professional',
        title: solo ? 'Sua agenda para a reunião' : 'Profissional da regra',
      });
    }
  }
  const open = (key: Exclude<ReadinessBlocker, 'rule'>) => {
    if (sharedOffers && key === 'catalog_items')
      return { label: 'Rever ofertas', onClick: () => focusControl('attendanceOffers') };
    const action = readinessAction(key, channel);
    return {
      label: action.label,
      onClick: () => {
        if (action.tab === 'atendimento') {
          const ruleId = currentAccess.value?.channels[channel].rule?.id;
          if ((key === 'catalog_items' || key === 'closer_professional') && ruleId) {
            selectNavigationTab('atendimento', { ruleId, returnChannel: channel });
          } else focusControl(action.focus);
          return;
        }
        selectNavigationTab(action.tab, action);
      },
    };
  };
  const chooseRule = () => {
    if (sharedOffers)
      return { label: 'Escolher ofertas', onClick: () => focusControl('attendanceOffers') };
    const hasRules = hasChannelRules(channel);
    return {
      label: hasRules ? 'Escolher a regra abaixo' : 'Criar uma regra',
      onClick: () => {
        if (!hasRules) return selectNavigationTab('atendimento', { createRule: true });
        focusControl(formId(channel, 'channelRule'));
      },
    };
  };
  return items.map((item) => {
    const pending =
      state.blockers.includes(item.key) || (item.key === connection && !state.connected);
    return {
      ...item,
      pending,
      action: !pending ? undefined : item.key === 'rule' ? chooseRule() : open(item.key),
    };
  });
}

let attendanceVersion = 0;

function channelView(channel: SupportedChannel, access: WorkspaceAccess | null): ChannelView {
  const form = channelFormView(channel);
  const savedRule = attendanceOffersVertical() ? '' : savedRuleLabel(channel);
  const message = operationalMessages[channel];
  const state = access?.channels?.[channel];
  if (!access || !state)
    return {
      status: { label: '', ready: false, pending: false },
      operational: { label: 'Ativar IA', disabled: true, message },
      rows: [],
      savedRule,
      form,
    };
  return {
    status: {
      label: state.can_operate
        ? 'IA ativa'
        : state.enabled
          ? 'IA interrompida'
          : state.ready
            ? 'IA pausada'
            : 'Com pendências',
      ready: state.can_operate,
      pending: !state.ready,
    },
    operational: {
      label: state.enabled ? 'Pausar IA' : 'Ativar IA',
      disabled:
        onboardingBusy ||
        (!state.enabled &&
          (!state.ready ||
            !access.can_prepare ||
            (attendanceOffersVertical()
              ? attendanceOffersView()?.dirty === true
              : hasPendingRule(channel)))),
      message,
    },
    rows: readinessRows(channel, state, access.modules?.agenda === true),
    savedRule,
    form,
  };
}

const activationActions: AttendanceActions = {
  onSelect: selectAttendanceChannel,
  onOperate: (channel) => void operateChannel(channel),
  onRule: channelFormActions.rule,
  onAllowCatalog: channelFormActions.allowCatalog,
  onTyping: channelFormActions.typing,
  onSave: channelFormActions.save,
  onEditRule: channelFormActions.editRule,
  onOffersChange: changeAttendanceOffers,
  onPreferencesChange: changeAttendancePreferences,
  onPreferencesSave: () => void saveAttendancePreferences(),
  onOffersSave: () => void saveAttendanceOffers(),
  onOrdersSaved: () => void loadOnboarding(),
  onOpenTab: (tab) => selectNavigationTab(tab),
  onTestAsCustomer: focusAttendanceSimulation,
};

/** Desenha o Atendimento inteiro a partir do acesso do negócio e do formulário de cada canal. */
export function refreshAttendanceControls() {
  const root = dashboardMounts.activationRoot;
  if (!root) return;
  const access = currentAccess.value;
  const active = attendanceChannels.filter((channel) => access?.channels?.[channel]?.can_operate);
  const ordersActive = Boolean(access && businessVerticals(access).includes('orders'));
  mountScreen(
    root,
    h(AttendanceScreen, {
      state: {
        visible: Boolean(access) && currentUser.value?.canManageWorkspace === true,
        statusText: active.length
          ? 'Atendimento automático ativo em ' +
            active.map((channel) => channelNames[channel]).join(' e ') +
            '.'
          : '',
        selected: attendanceChannel.value,
        teamStructure: teamStructure.value,
        ...(ordersActive
          ? {
              ordersAttendance: {
                isSecondary: access?.vertical !== 'orders',
                isSolo: teamStructure.value === 'solo',
              },
            }
          : {}),
        quotesAttendance: access?.vertical === 'quotes',
        secondaryReadiness: access?.secondary_readiness,
        preferences:
          attendanceOffersView()?.selection.updated_at ||
          access?.vertical === 'orders' ||
          access?.vertical === 'quotes'
            ? attendancePreferencesView()
            : undefined,
        ...(attendanceOffersVertical()
          ? {
              offers: {
                view: attendanceOffersView(),
                error: attendanceOffersError(),
                active: attendanceChannels.some((channel) => access?.channels[channel]?.enabled),
              },
            }
          : {}),
        channels: {
          whatsapp: channelView('whatsapp', access),
          instagram: channelView('instagram', access),
        },
      },
      actions: activationActions,
      refs: activationRefs,
    }),
  );
}

export function renderOnboarding() {
  const access = currentAccess.value;
  refreshAttendanceSimulation();
  if (!access) return;
  refreshAttendanceControls();
  applyCommercialLocks();
  syncWorkspaceGatingUI();
  if (activePhone.value) chatHooks.refresh();
}

export function leaveAttendancePage() {
  attendanceVersion++;
}

async function operateChannel(channel: SupportedChannel) {
  const access = currentAccess.value;
  const trigger = activationRefs.operational[channel];
  if (
    !trigger ||
    trigger.disabled ||
    onboardingBusy ||
    !access ||
    !currentUser.value?.canManageWorkspace
  )
    return;
  const enabled = !access.channels[channel].enabled;
  const workspace = ruleWorkspace();
  const version = attendanceVersion;
  const inWorkspace = () => workspace === ruleWorkspace();
  const isCurrent = () =>
    inWorkspace() && version === attendanceVersion && document.body.dataset.view === 'atendimento';
  const announce = (text: string) => {
    operationalMessages[channel] = text;
    refreshAttendanceControls();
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
      currentAccess.value = data.access;
      renderOnboarding();
    }
    if (!response.ok) {
      if (response.status === 409) {
        const state = data.access?.channels?.[channel];
        if (isCurrent() && !hasPendingRule(channel))
          void loadRuleChannels(Boolean(attendanceOffersVertical()));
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
        await apiFetch(endpoint + '?channel=' + channel, { headers, cache: 'no-store' }),
      );
      if (!isCurrent()) return;
      const account = snapshot.access?.channels?.[channel]?.account_label || channelNames[channel];
      reviewId = snapshot.review?.id;
      if (!reviewId || snapshot.review?.channel !== channel)
        throw new Error('Não foi possível confirmar a conta deste canal.');
      const confirmed = await confirmAction({
        title: 'Ativar IA no ' + channelNames[channel] + '?',
        message: 'A IA começará a responder às próximas mensagens reais de ' + account + '.',
        action: 'Ativar IA',
        opener: trigger,
      });
      if (!confirmed || !isCurrent()) return;
      if (hasPendingRule(channel)) {
        announce('Salve a regra escolhida antes de ativar a IA.');
        return;
      }
    }
    await requestOperation(
      await apiFetch(endpoint, {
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
          : error instanceof Error && error.message
            ? error.message
            : 'Não foi possível atualizar o atendimento automático.',
      );
  } finally {
    onboardingBusy = false;
    renderOnboarding();
    if (isCurrent() && !trigger.disabled && attendanceChannel.value === channel)
      trigger.focus({ preventScroll: true });
  }
}

export function applyCommercialLocks() {
  const access = currentAccess.value;
  if (!access) return;
  chatHooks.refresh();
  renderAgendaBlocks();
}

// Redesenha quando o acesso, a conta ou o modo da equipe mudam (e já desenha ao carregar).
if (typeof document !== 'undefined')
  effect(() => {
    void currentAccess.value;
    void currentUser.value;
    void teamStructure.value;
    refreshAttendanceControls();
  });
