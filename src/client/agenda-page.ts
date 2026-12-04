import { h } from 'preact';
import { mountScreen } from './components';
import { registerAgendaHooks } from './core/agenda-hooks';
import { appointments } from './core/state';
import { AppointmentFilters } from './agenda/agenda-views';
import {
  renderAppointmentsTable,
  filterAppointments,
  formatScheduleDateTime,
} from './agenda/appointment-display';
import {
  renderCalendar,
  calNavigateMonth,
  calGoToToday,
  renderDailySchedule,
  calSelectDay,
  MONTH_NAMES,
  WEEKDAY_NAMES,
  openAppointmentModalForSelectedDay,
  calendarState,
} from './agenda/calendar';
import {
  openAppointmentModal,
  closeAppointmentModal,
  handleSaveAppointment,
  onAppointmentServiceChange,
  onAppointmentTimeOrProcChange,
  populateProcedureSelect,
  parseDurationMinutes,
  populateHourSelect,
  parseLocalHmMinutes,
  checkLocalConflict,
} from './agenda/appointment-form';
import {
  closeAppointmentDetailsModal,
  handleDetailOpenChat,
  handleDeleteDetailAppointment,
  handleSaveAppointmentDetails,
  openAppointmentDetailsModal,
  openAppointmentConversation,
  activeDetailAppointmentIdRef,
} from './agenda/appointment-details';
import {
  handleDeleteAppointment,
  handleUpdateAppointmentStatus,
  goToChatWithPatient,
} from './agenda/appointment-actions';

import { refreshAttendance } from './agenda/attendance-panel';

let appointmentRefresh = 0;

export async function loadAppointments() {
  const request = ++appointmentRefresh;
  const tenantId = currentUser?.tenantId;
  try {
    const response = await fetch('/api/appointments');
    if (!response.ok) return;
    const data = await response.json();
    if (request !== appointmentRefresh || tenantId !== currentUser?.tenantId) return;
    appointments.value = data.appointments || [];
    renderAppointmentsTable();
    renderCalendar();
    void refreshAttendance(true);
    if (currentUser?.canManageWorkspace && document.body.dataset.view === 'agenda')
      await loadAgendaBlocks();
    applyCommercialLocks();
  } catch (error) {
    console.error('Erro ao carregar agenda:', error);
  }
}

document.getElementById('btnNewAppointmentAgenda')?.addEventListener('click', () => {
  openAppointmentModal();
});
document.getElementById('agendaCrucialLockBtn')?.addEventListener('click', () => {
  window.goToTrainingAndHighlightMissing?.();
});
document.getElementById('viewAgenda')?.addEventListener('click', (event) => {
  const navBtn =
    event.target instanceof Element ? event.target.closest<HTMLElement>('[data-cal-nav]') : null;
  if (!navBtn) return;
  const nav = navBtn.dataset.calNav;
  if (nav === 'prev') calNavigateMonth(-1);
  else if (nav === 'today') calGoToToday();
  else if (nav === 'next') calNavigateMonth(1);
});
// O seletor é desenhado pelo Preact (professionals-page.ts); a troca chega por propagação.
document.getElementById('dailyProfessionalFilterWrap')?.addEventListener('change', () => {
  renderDailySchedule();
});
const filtersRoot = document.getElementById('appointmentFiltersRoot');
if (filtersRoot) mountScreen(filtersRoot, h(AppointmentFilters, { onChange: filterAppointments }));

document.getElementById('appointmentModal')?.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeAppointmentModal();
});
document.getElementById('appointmentDetailsModal')?.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeAppointmentDetailsModal();
});
document.getElementById('appointmentModal')?.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('[data-close-appointment-modal]')) {
    closeAppointmentModal();
  }
});
document.getElementById('appointmentForm')?.addEventListener('submit', (event) => {
  void handleSaveAppointment(event);
});
document.getElementById('appProcedure')?.addEventListener('change', () => {
  onAppointmentServiceChange();
});
for (const id of ['appProfessional', 'appDate', 'appHourSelect', 'appMinuteSelect']) {
  document.getElementById(id)?.addEventListener('change', () => {
    onAppointmentTimeOrProcChange();
  });
}

document.getElementById('appointmentDetailsModal')?.addEventListener('click', (event) => {
  if (event.target instanceof Element && event.target.closest('[data-close-appointment-details]')) {
    closeAppointmentDetailsModal();
  }
});
document.getElementById('detBtnOpenChat')?.addEventListener('click', () => {
  handleDetailOpenChat();
});
document.getElementById('btnDeleteAppointmentDetails')?.addEventListener('click', () => {
  void handleDeleteDetailAppointment();
});
document.getElementById('btnSaveAppointmentDetails')?.addEventListener('click', () => {
  void handleSaveAppointmentDetails();
});

document.getElementById('calendarGrid')?.addEventListener('click', (event) => {
  const cell =
    event.target instanceof Element ? event.target.closest<HTMLElement>('[data-cal-date]') : null;
  if (cell?.dataset.calDate) calSelectDay(cell.dataset.calDate);
});

for (const containerId of ['dailyScheduleList', 'appointmentTableBody']) {
  document.getElementById(containerId)?.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[data-agenda-action]')
        : null;
    if (!button) return;
    const id = Number(button.dataset.appId);
    if (!Number.isFinite(id)) return;
    const action = button.dataset.agendaAction;
    if (action === 'details') openAppointmentDetailsModal(id);
    else if (action === 'conversation') openAppointmentConversation(id);
    else if (action === 'delete') void handleDeleteAppointment(id);
  });
}

function refreshAppointmentServiceOptions() {
  if (!document.querySelector<HTMLDialogElement>('#appointmentModal')?.open) return;
  populateProcedureSelect(document.getElementById('appProcedure').value);
  onAppointmentServiceChange();
}

registerAgendaHooks({
  loadAppointments,
  refreshAgenda: () => {
    renderCalendar();
    renderAppointmentsTable();
  },
  refreshServiceOptions: refreshAppointmentServiceOptions,
});

Object.assign(window, {
  get calCurrentYear() {
    return calendarState.calCurrentYear;
  },
  set calCurrentYear(v) {
    calendarState.calCurrentYear = v;
  },
  get calCurrentMonth() {
    return calendarState.calCurrentMonth;
  },
  set calCurrentMonth(v) {
    calendarState.calCurrentMonth = v;
  },
  get calSelectedDate() {
    return calendarState.calSelectedDate;
  },
  set calSelectedDate(v) {
    calendarState.calSelectedDate = v;
  },
  MONTH_NAMES,
  WEEKDAY_NAMES,
  get activeDetailAppointmentId() {
    return activeDetailAppointmentIdRef.value;
  },
  set activeDetailAppointmentId(v) {
    activeDetailAppointmentIdRef.value = v;
  },
  loadAppointments,
  formatScheduleDateTime,
  populateProcedureSelect,
  calNavigateMonth,
  calGoToToday,
  calSelectDay,
  openAppointmentModalForSelectedDay,
  renderCalendar,
  renderDailySchedule,
  renderAppointmentsTable,
  filterAppointments,
  handleUpdateAppointmentStatus,
  handleDeleteAppointment,
  goToChatWithPatient,
  openAppointmentConversation,
  parseDurationMinutes,
  populateHourSelect,
  parseLocalHmMinutes,
  checkLocalConflict,
  onAppointmentTimeOrProcChange,
  onAppointmentServiceChange,
  refreshAppointmentServiceOptions,
  openAppointmentModal,
  closeAppointmentModal,
  handleSaveAppointment,
  openAppointmentDetailsModal,
  closeAppointmentDetailsModal,
  handleDetailOpenChat,
  handleSaveAppointmentDetails,
  handleDeleteDetailAppointment,
});
