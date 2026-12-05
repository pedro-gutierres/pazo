import { dashboardMounts } from './dashboard/mounts';
import { effect } from '@preact/signals';
import { h } from 'preact';
import type { AppointmentsListResponse } from '../agenda/agenda-contract';
import { createAgendaModalsController } from './agenda/agenda-modals-controller';
import { AgendaCalendarSection, AgendaTableSection } from './agenda/agenda-screen';
import { agendaServices, buildAgendaItem, MONTH_NAMES, WEEKDAY_NAMES } from './agenda/agenda-state';
import type { CalendarDay } from './agenda/agenda-views';
import { handleDeleteAppointment } from './agenda/appointment-actions';
import { refreshAttendance } from './agenda/attendance-panel';
import { loadAgendaBlocks } from './agenda/blocks';
import { AgendaReadiness, NewAppointmentButton } from './business/agenda-readiness';
import { agendaMissing, goToTrainingAndHighlightMissing } from './business/readiness';
import { mountScreen } from './components';
import { registerAgendaHooks } from './core/agenda-hooks';
import { getBrasiliaDateKey, getNowBrasilia } from './core/clock';
import { showToast } from './core/feedback';
import { apiJson } from './core/fetch';
import { reportError } from './core/report';
import {
  activeChannel,
  appointments,
  currentAccess,
  currentConfig,
  currentUser,
  professionals,
} from './core/state';
import { isSoloWorkspace } from './core/workspace-permissions';
import { applyCommercialLocks } from './onboarding-page';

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

const modals = createAgendaModalsController({
  getSelectedDate: () => ui.calSelectedDate,
  loadAppointments,
});

function resolveDailyProfessional(): string {
  if (isSoloWorkspace()) return '';
  const list = professionals.value;
  return list.some((p) => String(p.id) === ui.dailyProfessional) ? ui.dailyProfessional : '';
}

function drawCalendarAndDaily() {
  const root = dashboardMounts.agendaCalendarRoot;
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
      pending: dayAppointments.some((a) => a.status === 'scheduled'),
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
        onDetails: (id) => modals.openAppointmentDetailsModal(id),
        onConversation: (id) => modals.openAppointmentConversation(id),
        onDelete: (id) => void handleDeleteAppointment(id),
      },
    }),
  );
}

function drawTable() {
  const root = dashboardMounts.agendaTableRoot;
  if (!root) return;
  const solo = isSoloWorkspace();
  const proList = professionals.value;
  const search = ui.tableSearch.toLowerCase().trim();
  const filter = ui.tableStatus || 'todos';
  const filtered = appointments.value.filter((a) => {
    const matchSearch =
      (a.contact_name || '').toLowerCase().includes(search) ||
      (a.service_name || '').toLowerCase().includes(search) ||
      (a.professional_name || '').toLowerCase().includes(search) ||
      (a.contact_phone || '').includes(search);
    const matchStatus = filter === 'todos' || a.status === filter;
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
        onDetails: (id) => modals.openAppointmentDetailsModal(id),
      },
    }),
  );
}

function drawAll() {
  drawCalendarAndDaily();
  drawTable();
  modals.drawModals();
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
  defaultService = '',
  defaultDate = '',
  defaultTime = '09:00',
  conversationId?: string,
  channel?: 'instagram',
) {
  modals.openAppointmentModal(defaultService, defaultDate, defaultTime, conversationId, channel);
}

export async function loadAppointments() {
  const request = ++appointmentRefresh;
  const tenantId = currentUser.value?.tenantId;
  try {
    const range = visibleAgendaRange(ui);
    const data = await apiJson<AppointmentsListResponse>(
      `/api/appointments?from=${range.from}&to=${range.to}`,
    );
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

const newAppointmentRoot = dashboardMounts.newAppointmentButtonRoot;
const readinessRoot = dashboardMounts.agendaReadinessRoot;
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
  modals.closeAppointmentModalIfOpen();
});

registerAgendaHooks({
  loadAppointments,
  refreshAgenda: drawAll,
  refreshServiceOptions: () => modals.refreshServiceOptions(),
});

effect(() => {
  void appointments.value;
  void professionals.value;
  void agendaServices.value;
  drawAll();
});
