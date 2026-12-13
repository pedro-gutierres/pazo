import { dashboardMounts } from '../dashboard/mounts';
import { loadBusinessConfig } from '../business/business-page';
import { configApi } from '../business/config-api';
import { loadOnboarding } from '../onboarding/onboarding-page';
import { loadSidebarWorkspaces } from '../core/workspaces';
import { loadAgendaBlocks } from './agenda-blocks';
import { confirmAction, runConfirmedAction } from '../ui/confirmation-ui';
import { formError, showFieldErrors } from '../ui/form-ui';
import { refresh as refreshControls, close as closeControls } from '../ui/ui';
import { apiFetch, apiJson } from '../core/fetch';
import type { ProfessionalsListResponse } from '../../agenda/agenda-contract';
import {
  catalogServices,
  professionalOffers,
  professionalScope,
} from '../../catalog/catalog-contract';
import { h } from 'preact';
import type { ProfessionalRecord } from '../../shared/types';
import {
  agendaServices,
  PROF_WEEKDAY_SHORT,
  parseProfWorkingDays,
  sanitizeHexColor,
} from './agenda-state';
import type { ProfessionalCard } from './professional-cards';
import {
  defaultProfessionalInitial,
  type ProfessionalFormValues,
  ProfessionalModal,
  type ProfessionalModalInitial,
  type ProfessionalModalState,
  ProfessionalsScreen,
  type ProfessionalsScreenActions,
  type ProfessionalsScreenState,
} from './professionals-screen';
import { mountScreen } from '../components';
import {
  agendaHooks,
  type ProfessionalDialogOptions,
  registerProfessionalsHooks,
} from '../core/agenda-hooks';
import { showToast } from '../core/feedback';
import { registerScreen } from '../core/screens';
import { catalogApi } from '../catalog/catalog-api';
import { isTeamPortal, selectNavigationTab } from '../core/router';
import { registerPendingEdit } from '../core/pending-edits';
import { dashboardContext } from '../core/context';
import {
  currentUser,
  currentCatalog,
  currentConfig,
  professionals,
  currentAccess,
} from '../core/state';
import { reportError } from '../core/report';
import {
  connectIntegration,
  disconnectIntegration,
  integrationsState,
  loadIntegrations,
  takeLoginResult,
} from '../channels/integrations-panel';

const professionalsView = 'pessoas';
let professionalLoad = 0;

type ActiveDialog = ProfessionalDialogOptions & {
  professional?: ProfessionalRecord;
  saving: boolean;
  seq: number;
};

let activeDialog: ActiveDialog | undefined;
let dialogSeq = 0;

const screen: ProfessionalsScreenState = {
  loading: true,
  failed: false,
  status: '',
  items: [],
  showAgendaBackLink: true,
  showAccountTeamLink: false,
};

const modal: ProfessionalModalState = {
  open: false,
  seq: 0,
  saving: false,
  disabled: false,
  healthModule: false,
  color: '#10b981',
  hasBreak: false,
  initial: defaultProfessionalInitial,
};

const ROLE_LABELS: Record<'resource' | 'handoff', string> = {
  resource: 'Atende clientes',
  handoff: 'Recebe conversas',
};

function hasAgendaSchedule(): boolean {
  const access = currentAccess.value;
  return !access || access.vertical === 'agenda' || access.modules?.agenda === true;
}

/** Ligação do Google de cada pessoa com agenda (só quando o Google está disponível). */
function googleByPerson() {
  const google = integrationsState.value.integrations.find(
    (item) => item.provider === 'google_calendar',
  );
  return new Map(
    (google?.people ?? []).map((person) => [
      person.person_id,
      { status: person.status, account: person.account },
    ]),
  );
}

function buildCards(): ProfessionalCard[] {
  const services = catalogServices(currentCatalog.value);
  const showSchedule = hasAgendaSchedule();
  const google = googleByPerson();
  return professionals.value.map((p) => {
    const days = parseProfWorkingDays(p.working_days)
      .map((d) => PROF_WEEKDAY_SHORT[d] || '')
      .filter(Boolean)
      .join(', ');
    const scope = professionalScope(p);
    const offers = services.filter(
      (item) => item.checked !== false && professionalOffers(scope, item.id),
    );
    const breakText =
      p.break_start && p.break_end ? ' · Almoço ' + p.break_start + '–' + p.break_end : '';
    const rawRoles = p.roles?.length
      ? p.roles
      : showSchedule
        ? (['resource', 'handoff'] as const)
        : (['handoff'] as const);
    const roles = rawRoles
      .filter((role) => showSchedule || role !== 'resource')
      .map((role) => ROLE_LABELS[role]);
    return {
      id: Number(p.id),
      name: p.name,
      color: sanitizeHexColor(p.color),
      credential: p.cro_crm || '',
      active: Boolean(p.active),
      days: days || 'Dias não definidos',
      hours: (p.start_hour || '08:00') + ' às ' + (p.end_hour || '18:00') + breakText,
      services:
        scope.mode === 'all' && !scope.ids.length
          ? 'Todos os serviços'
          : offers.length === 1
            ? '1 serviço'
            : offers.length
              ? offers.length + ' serviços'
              : 'Nenhum serviço',
      roles: roles.length ? roles : [ROLE_LABELS.handoff],
      showSchedule,
      google: google.get(Number(p.id)),
    };
  });
}

function drawScreen() {
  const root = dashboardMounts.professionalsRoot;
  if (!root) return;
  screen.showAgendaBackLink = hasAgendaSchedule();
  screen.showAccountTeamLink = !isTeamPortal();
  mountScreen(root, h(ProfessionalsScreen, { state: { ...screen }, actions }));
}

function drawModal() {
  const root = dashboardMounts.professionalsModalRoot;
  if (!root) return;
  const access = currentAccess.value;
  const canManage = !currentUser.value || currentUser.value.canManageWorkspace === true;
  modal.disabled = !canManage;
  modal.showSchedule = hasAgendaSchedule();
  modal.healthModule = access?.modules?.health === true;
  mountScreen(
    root,
    h(ProfessionalModal, {
      state: { ...modal },
      actions: {
        onClose: () => closeProfessionalsModal(),
        onColor: (color) => {
          modal.color = sanitizeHexColor(color);
          drawModal();
        },
        onHasBreak: (hasBreak) => {
          modal.hasBreak = hasBreak;
          drawModal();
        },
        onSubmit: (values) => void handleSaveProfessional(values),
      },
    }),
  );
}

export async function loadProfessionals() {
  const request = ++professionalLoad;
  const scope = currentUser.value?.tenantId;
  const management = document.body.dataset.view === professionalsView;
  const isCurrent = () => request === professionalLoad && scope === currentUser.value?.tenantId;

  if (management) {
    screen.loading = true;
    screen.failed = false;
    screen.status = 'Carregando profissionais…';
    drawScreen();
  }

  try {
    if (management) {
      const loginNotice = takeLoginResult();
      if (loginNotice) showToast(loginNotice);
      await Promise.all([
        loadIntegrations(),
        loadBusinessConfig(),
        catalogApi
          .list(scope || '')
          .then((result) => {
            if (!isCurrent()) return;
            currentCatalog.value = result.items.map(
              ({ eligible, pending, professional_ids, ...item }) => item,
            );
          })
          .catch(() => {}),
      ]);
    }
    if (!isCurrent()) return;
    const data = await apiJson<ProfessionalsListResponse>(
      '/api/professionals',
      undefined,
      'Não foi possível carregar os profissionais.',
    );
    if (!isCurrent()) return;
    professionals.value = Array.isArray(data.professionals) ? data.professionals : [];
    agendaServices.value = Array.isArray(data.services) ? data.services : [];

    const badge = dashboardMounts.profCountBadge;
    if (badge) {
      badge.textContent = String(professionals.value.filter((p) => Boolean(p.active)).length);
    }

    agendaHooks.refreshServiceOptions();
    if (document.body.dataset.view === professionalsView) {
      screen.loading = false;
      screen.failed = false;
      screen.items = buildCards();
      screen.status = professionals.value.length ? '' : 'Nenhum profissional cadastrado.';
      drawScreen();
      void loadOnboarding();
      return;
    }
    if (document.body.dataset.view !== 'agenda') return;
    await loadAgendaBlocks();
    if (!isCurrent() || document.body.dataset.view !== 'agenda') return;
    agendaHooks.refreshAgenda();
    await loadOnboarding();
  } catch (err) {
    if (isCurrent() && document.body.dataset.view === professionalsView) {
      screen.items = [];
      screen.status = 'Não foi possível carregar os profissionais.';
      screen.failed = true;
      drawScreen();
    }
    reportError('Erro ao carregar profissionais:', err);
  }
}

function buildModalInitial(prof?: ProfessionalRecord): ProfessionalModalInitial {
  const services = catalogServices(currentCatalog.value);
  const scope = prof ? professionalScope(prof) : { mode: 'only' as const, ids: [] };
  const showSchedule = hasAgendaSchedule();
  return {
    editing: Boolean(prof),
    name: prof?.name || '',
    croCrm: prof?.cro_crm || '',
    roles: prof?.roles?.length
      ? [...prof.roles]
      : showSchedule
        ? ['resource', 'handoff']
        : ['handoff'],
    color: sanitizeHexColor(prof?.color || '#10b981'),
    workingDays: prof ? parseProfWorkingDays(prof.working_days) : [1, 2, 3, 4, 5],
    startHour: prof?.start_hour || '08:00',
    endHour: prof?.end_hour || '18:00',
    hasBreak: Boolean(prof?.break_start || prof?.break_end),
    breakStart: prof?.break_start || '',
    breakEnd: prof?.break_end || '',
    services: services.map(({ id, name }) => ({
      id,
      name,
      selected: professionalOffers(scope, id),
    })),
  };
}

export function openProfessionalsModal(options: ProfessionalDialogOptions) {
  if (!currentUser.value?.canManageWorkspace || activeDialog) return;
  const prof = options.professionalId
    ? professionals.value.find((p) => Number(p.id) === options.professionalId)
    : undefined;
  if (options.professionalId && !prof) return;

  const seq = ++dialogSeq;
  const initial = buildModalInitial(prof);
  activeDialog = { ...options, professional: prof, saving: false, seq };
  modal.open = true;
  modal.seq = seq;
  modal.saving = false;
  modal.color = initial.color;
  modal.hasBreak = initial.hasBreak;
  modal.initial = initial;
  drawModal();
}

export function closeProfessionalsModal(restoreFocus = true) {
  const dialog = activeDialog;
  if (!dialog || (dialog.saving && restoreFocus)) return;
  activeDialog = undefined;
  modal.open = false;
  modal.saving = false;
  drawModal();
  closeControls();
  refreshControls();
  if (restoreFocus && dialog.opener.isConnected) dialog.opener.focus();
}

async function toggleProfessionalActive(id: number, nextActive: boolean) {
  try {
    const res = await apiFetch('/api/professionals', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: Number(id), active: Boolean(nextActive) }),
    });
    if (!res.ok)
      throw new Error(
        (await res.json().catch(() => ({}))).error || 'Falha ao atualizar status do profissional.',
      );
    await loadProfessionals();
    showToast(nextActive ? 'Profissional ativado!' : 'Profissional pausado!', 'emerald');
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Erro ao alterar status.', 'rose');
  }
}

async function handleSaveProfessional(values: ProfessionalFormValues) {
  const dialog = activeDialog;
  if (!dialog || dialog.saving) return;
  const id = dialog.professionalId;
  const previous = dialog.professional;
  const showSchedule = hasAgendaSchedule();
  const wasSolo = !id && professionals.value.filter((item) => item.active).length === 1;
  const updateServices = showSchedule && (!previous || values.servicesChanged);
  const catalogScope = { mode: 'only', ids: values.serviceIds };

  const issues: Parameters<typeof import('../ui/form-ui').showFieldErrors>[0] = [];
  if (!values.name) {
    issues.push({
      field: values.nameInput,
      message: 'Informe o nome da pessoa.',
      resolved: () => !!values.nameInput.value.trim(),
    });
  }
  if (showSchedule) {
    if (!values.workingDays.length && values.firstWorkDayInput) {
      issues.push({
        field: values.firstWorkDayInput,
        message: 'Selecione pelo menos um dia de atendimento.',
        resolved: () =>
          Array.from(values.form.elements).some(
            (el) => el instanceof HTMLInputElement && el.name === 'profWorkDay' && el.checked,
          ),
      });
    }
    if (values.startHour >= values.endHour && values.endHourInput && values.startHourInput) {
      const startEl = values.startHourInput;
      const endEl = values.endHourInput;
      issues.push({
        field: endEl,
        message: 'Informe um horário posterior ao início.',
        resolved: () => startEl.value < endEl.value,
      });
    }
    if (values.hasBreak && values.breakStartInput && values.breakEndInput) {
      const bStart = values.breakStartInput;
      const bEnd = values.breakEndInput;
      const startEl = values.startHourInput;
      const endEl = values.endHourInput;
      if (!values.breakStart) {
        issues.push({
          field: bStart,
          message: 'Informe o início do almoço.',
          resolved: () => !!bStart.value,
        });
      }
      if (!values.breakEnd) {
        issues.push({
          field: bEnd,
          message: 'Informe o fim do almoço.',
          resolved: () => !!bEnd.value,
        });
      }
      if (values.breakStart && values.breakEnd && values.breakStart >= values.breakEnd) {
        issues.push({
          field: bEnd,
          message: 'Informe um fim de intervalo posterior ao início.',
          resolved: () => bStart.value < bEnd.value,
        });
      }
      if (values.breakStart && values.breakStart < values.startHour && startEl) {
        issues.push({
          field: bStart,
          message: 'O almoço deve começar dentro do horário de atendimento.',
          resolved: () => bStart.value >= startEl.value,
        });
      }
      if (values.breakEnd && values.breakEnd > values.endHour && endEl) {
        issues.push({
          field: bEnd,
          message: 'O almoço deve terminar dentro do horário de atendimento.',
          resolved: () => bEnd.value <= endEl.value,
        });
      }
    }
  }
  if (!showFieldErrors(issues)) return;
  formError(values.form);

  dialog.saving = true;
  modal.saving = true;
  drawModal();
  const workspace = currentUser.value?.tenantId;

  try {
    const payload = showSchedule
      ? {
          id,
          name: values.name,
          croCrm: values.croCrm,
          roles: values.roles,
          workingDays: values.workingDays,
          startHour: values.startHour,
          endHour: values.endHour,
          breakStart: values.breakStart,
          breakEnd: values.breakEnd,
          catalogScope: updateServices ? catalogScope : undefined,
          expectedCatalogScope:
            updateServices && previous ? { scope: previous.catalog_scope_json ?? null } : undefined,
          color: values.color,
        }
      : {
          id,
          name: values.name,
          croCrm: values.croCrm || undefined,
          roles: values.roles,
        };
    const res = await apiFetch('/api/professionals', {
      method: id ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar pessoa.');

    dialog.saving = false;
    if (activeDialog === dialog) closeProfessionalsModal();
    if (workspace !== currentUser.value?.tenantId) return;
    if (dialog.onCreated) {
      await dialog.onCreated(data.id);
    } else if (document.body.dataset.view === professionalsView) {
      const restoreFocus = document.activeElement?.isSameNode(dialog.opener);
      await loadProfessionals();
      void loadSidebarWorkspaces();
      if (wasSolo && professionals.value.filter((item) => item.active).length >= 2) {
        if (showSchedule) {
          const allowChoice = await confirmAction({
            title: 'Agora vocês são duas pessoas',
            message: 'Quer que os clientes escolham com quem marcar?',
            action: 'Sim, deixar escolher',
            cancel: 'Não precisa',
          });
          const savedChoice = await configApi
            .saveBusiness({ allow_professional_choice: allowChoice })
            .then(async (r) => {
              if (!r.ok) return false;
              const body = await r.json().catch(() => null);
              if (body?.config) currentConfig.value = body.config;
              return true;
            })
            .catch(() => false);
          showToast(
            savedChoice
              ? allowChoice
                ? 'Pronto! Agora a equipe aparece no menu e os clientes podem escolher com quem marcar.'
                : 'Pronto! A equipe já aparece no menu e a IA busca o próximo horário livre.'
              : 'Pessoa adicionada à equipe! Não consegui salvar a preferência de escolha agora.',
            savedChoice ? 'emerald' : 'amber',
          );
        } else {
          showToast('Pronto! Agora a equipe já aparece no menu.', 'emerald');
        }
      } else {
        showToast(id ? 'Pessoa atualizada!' : 'Pessoa adicionada à equipe!', 'emerald');
      }
      if (
        restoreFocus &&
        document.body.dataset.view === professionalsView &&
        document.activeElement?.isSameNode(document.body)
      ) {
        (
          document.getElementById('editProfessional-' + id) ||
          document.getElementById('createProfessional')
        )?.focus();
      }
    } else {
      showToast(id ? 'Pessoa atualizada!' : 'Pessoa adicionada à equipe!', 'emerald');
    }
  } catch (err) {
    if (activeDialog === dialog) {
      formError(
        values.form,
        err instanceof Error ? err.message : 'Erro de comunicação ao salvar profissional.',
      );
    }
  } finally {
    if (dialog.saving) {
      dialog.saving = false;
      if (activeDialog === dialog) {
        modal.saving = false;
        drawModal();
      }
    }
  }
}

async function handleDeleteProfessional(id: number) {
  await runConfirmedAction(
    {
      title: 'Excluir pessoa?',
      message: 'O cadastro será removido da equipe.',
      action: 'Excluir pessoa',
      danger: true,
    },
    async () => {
      try {
        const res = await apiFetch('/api/professionals?id=' + id, { method: 'DELETE' });
        if (!res.ok)
          throw new Error((await res.json().catch(() => ({}))).error || 'Falha ao excluir pessoa.');

        await loadProfessionals();
        void loadSidebarWorkspaces();
        showToast('Pessoa removida da equipe.', 'emerald');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao excluir pessoa.', 'rose');
      }
    },
  );
}

const actions: ProfessionalsScreenActions = {
  onCreate: (opener) => openProfessionalsModal({ opener }),
  onRetry: () => void loadProfessionals(),
  onOpenAccountTeam: () =>
    selectNavigationTab('acessos', { businessId: currentUser.value?.tenantId }),
  onEdit: (id, opener) => openProfessionalsModal({ opener, professionalId: id }),
  onToggle: (id, nextActive) => void toggleProfessionalActive(id, nextActive),
  onDelete: (id) => void handleDeleteProfessional(id),
  onGoogleConnect: (id) => void connectIntegration('google_calendar', id, '#pessoas'),
  onGoogleDisconnect: (id, opener) =>
    void disconnectIntegration('google_calendar', opener, id, () => {
      screen.items = buildCards();
      drawScreen();
    }),
};

registerScreen(professionalsView, loadProfessionals);
registerProfessionalsHooks({
  loadProfessionals,
  openProfessionalsModal,
  closeProfessionalsModal,
});

registerPendingEdit({
  id: 'professional-modal',
  screenKey: professionalsView,
  sectionLabel: 'Ficha da pessoa',
  workspaceSlug: dashboardContext.workspaceSlug || '',
  isDirty: () => Boolean(activeDialog && modal.open),
  isSaving: () => Boolean(activeDialog?.saving),
  canSave: () => false,
  save: async () => false,
  discard: () => closeProfessionalsModal(false),
});
drawScreen();
drawModal();
