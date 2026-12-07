import { dashboardMounts } from '../dashboard/mounts';
import { loadBusinessConfig } from '../business/business-page';
import { loadOnboarding } from '../onboarding/onboarding-page';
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
import { currentUser, currentCatalog, professionals, currentAccess } from '../core/state';
import { reportError } from '../core/report';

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

function buildCards(): ProfessionalCard[] {
  const services = catalogServices(currentCatalog.value);
  const showSchedule =
    !currentAccess.value ||
    currentAccess.value.vertical === 'agenda' ||
    currentAccess.value.modules?.agenda === true;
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
    const roles = showSchedule ? ['Atende clientes', 'Recebe conversas'] : ['Recebe conversas'];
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
      roles,
      showSchedule,
    };
  });
}

function drawScreen() {
  const root = dashboardMounts.professionalsRoot;
  if (!root) return;
  const access = currentAccess.value;
  screen.showAgendaBackLink =
    !access || access.vertical === 'agenda' || access.modules?.agenda === true;
  screen.showAccountTeamLink = !isTeamPortal();
  mountScreen(root, h(ProfessionalsScreen, { state: { ...screen }, actions }));
}

function drawModal() {
  const root = dashboardMounts.professionalsModalRoot;
  if (!root) return;
  const access = currentAccess.value;
  const agendaAllowed = !access || access.modules?.agenda === true;
  const canManage = !currentUser.value || currentUser.value.canManageWorkspace === true;
  modal.disabled = !agendaAllowed || !canManage;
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
      await Promise.all([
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
  return {
    editing: Boolean(prof),
    name: prof?.name || '',
    croCrm: prof?.cro_crm || '',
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
  if (
    !currentUser.value?.canManageWorkspace ||
    currentAccess.value?.modules?.agenda !== true ||
    activeDialog
  )
    return;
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
  const wasSolo = !id && professionals.value.filter((item) => item.active).length === 1;
  const updateServices = !previous || values.servicesChanged;
  const catalogScope = { mode: 'only', ids: values.serviceIds };

  const issues: Parameters<typeof import('../ui/form-ui').showFieldErrors>[0] = [];
  if (!values.name) {
    issues.push({
      field: values.nameInput,
      message: 'Informe o nome do profissional.',
      resolved: () => !!values.nameInput.value.trim(),
    });
  }
  if (!values.workingDays.length) {
    issues.push({
      field: values.firstWorkDayInput,
      message: 'Selecione pelo menos um dia de atendimento.',
      resolved: () =>
        Array.from(values.form.elements).some(
          (el) => el instanceof HTMLInputElement && el.name === 'profWorkDay' && el.checked,
        ),
    });
  }
  if (values.startHour >= values.endHour) {
    issues.push({
      field: values.endHourInput,
      message: 'Informe um horário posterior ao início.',
      resolved: () => values.startHourInput.value < values.endHourInput.value,
    });
  }
  if (values.hasBreak) {
    if (!values.breakStart) {
      issues.push({
        field: values.breakStartInput,
        message: 'Informe o início do almoço.',
        resolved: () => !!values.breakStartInput.value,
      });
    }
    if (!values.breakEnd) {
      issues.push({
        field: values.breakEndInput,
        message: 'Informe o fim do almoço.',
        resolved: () => !!values.breakEndInput.value,
      });
    }
    if (values.breakStart && values.breakEnd && values.breakStart >= values.breakEnd) {
      issues.push({
        field: values.breakEndInput,
        message: 'Informe um fim de intervalo posterior ao início.',
        resolved: () => values.breakStartInput.value < values.breakEndInput.value,
      });
    }
    if (values.breakStart && values.breakStart < values.startHour) {
      issues.push({
        field: values.breakStartInput,
        message: 'O almoço deve começar dentro do horário de atendimento.',
        resolved: () => values.breakStartInput.value >= values.startHourInput.value,
      });
    }
    if (values.breakEnd && values.breakEnd > values.endHour) {
      issues.push({
        field: values.breakEndInput,
        message: 'O almoço deve terminar dentro do horário de atendimento.',
        resolved: () => values.breakEndInput.value <= values.endHourInput.value,
      });
    }
  }
  if (!showFieldErrors(issues)) return;
  formError(values.form);

  dialog.saving = true;
  modal.saving = true;
  drawModal();
  const workspace = currentUser.value?.tenantId;

  try {
    const res = await apiFetch('/api/professionals', {
      method: id ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        name: values.name,
        croCrm: values.croCrm,
        workingDays: values.workingDays,
        startHour: values.startHour,
        endHour: values.endHour,
        breakStart: values.breakStart,
        breakEnd: values.breakEnd,
        catalogScope: updateServices ? catalogScope : undefined,
        expectedCatalogScope:
          updateServices && previous ? { scope: previous.catalog_scope_json ?? null } : undefined,
        color: values.color,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erro ao salvar profissional.');

    dialog.saving = false;
    if (activeDialog === dialog) closeProfessionalsModal();
    if (workspace !== currentUser.value?.tenantId) return;
    if (dialog.onCreated) {
      await dialog.onCreated(data.id);
    } else if (document.body.dataset.view === professionalsView) {
      const restoreFocus = document.activeElement?.isSameNode(dialog.opener);
      await loadProfessionals();
      if (wasSolo && professionals.value.filter((item) => item.active).length >= 2) {
        const allowChoice = await confirmAction({
          title: 'Agora vocês são duas pessoas',
          message: 'Quer que os clientes escolham com quem marcar?',
          action: 'Sim, deixar escolher',
          cancel: 'Não precisa',
        });
        showToast(
          allowChoice
            ? 'Pronto! Agora a equipe aparece no menu e os clientes podem escolher com quem marcar.'
            : 'Pronto! A equipe já aparece no menu e a IA busca o próximo horário livre.',
          'emerald',
        );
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
      title: 'Excluir profissional?',
      message: 'O cadastro será removido da equipe.',
      action: 'Excluir profissional',
      danger: true,
    },
    async () => {
      try {
        const res = await apiFetch('/api/professionals?id=' + id, { method: 'DELETE' });
        if (!res.ok)
          throw new Error(
            (await res.json().catch(() => ({}))).error || 'Falha ao excluir profissional.',
          );

        await loadProfessionals();
        showToast('Profissional excluído!', 'emerald');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Erro ao excluir profissional.', 'rose');
      }
    },
  );
}

const actions: ProfessionalsScreenActions = {
  onCreate: (opener) => openProfessionalsModal({ opener }),
  onRetry: () => void loadProfessionals(),
  onOpenAccountTeam: () => selectNavigationTab('equipe'),
  onEdit: (id, opener) => openProfessionalsModal({ opener, professionalId: id }),
  onToggle: (id, nextActive) => void toggleProfessionalActive(id, nextActive),
  onDelete: (id) => void handleDeleteProfessional(id),
};

registerScreen(professionalsView, loadProfessionals);
registerProfessionalsHooks({
  loadProfessionals,
  openProfessionalsModal,
  closeProfessionalsModal,
});

drawScreen();
drawModal();
