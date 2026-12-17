import { businessVerticals, firstOfferTab } from '../../shared/business-presets';
import { updateAddress } from '../core/dashboard-location';
import { dashboardMounts } from '../dashboard/mounts';
import {
  activePhone,
  attendanceChannel,
  currentAccess,
  currentUser,
  sidebarOnboardingNotice,
  teamStructure,
  usesBusinessAttendance,
} from '../core/state';
import { onboardingRoutes } from '../../app/workspace/onboarding-contract';
import {
  attendanceActivationRoutes,
  type AttendanceActivationConflict,
} from '../../attendance/profiles/activation-contract';
import { callApi } from '../core/api-client';
import { ApiError, handleRevokedResponse } from '../core/fetch';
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
  readinessAction,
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
import {
  type AttendanceReadinessRow,
  type ReadinessBlocker,
  ownOffersWords,
} from '../attendance/attendance-readiness-rows';
import {
  attendanceProfileActions,
  attendanceProfilesView,
} from '../attendance/attendance-profiles-state';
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
let onboardingBusy = false;
let onboardingRequestId = 0;
let onboardingRequests = 0;
export async function loadOnboarding({ background = false } = {}) {
  if (background && (onboardingRequests || onboardingBusy)) return false;
  const requestId = ++onboardingRequestId;
  onboardingRequests++;
  let networkFailure = false;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const { access } = await callApi(onboardingRoutes.access, {
      signal: controller.signal,
    }).catch((error: unknown) => {
      networkFailure = !(error instanceof ApiError);
      throw error;
    });
    if (requestId !== onboardingRequestId) return false;
    const hadHistory = currentAccess.value?.can_read_history;
    currentAccess.value = access;
    renderOnboarding();
    setOnboardingRefreshNotice('');
    if (!hadHistory && currentAccess.value?.can_read_history) {
      startPolling();
      if (document.body.dataset.view === 'conversas') {
        await chatHooks.loadConversations(false);
      }
    }
    return true;
  } catch (error) {
    if (requestId !== onboardingRequestId) return false;
    const status = error instanceof ApiError ? error.status : 0;
    const denied = status === 401 || status === 403;
    if (denied && handleRevokedResponse(status, (error as ApiError).code, true)) return false;
    const temporary =
      networkFailure || controller.signal.aborted || status === 429 || status >= 500;
    if (background && temporary) {
      setOnboardingRefreshNotice(
        'Atualização automática temporariamente indisponível. Seus dados em edição foram mantidos. Tentaremos novamente.',
      );
    } else {
      const message =
        status === 401
          ? 'Sua sessão expirou. Entre novamente para continuar.'
          : status === 403
            ? 'Seu acesso à conta está indisponível. Entre novamente para verificar.'
            : temporary
              ? 'Não foi possível atualizar o status da conta. Verifique sua conexão e tente novamente.'
              : 'Não foi possível verificar o status da conta. Recarregue a página para tentar novamente.';
      showToast(message, 'rose');
    }
    if (!temporary && !denied) reportError('[ONBOARDING_REFRESH]', error);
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
    updateAddress({ canal: selected });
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
      title: sharedOffers
        ? 'Ofertas do atendimento'
        : usesBusinessAttendance()
          ? 'Como atender'
          : 'Regra do canal',
      detail: state.rule?.name,
    },
  ];
  if (state.requires_catalog)
    items.push({ key: 'bookable_offer', title: 'Serviços para agendamento' });
  const ownOffers = ownOffersWords(currentAccess.value);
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
    const action = readinessAction(key, channel, currentAccess.value);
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
    if (usesBusinessAttendance())
      return {
        label: 'Ver como atender',
        onClick: () => focusControl('attendanceSectionTab-how'),
      };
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

// Montadas só ao desenhar: este módulo e os do Atendimento se importam entre si, e ler as ações
// deles durante a carga dependeria da ordem em que o navegador avalia cada um.
const activationActions = (): AttendanceActions => ({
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
  onOpenOffer: (itemId) => {
    const tab =
      firstOfferTab(currentAccess.value?.preset_id) ??
      (attendanceOffersVertical() === 'store' ? 'produtos' : 'servicos');
    selectNavigationTab(tab, { ...(itemId ? { itemId } : {}), returnTo: 'atendimento' });
  },
  onOrdersSaved: () => void loadOnboarding(),
  onOpenTab: (tab) => selectNavigationTab(tab),
  onTestAsCustomer: focusAttendanceSimulation,
  ...attendanceProfileActions,
});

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
        profiles: attendanceProfilesView(),
        ...(ordersActive
          ? {
              ordersAttendance: {
                isSecondary: access?.vertical !== 'orders',
                isSolo: teamStructure.value === 'solo',
              },
            }
          : {}),
        quotesAttendance: access?.vertical === 'quotes',
        usesRules: !usesBusinessAttendance(),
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
      actions: activationActions(),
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
  const connection = access.channels[channel].connection;
  if (!connection) {
    operationalMessages[channel] = 'Conecte este canal antes de ativar a IA.';
    refreshAttendanceControls();
    return;
  }
  const workspace = ruleWorkspace();
  const version = attendanceVersion;
  const inWorkspace = () => workspace === ruleWorkspace();
  const isCurrent = () =>
    inWorkspace() && version === attendanceVersion && document.body.dataset.view === 'atendimento';
  const fallbackError = 'Não foi possível atualizar o atendimento automático.';
  const announce = (text: string) => {
    operationalMessages[channel] = text;
    refreshAttendanceControls();
  };
  announce('');
  onboardingBusy = true;
  renderOnboarding();

  const applyAccess = (next: WorkspaceAccess | undefined) => {
    if (!next || !inWorkspace()) return;
    onboardingRequestId++;
    currentAccess.value = next;
    renderOnboarding();
  };
  /** Toda resposta traz o acesso atualizado, inclusive a recusa 409. */
  async function settleOperation<T extends { access: WorkspaceAccess }>(pending: Promise<T>) {
    try {
      const data = await pending;
      applyAccess(data.access);
      return data;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const conflicted = (error.payload as AttendanceActivationConflict | null)?.access;
      applyAccess(conflicted);
      if (error.status !== 409) throw error;
      if (isCurrent() && !hasPendingRule(channel)) void loadRuleChannels(usesBusinessAttendance());
      throw new Error(
        conflicted?.channels[channel].blockers.length
          ? 'Confira as pendências atualizadas neste quadro antes de ativar a IA.'
          : 'O canal mudou. Confira este quadro e tente novamente.',
      );
    }
  }

  try {
    let reviewId: string | undefined;
    if (enabled) {
      const snapshot = await settleOperation(
        callApi(attendanceActivationRoutes.review, {
          query: { channelAccountId: String(connection.channelAccountId) },
          workspaceSlug: workspace,
          fallbackError,
        }),
      );
      if (!isCurrent()) return;
      if (
        snapshot.channelAccountId !== connection.channelAccountId ||
        snapshot.aiVersion !== connection.aiVersion ||
        snapshot.connectionVersion !== connection.connectionVersion ||
        snapshot.profile.id !== connection.attendanceId ||
        snapshot.profile.revision !== connection.profileRevision
      )
        throw new Error('A conexão mudou. Atualize a página antes de ativar.');
      const account =
        snapshot.access.channels[channel].account_label ||
        access.channels[channel].account_label ||
        channelNames[channel];
      reviewId = snapshot.review.id;
      if (!reviewId || snapshot.review.channel !== channel)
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
    await settleOperation(
      callApi(attendanceActivationRoutes.toggle, {
        workspaceSlug: workspace,
        body: {
          channelAccountId: connection.channelAccountId,
          enabled,
          expectedConnectionVersion: connection.connectionVersion,
          expectedAiVersion: connection.aiVersion,
          ...(reviewId ? { reviewId } : {}),
        },
        fallbackError,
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
            : fallbackError,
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
