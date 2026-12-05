import type { AppointmentConflictResponse } from '../agenda/agenda-contract';
import { applyCommercialLocks } from './onboarding-page';
import { loadAgendaBlocks } from './agenda/blocks';
import { runConfirmedAction } from './confirmation-ui';
import { formError, showFieldErrors } from './form-ui';
import { apiFetch } from './core/fetch';
import { effect } from '@preact/signals';
import { h } from 'preact';
import {
  AgendaCalendarSection,
  AgendaTableSection,
  type AppointmentDetailsState,
  AppointmentDetailsModal,
  AppointmentModal,
  type NewAppointmentModalState,
  type NewAppointmentSubmitPayload,
} from './agenda/agenda-screen';
import {
  agendaServices,
  appointmentLabel,
  buildAgendaItem,
  eligibleProfessionalsForService,
  formatScheduleDateTime,
  getServiceDuration,
  MONTH_NAMES,
  WEEKDAY_NAMES,
} from './agenda/agenda-state';
import type { CalendarDay } from './agenda/agenda-views';
import type { ClientAppointment } from './types';
import { goToChatWithPatient, handleDeleteAppointment } from './agenda/appointment-actions';
import { refreshAttendance } from './agenda/attendance-panel';
import { AgendaReadiness, NewAppointmentButton } from './business/agenda-readiness';
import { agendaMissing, goToTrainingAndHighlightMissing } from './business/readiness';
import { mountScreen } from './components';
import { agendaHooks, registerAgendaHooks } from './core/agenda-hooks';
import { getBrasiliaDateKey, getNowBrasilia } from './core/clock';
import { showToast } from './core/feedback';
import { openConversation } from './core/router';
import {
  activeChannel,
  appointments,
  currentAccess,
  currentConfig,
  currentUser,
  professionals,
} from './core/state';
import { isSoloWorkspace } from './core/workspace-permissions';
import { reportError } from './core/report';

function todayInBrasilia() {
  const now = getNowBrasilia();
  const key = getBrasiliaDateKey(now);
  const [year = now.getFullYear(), month = now.getMonth() + 1] = key.split('-').map(Number);
  return { year, month: month - 1, selectedDate: key };
}

const initial = todayInBrasilia();
const ui = {
  calYear: initial.year,
  calMonth: initial.month,
  calSelectedDate: initial.selectedDate,
  dailyProfessional: '',
  tableSearch: '',
  tableStatus: 'todos',
};

let appointmentRefresh = 0;

/** Primeiro dia do mês (`month` de 0 a 11, pode passar de 11) no formato AAAA-MM-DD. */
function monthStart(year: number, month: number) {
  const date = new Date(Date.UTC(year, month, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** Período que a Agenda precisa: o mês visível e o mês do dia selecionado. */
export function visibleAgendaRange(view: {
  calYear: number;
  calMonth: number;
  calSelectedDate: string;
}) {
  const [year, month] = view.calSelectedDate.split('-').map(Number);
  const months = [
    [view.calYear, view.calMonth],
    [year || view.calYear, (month || view.calMonth + 1) - 1],
  ] as const;
  const starts = months.map(([y, m]) => monthStart(y, m)).sort();
  const ends = months.map(([y, m]) => monthStart(y, m + 1)).sort();
  return {
    from: starts[0] ?? monthStart(view.calYear, view.calMonth),
    to: ends[ends.length - 1] ?? monthStart(view.calYear, view.calMonth + 1),
  };
}
let newModalSeq = 0;
let slotCheckSeq = 0;
let slotCheckKey = '';
let appointmentConversationId: string | undefined;

const newModal: Omit<
  NewAppointmentModalState,
  'canManage' | 'solo' | 'services' | 'professionals'
> = {
  open: false,
  seq: 0,
  saving: false,
  fromInstagram: false,
  patientName: '',
  patientPhone: '',
  serviceId: '',
  professionalId: '',
  date: '',
  hour: '09',
  minute: '00',
  status: 'agendado',
  notes: '',
  slotCheck: { state: 'idle' },
};

const detailsModal: Omit<AppointmentDetailsState, 'solo' | 'professionals' | 'services'> = {
  open: false,
  saving: false,
  appointmentId: null,
  patientName: '-',
  patientPhone: '-',
  procedure: '-',
  duration: '-',
  scheduledAt: '-',
  confirmed: false,
  confirmedByAi: false,
  serviceId: '',
  professionalId: '',
  status: 'agendado',
  notes: '',
};

function resolveDailyProfessional(): string {
  if (isSoloWorkspace()) return '';
  const list = professionals.value;
  return list.some((p) => String(p.id) === ui.dailyProfessional) ? ui.dailyProfessional : '';
}

function drawCalendarAndDaily() {
  const root = document.getElementById('agendaCalendarRoot');
  if (!root) return;
  const solo = isSoloWorkspace();
  const proList = professionals.value;
  const appList = appointments.value;
  const leading = new Date(ui.calYear, ui.calMonth, 1).getDay();
  const totalDays = new Date(ui.calYear, ui.calMonth + 1, 0).getDate();
  const todayStr = getBrasiliaDateKey(getNowBrasilia());
  const days: CalendarDay[] = [];
  for (let day = 1; day <= totalDays; day++) {
    const key = `${ui.calYear}-${String(ui.calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayAppointments = appList.filter((a) => a.scheduled_at?.includes(key));
    days.push({
      key,
      day,
      today: key === todayStr,
      selected: key === ui.calSelectedDate,
      count: dayAppointments.length,
      pending: dayAppointments.some((a) => a.status === 'agendado' || a.status === 'pre_agendado'),
    });
  }

  const [y = ui.calYear, m = ui.calMonth + 1, d = 1] = ui.calSelectedDate.split('-').map(Number);
  const selectedDateObj = new Date(y, (m || 1) - 1, d || 1);
  const weekday = WEEKDAY_NAMES[selectedDateObj.getDay()] || '';
  const dailyTitle = `${weekday}, ${d} de ${MONTH_NAMES[(m || 1) - 1]} de ${y}`;
  const selectedProf = resolveDailyProfessional();
  const dailyItems = appList
    .filter(
      (a) =>
        a.scheduled_at?.includes(ui.calSelectedDate) &&
        (!selectedProf || String(a.professional_id) === selectedProf),
    )
    .map((a) => buildAgendaItem(a, 'Consulta', proList, solo));

  mountScreen(
    root,
    h(AgendaCalendarSection, {
      state: {
        monthTitle: `${MONTH_NAMES[ui.calMonth]} de ${ui.calYear}`,
        leading,
        days,
        dailyTitle,
        dailyItems,
        dailyProfessional: selectedProf,
        professionals: proList.map((p) => ({ id: Number(p.id), name: String(p.name) })),
        solo,
      },
      actions: {
        onPrevMonth: () => navigateMonth(-1),
        onToday: () => goToToday(),
        onNextMonth: () => navigateMonth(1),
        onSelectDay: (dateKey) => {
          ui.calSelectedDate = dateKey;
          drawCalendarAndDaily();
        },
        onDailyProfessional: (professionalId) => {
          ui.dailyProfessional = professionalId;
          drawCalendarAndDaily();
        },
        onDetails: (id) => openAppointmentDetailsModal(id),
        onConversation: (id) => openAppointmentConversation(id),
        onDelete: (id) => void handleDeleteAppointment(id),
      },
    }),
  );
}

function drawTable() {
  const root = document.getElementById('agendaTableRoot');
  if (!root) return;
  const solo = isSoloWorkspace();
  const proList = professionals.value;
  const search = ui.tableSearch.toLowerCase().trim();
  const filter = ui.tableStatus || 'todos';
  const filtered = appointments.value.filter((a) => {
    const matchSearch =
      (a.patient_name || '').toLowerCase().includes(search) ||
      (a.procedure || '').toLowerCase().includes(search) ||
      (a.professional_name || '').toLowerCase().includes(search) ||
      (a.contact_wa_id || '').includes(search);
    const matchStatus =
      filter === 'todos' ||
      (filter === 'agendado'
        ? a.status === 'agendado' || a.status === 'pre_agendado'
        : a.status === filter);
    return matchSearch && matchStatus;
  });

  mountScreen(
    root,
    h(AgendaTableSection, {
      state: {
        search: ui.tableSearch,
        status: ui.tableStatus,
        items: filtered.map((a) => buildAgendaItem(a, 'Avaliação Inicial', proList, solo)),
      },
      actions: {
        onSearch: (value) => {
          ui.tableSearch = value;
          drawTable();
        },
        onStatus: (value) => {
          ui.tableStatus = value;
          drawTable();
        },
        onDetails: (id) => openAppointmentDetailsModal(id),
      },
    }),
  );
}

function pickProfessionalForService(serviceId: string, preferred: string): string {
  const eligible = eligibleProfessionalsForService(serviceId, '', professionals.value);
  if (preferred && eligible.some((p) => String(p.id) === preferred)) return preferred;
  const first = eligible[0];
  if (isSoloWorkspace() && first) return String(first.id);
  return '';
}

function resetSlotCheck() {
  slotCheckKey = '';
  slotCheckSeq += 1;
  newModal.slotCheck = { state: 'idle' };
}

/** Consulta o servidor para saber se o horário escolhido está livre na agenda inteira. */
function refreshSlotCheck(force = false) {
  if (!newModal.open) {
    resetSlotCheck();
    return;
  }
  const durStr = getServiceDuration(newModal.serviceId, agendaServices.value);
  const profId = newModal.professionalId ? Number(newModal.professionalId) : null;
  if (!durStr || !profId || !newModal.date) {
    resetSlotCheck();
    return;
  }
  const time = `${newModal.hour}:${newModal.minute}`;
  const key = `${newModal.date}|${time}|${newModal.serviceId}|${profId}`;
  if (!force && key === slotCheckKey) return;
  slotCheckKey = key;
  const reqSeq = ++slotCheckSeq;
  const tenantId = currentUser.value?.tenantId;
  newModal.slotCheck = { state: 'checking' };
  drawModals();

  const params = new URLSearchParams({
    date: newModal.date,
    time,
    serviceId: newModal.serviceId,
    professionalId: String(profId),
  });
  void (async () => {
    try {
      const response = await apiFetch(`/api/appointments/conflict?${params.toString()}`);
      if (reqSeq !== slotCheckSeq || !newModal.open || tenantId !== currentUser.value?.tenantId)
        return;
      if (!response.ok) {
        newModal.slotCheck = {
          state: 'error',
          message:
            'Não foi possível verificar disponibilidade agora. O horário será conferido ao salvar.',
        };
        drawModals();
        return;
      }
      const data = (await response.json()) as AppointmentConflictResponse;
      if (reqSeq !== slotCheckSeq || !newModal.open || tenantId !== currentUser.value?.tenantId)
        return;
      newModal.slotCheck = data.conflict
        ? {
            state: 'conflict',
            reason: data.reason,
            patientName: data.patientName,
            startStr: data.startStr,
            endStr: data.endStr,
          }
        : { state: 'available' };
      drawModals();
    } catch {
      if (reqSeq !== slotCheckSeq || !newModal.open) return;
      newModal.slotCheck = {
        state: 'error',
        message:
          'Não foi possível verificar disponibilidade agora. O horário será conferido ao salvar.',
      };
      drawModals();
    }
  })();
}

function drawModals() {
  const root = document.getElementById('agendaModalsRoot');
  if (!root) return;
  const solo = isSoloWorkspace();
  const canManage = currentUser.value?.canManageWorkspace === true;
  mountScreen(
    root,
    h('div', { class: 'contents' }, [
      h(AppointmentModal, {
        state: {
          ...newModal,
          canManage,
          solo,
          services: agendaServices.value,
          professionals: professionals.value,
        },
        actions: {
          onClose: () => closeAppointmentModal(),
          onChange: (patch) => {
            Object.assign(newModal, patch);
            drawModals();
            if (
              'date' in patch ||
              'hour' in patch ||
              'minute' in patch ||
              'professionalId' in patch ||
              'serviceId' in patch
            ) {
              refreshSlotCheck();
            }
          },
          onServiceChange: (serviceId) => {
            newModal.serviceId = serviceId;
            newModal.professionalId = pickProfessionalForService(
              serviceId,
              newModal.professionalId,
            );
            drawModals();
            refreshSlotCheck();
          },
          onSubmit: (payload) => void handleSaveAppointment(payload),
        },
      }),
      h(AppointmentDetailsModal, {
        state: {
          ...detailsModal,
          solo,
          professionals: professionals.value,
          services: agendaServices.value,
        },
        actions: {
          onClose: () => closeAppointmentDetailsModal(),
          onChange: (patch) => {
            Object.assign(detailsModal, patch);
            drawModals();
          },
          onOpenChat: () => handleDetailOpenChat(),
          onSave: (container) => void handleSaveAppointmentDetails(container),
          onDelete: (container) => void handleDeleteDetailAppointment(container),
        },
      }),
    ]),
  );
}

function drawAll() {
  drawCalendarAndDaily();
  drawTable();
  drawModals();
}

function navigateMonth(offset: number) {
  ui.calMonth += offset;
  if (ui.calMonth < 0) {
    ui.calMonth = 11;
    ui.calYear--;
  } else if (ui.calMonth > 11) {
    ui.calMonth = 0;
    ui.calYear++;
  }
  drawCalendarAndDaily();
  void loadAppointments();
}

function goToToday() {
  const today = todayInBrasilia();
  ui.calYear = today.year;
  ui.calMonth = today.month;
  ui.calSelectedDate = today.selectedDate;
  drawCalendarAndDaily();
  void loadAppointments();
}

export function openAppointmentModal(
  defaultProc = '',
  defaultDate = '',
  defaultTime = '09:00',
  conversationId?: string,
  channel?: 'instagram',
) {
  if (currentAccess.value?.modules?.agenda === false) {
    showToast('A Agenda está desativada.', 'amber');
    return;
  }
  appointmentConversationId = conversationId;
  let defaultHour = '09';
  let defaultMinute = '00';
  if (defaultTime?.includes(':')) {
    const parts = defaultTime.split(':');
    defaultHour = (parts[0] || '09').padStart(2, '0');
    const m = Number.parseInt(parts[1] || '0', 10);
    const snappedM = Math.min(50, Math.floor(m / 10) * 10);
    defaultMinute = String(snappedM).padStart(2, '0');
  }
  const services = agendaServices.value;
  const serviceId = services.some((item) => item.id === defaultProc) ? defaultProc : '';
  Object.assign(newModal, {
    open: true,
    seq: ++newModalSeq,
    saving: false,
    fromInstagram: Boolean(conversationId && channel === 'instagram'),
    patientName: '',
    patientPhone: '',
    serviceId,
    professionalId: pickProfessionalForService(serviceId, ''),
    date: defaultDate || ui.calSelectedDate || new Date().toISOString().slice(0, 10),
    hour: defaultHour,
    minute: defaultMinute,
    status: 'agendado',
    notes: '',
    slotCheck: { state: 'idle' },
  });
  drawModals();
  refreshSlotCheck(true);
  if (conversationId) {
    void agendaHooks.loadProfessionals();
    void loadAppointments();
  }
}

function closeAppointmentModal() {
  appointmentConversationId = undefined;
  newModal.open = false;
  resetSlotCheck();
  drawModals();
}

async function handleSaveAppointment(payload: NewAppointmentSubmitPayload) {
  const patientName = newModal.patientName.trim();
  const contactWaId = newModal.patientPhone.trim();
  const serviceId = newModal.serviceId;
  const soloActiveProf = isSoloWorkspace()
    ? professionals.value.find((p) => Boolean(p.active))
    : null;
  const professionalId = newModal.professionalId
    ? Number(newModal.professionalId)
    : soloActiveProf
      ? Number(soloActiveProf.id)
      : null;
  const dateVal = newModal.date;

  const issues = [
    { field: payload.nameInput, missing: !patientName, message: 'Informe o nome do paciente.' },
    {
      field: payload.phoneInput,
      missing: !newModal.fromInstagram && !contactWaId,
      message: 'Informe o telefone do paciente.',
    },
    { field: payload.serviceSelect, missing: !serviceId, message: 'Selecione o serviço.' },
    {
      field: payload.professionalSelect,
      missing: !professionalId,
      message: 'Selecione o profissional.',
    },
    { field: payload.dateInput, missing: !dateVal, message: 'Selecione a data da consulta.' },
  ]
    .filter((issue) => issue.missing)
    .map(({ field, message }) => ({ field, message, resolved: () => !!field.value.trim() }));
  if (!showFieldErrors(issues)) return;
  formError(payload.form);

  const scheduledAt = `${dateVal} ${newModal.hour}:${newModal.minute}`;
  newModal.saving = true;
  drawModals();

  try {
    const res = await apiFetch('/api/appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        patientName,
        contactWaId,
        serviceId,
        scheduledAt,
        status: newModal.status,
        notes: newModal.notes.trim(),
        professionalId,
        conversationId: appointmentConversationId,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      formError(payload.form, data.error || 'Erro ao salvar agendamento na grade.');
      return;
    }
    closeAppointmentModal();
    await loadAppointments();
    showToast('Agendamento salvo com sucesso!', 'emerald');
  } catch {
    formError(payload.form, 'Erro de comunicação ao salvar agendamento.');
  } finally {
    newModal.saving = false;
    drawModals();
  }
}

function openAppointmentDetailsModal(id: number) {
  const app = appointments.value.find((a) => a.id === id);
  if (!app) return;
  const dur = app.duration || getServiceDuration(app.service_id);
  Object.assign(detailsModal, {
    open: true,
    saving: false,
    appointmentId: id,
    patientName: app.patient_name || '-',
    patientPhone: app.contact_wa_id || '-',
    procedure: appointmentLabel(app, 'Avaliação Inicial'),
    duration: dur ? `${dur} estimada` : 'Tempo padrão',
    scheduledAt: formatScheduleDateTime(app.scheduled_at),
    confirmed: app.status === 'confirmado',
    confirmedByAi: app.confirmed_by === 'ai',
    serviceId: app.service_id || '',
    professionalId: app.professional_id ? String(app.professional_id) : '',
    status: detailsStatus(app),
    notes: app.notes || '',
  });
  drawModals();
  if (typeof applyCommercialLocks === 'function') applyCommercialLocks();
}

/** Situação mostrada na janela de detalhes: "pré-agendado" aparece como agendado. */
function detailsStatus(app: ClientAppointment | undefined) {
  return app?.status === 'pre_agendado' ? 'agendado' : app?.status || 'agendado';
}

function closeAppointmentDetailsModal() {
  detailsModal.open = false;
  detailsModal.appointmentId = null;
  drawModals();
}

function openAppointmentConversation(id: number) {
  const app = appointments.value.find((a) => a.id === id);
  if (!app) return;
  if (
    app.origin_conversation_id &&
    (app.origin_channel === 'instagram' || app.origin_channel === 'whatsapp')
  ) {
    void openConversation(app.origin_conversation_id, app.origin_channel);
  } else if (app.contact_wa_id) {
    void goToChatWithPatient(app.contact_wa_id);
  }
}

function handleDetailOpenChat() {
  const id = detailsModal.appointmentId;
  const app = id ? appointments.value.find((a) => a.id === id) : undefined;
  if (!app || (!app.contact_wa_id && !app.origin_conversation_id)) return;
  closeAppointmentDetailsModal();
  openAppointmentConversation(app.id);
}

async function handleSaveAppointmentDetails(container: HTMLElement | null) {
  const id = detailsModal.appointmentId;
  if (!id) return;
  const professionalId = detailsModal.professionalId ? Number(detailsModal.professionalId) : null;
  if (container) formError(container);
  detailsModal.saving = true;
  drawModals();

  try {
    const existing = appointments.value.find((a) => a.id === id);
    const res = await apiFetch('/api/appointments', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        status: detailsModal.status === detailsStatus(existing) ? undefined : detailsModal.status,
        notes: detailsModal.notes.trim(),
        professionalId:
          professionalId === Number(existing?.professional_id) ? undefined : professionalId,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Falha ao salvar');
    await loadAppointments();
    closeAppointmentDetailsModal();
    showToast('Alterações salvas com sucesso!', 'emerald');
  } catch (err) {
    if (container) {
      formError(
        container,
        err instanceof Error ? err.message : 'Erro ao salvar alterações da consulta.',
      );
    }
  } finally {
    detailsModal.saving = false;
    drawModals();
  }
}

async function handleDeleteDetailAppointment(container: HTMLElement | null) {
  const id = detailsModal.appointmentId;
  if (!id) return;
  await runConfirmedAction(
    {
      title: 'Excluir consulta?',
      action: 'Excluir consulta',
      danger: true,
    },
    async () => {
      try {
        const response = await apiFetch('/api/appointments?id=' + id, { method: 'DELETE' });
        if (!response.ok) throw new Error();
        await loadAppointments();
        if (detailsModal.appointmentId === id) closeAppointmentDetailsModal();
        showToast('Consulta excluída com sucesso!', 'emerald');
      } catch {
        if (container) formError(container, 'Não foi possível excluir a consulta.');
      }
    },
  );
}

export async function loadAppointments() {
  const request = ++appointmentRefresh;
  const tenantId = currentUser.value?.tenantId;
  try {
    const range = visibleAgendaRange(ui);
    const response = await apiFetch(`/api/appointments?from=${range.from}&to=${range.to}`);
    if (!response.ok) return;
    const data = await response.json();
    if (request !== appointmentRefresh || tenantId !== currentUser.value?.tenantId) return;
    appointments.value = data.appointments || [];
    if (data.truncated)
      showToast('Este período tem agendamentos demais para mostrar todos de uma vez.', 'amber');
    drawAll();
    void refreshAttendance(true);
    if (currentUser.value?.canManageWorkspace && document.body.dataset.view === 'agenda')
      await loadAgendaBlocks();
    if (typeof applyCommercialLocks === 'function') applyCommercialLocks();
  } catch (error) {
    reportError('Erro ao carregar agenda:', error);
  }
}

const newAppointmentRoot = document.getElementById('newAppointmentButtonRoot');
const readinessRoot = document.getElementById('agendaReadinessRoot');
if (newAppointmentRoot && readinessRoot) {
  effect(() => {
    const missing = agendaMissing(currentConfig.value, activeChannel.value);
    const access = currentAccess.value;
    mountScreen(
      newAppointmentRoot,
      h(NewAppointmentButton, {
        enabled: !access || access.modules?.agenda === true,
        complete: missing.length === 0,
        onOpen: () => openAppointmentModal(),
      }),
    );
    mountScreen(
      readinessRoot,
      h(AgendaReadiness, {
        missing,
        solo: isSoloWorkspace(),
        canManage: currentUser.value?.canManageWorkspace === true,
        onConfigure: goToTrainingAndHighlightMissing,
      }),
    );
  });
}
window.addEventListener('hashchange', () => {
  if (newModal.open) closeAppointmentModal();
});

registerAgendaHooks({
  loadAppointments,
  refreshAgenda: drawAll,
  refreshServiceOptions: () => {
    if (!newModal.open) return;
    if (!agendaServices.value.some((item) => item.id === newModal.serviceId)) {
      newModal.serviceId = '';
    }
    newModal.professionalId = pickProfessionalForService(
      newModal.serviceId,
      newModal.professionalId,
    );
    drawModals();
    refreshSlotCheck();
  },
});

effect(() => {
  void appointments.value;
  void professionals.value;
  void agendaServices.value;
  drawAll();
});
