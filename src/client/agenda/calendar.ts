import { h } from 'preact';
import { mountScreen } from '../components';
import { appointments } from '../core/state';
import { openAppointmentModal } from './appointment-form';
import { agendaItem } from './appointment-display';
import { type CalendarDay, CalendarGrid, DailySchedule } from './agenda-views';

// 5. GESTÃO DA AGENDA DE CONSULTAS & CALENDÁRIO INTERATIVO
function todayInBrasilia() {
  const key = getBrasiliaDateKey(getNowBrasilia());
  const [year, month] = key.split('-').map(Number);
  return { calCurrentYear: year, calCurrentMonth: month - 1, calSelectedDate: key };
}

export const calendarState = todayInBrasilia();

export const MONTH_NAMES = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

export const WEEKDAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

export function calNavigateMonth(offset) {
  calendarState.calCurrentMonth += offset;
  if (calendarState.calCurrentMonth < 0) {
    calendarState.calCurrentMonth = 11;
    calendarState.calCurrentYear--;
  } else if (calendarState.calCurrentMonth > 11) {
    calendarState.calCurrentMonth = 0;
    calendarState.calCurrentYear++;
  }
  renderCalendar();
}

export function calGoToToday() {
  Object.assign(calendarState, todayInBrasilia());
  renderCalendar();
}

export function calSelectDay(dateStr) {
  calendarState.calSelectedDate = dateStr;
  renderCalendar();
  renderDailySchedule();
}

export function openAppointmentModalForSelectedDay() {
  openAppointmentModal('', calendarState.calSelectedDate, '09:00');
}

export function renderCalendar() {
  const titleEl = document.getElementById('calendarMonthTitle');
  if (titleEl) {
    titleEl.textContent = `${MONTH_NAMES[calendarState.calCurrentMonth]} de ${calendarState.calCurrentYear}`;
  }

  const gridEl = document.getElementById('calendarGrid');
  if (!gridEl) return;

  const { calCurrentYear: year, calCurrentMonth: month } = calendarState;
  const leading = new Date(year, month, 1).getDay();
  const totalDays = new Date(year, month + 1, 0).getDate();
  const todayStr = getBrasiliaDateKey(getNowBrasilia());
  const days: CalendarDay[] = [];
  for (let day = 1; day <= totalDays; day++) {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dayAppointments = appointments.value.filter((a) => a.scheduled_at?.includes(key));
    days.push({
      key,
      day,
      today: key === todayStr,
      selected: key === calendarState.calSelectedDate,
      count: dayAppointments.length,
      pending: dayAppointments.some((a) => a.status === 'agendado' || a.status === 'pre_agendado'),
    });
  }
  mountScreen(gridEl, h(CalendarGrid, { leading, days }));
  renderDailySchedule();
}

export function renderDailySchedule() {
  const container = document.getElementById('dailyScheduleList');
  const titleEl = document.getElementById('dailyScheduleTitle');
  if (!container) return;

  const [y, m, d] = calendarState.calSelectedDate.split('-').map(Number);
  const selectedDateObj = new Date(y, (m || 1) - 1, d || 1);
  const weekday = WEEKDAY_NAMES[selectedDateObj.getDay()] || '';
  if (titleEl)
    titleEl.textContent = weekday + ', ' + d + ' de ' + MONTH_NAMES[(m || 1) - 1] + ' de ' + y;

  const professionalId = (
    document.getElementById('dailyProfessionalFilter') as HTMLSelectElement | null
  )?.value;
  const dayAppointments = appointments.value.filter(
    (a) =>
      a.scheduled_at?.includes(calendarState.calSelectedDate) &&
      (!professionalId || String(a.professional_id) === professionalId),
  );
  mountScreen(
    container,
    h(DailySchedule, { items: dayAppointments.map((a) => agendaItem(a, 'Consulta')) }),
  );
}
