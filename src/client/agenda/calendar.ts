import { openAppointmentModal } from './appointment-form';
import { type TrustedHtml, html, renderHtml } from '../html';
import { appointmentStatusBadge, appointmentLabel } from './appointment-display';

// 5. GESTÃO DA AGENDA DE CONSULTAS & CALENDÁRIO INTERATIVO
export const calendarState = {
  calCurrentYear: new Date().getFullYear(),
  calCurrentMonth: new Date().getMonth(),
  calSelectedDate: new Date().toISOString().slice(0, 10),
};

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
  const today = new Date();
  calendarState.calCurrentYear = today.getFullYear();
  calendarState.calCurrentMonth = today.getMonth();
  calendarState.calSelectedDate = today.toISOString().slice(0, 10);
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
    titleEl.innerText = `${MONTH_NAMES[calendarState.calCurrentMonth]} de ${calendarState.calCurrentYear}`;
  }

  const gridEl = document.getElementById('calendarGrid');
  if (!gridEl) return;

  const firstDayIndex = new Date(
    calendarState.calCurrentYear,
    calendarState.calCurrentMonth,
    1,
  ).getDay();
  const totalDays = new Date(
    calendarState.calCurrentYear,
    calendarState.calCurrentMonth + 1,
    0,
  ).getDate();
  const todayStr = new Date().toISOString().slice(0, 10);

  const cells: TrustedHtml[] = [];

  for (let i = 0; i < firstDayIndex; i++) {
    cells.push(
      html`<div
        class="p-1 min-h-[64px] rounded-xl bg-neutral-50/40 dark:bg-neutral-800/20 opacity-30 select-none"
      ></div>`,
    );
  }

  for (let day = 1; day <= totalDays; day++) {
    const dayPadded = String(day).padStart(2, '0');
    const monthPadded = String(calendarState.calCurrentMonth + 1).padStart(2, '0');
    const dateKey = `${calendarState.calCurrentYear}-${monthPadded}-${dayPadded}`;

    const isToday = dateKey === todayStr;
    const isSelected = dateKey === calendarState.calSelectedDate;

    const dayAppointments = appointments.filter((a) => {
      if (!a.scheduled_at) return false;
      return a.scheduled_at.startsWith(dateKey) || a.scheduled_at.includes(dateKey);
    });

    const hasConfirmed = dayAppointments.some((a) => a.status === 'confirmado');
    const hasScheduled = dayAppointments.some(
      (a) => a.status === 'agendado' || a.status === 'pre_agendado',
    );

    let borderClass =
      'border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600';
    if (isSelected) {
      borderClass =
        'border-neutral-500 dark:border-neutral-400 ring-2 ring-neutral-500/30 bg-neutral-50/50 dark:bg-neutral-950/30';
    } else if (isToday) {
      borderClass =
        'border-neutral-500 dark:border-neutral-500 bg-neutral-50/30 dark:bg-neutral-950/20';
    }

    let badgeHtml: TrustedHtml | '' = '';
    if (dayAppointments.length > 0) {
      const count = dayAppointments.length;
      const label = count + (count === 1 ? ' atendimento' : ' atendimentos');
      let color = 'bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300';
      if (hasConfirmed && !hasScheduled) {
        color = 'bg-neutral-100 dark:bg-neutral-950/80 text-neutral-800 dark:text-neutral-300';
      }
      badgeHtml = html`<div class="mt-1 flex flex-col items-center gap-1">
        <span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold ${color} truncate max-w-full"
          >${label}</span
        >
      </div>`;
    }

    cells.push(html`<div
      data-cal-date="${dateKey}"
      class="p-1.5 sm:p-2 min-h-[64px] rounded-xl border ${borderClass} bg-white dark:bg-[#171717] cursor-pointer transition flex flex-col justify-between"
    >
      <div class="flex items-center justify-between">
        <span
          class="text-xs font-bold ${
            isToday
              ? 'w-5 h-5 rounded-full bg-neutral-500 text-white flex items-center justify-center text-[10px]'
              : isSelected
                ? 'text-neutral-600 dark:text-neutral-400'
                : 'text-neutral-700 dark:text-neutral-300'
          }"
        >
          ${day}
        </span>
        ${
          isToday
            ? html`<span class="text-[9px] font-bold text-neutral-600 dark:text-neutral-400 hidden sm:inline"
              >Hoje</span
            >`
            : ''
        }
      </div>
      ${badgeHtml}
    </div>`);
  }

  renderHtml(gridEl, html`${cells}`);
  renderDailySchedule();
}

export function renderDailySchedule() {
  const container = document.getElementById('dailyScheduleList');
  const titleEl = document.getElementById('dailyScheduleTitle');
  if (!container) return;

  const [y, m, d] = calendarState.calSelectedDate.split('-').map(Number);
  const selectedDateObj = new Date(y, (m || 1) - 1, d || 1);
  const weekday = WEEKDAY_NAMES[selectedDateObj.getDay()] || '';
  const dateFormatted = weekday + ', ' + d + ' de ' + MONTH_NAMES[(m || 1) - 1] + ' de ' + y;

  if (titleEl) titleEl.innerText = dateFormatted;

  const professionalId = document.getElementById('dailyProfessionalFilter')?.value;
  const dayAppointments = appointments.filter((a) => {
    if (!a.scheduled_at || (professionalId && String(a.professional_id) !== professionalId))
      return false;
    return (
      a.scheduled_at.startsWith(calendarState.calSelectedDate) ||
      a.scheduled_at.includes(calendarState.calSelectedDate)
    );
  });

  if (dayAppointments.length === 0) {
    renderHtml(
      container,
      html`<div class="p-8 text-center text-neutral-400 space-y-2">
        <div
          class="w-12 h-12 rounded-2xl bg-neutral-100 dark:bg-neutral-800 text-neutral-400 flex items-center justify-center text-xl mx-auto"
        >
          <i class="fa-regular fa-calendar-check"></i>
        </div>
        <p class="text-xs font-medium">Nenhum agendamento neste dia.</p>
      </div>`,
    );
    return;
  }

  renderHtml(
    container,
    html`${dayAppointments.map((a) => {
      const timePart = a.scheduled_at.includes(' ') ? a.scheduled_at.split(' ')[1] : a.scheduled_at;
      const isDone = a.status === 'concluido';
      const statusBadge = appointmentStatusBadge(a.status);
      const profBadge = getProfessionalBadgeHtml(a.professional_id, a.professional_name);

      return html`<div
        class="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/60 space-y-2 hover:border-neutral-300 dark:hover:border-neutral-600 transition"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-2">
            <span
              class="px-2 py-1 rounded-lg bg-neutral-500/10 text-neutral-600 dark:text-neutral-400 font-black text-xs font-mono"
              >${timePart}</span
            >
            <div>
              <h4 class="font-bold text-xs text-neutral-900 dark:text-white leading-tight">
                ${a.patient_name}
              </h4>
              <span class="text-[10px] text-neutral-400 font-mono">${a.contact_wa_id}</span>
            </div>
          </div>
          <div>${statusBadge}</div>
        </div>
        <div
          class="flex items-center justify-between gap-2 text-xs pt-1 border-t border-neutral-200/60 dark:border-neutral-700/40 text-neutral-600 dark:text-neutral-300"
        >
          <div class="flex items-center gap-1.5 truncate">
            <i aria-hidden="true" class="fa-solid fa-calendar text-neutral-400 text-[10px]"></i>
            <span class="font-medium">${appointmentLabel(a, 'Consulta')}</span>
          </div>
          ${profBadge ? html`<div class="shrink-0">${profBadge}</div>` : ''}
        </div>
        ${
          a.notes
            ? html`<p class="text-[11px] text-neutral-500 dark:text-neutral-400 italic">
              “${a.notes}”
            </p>`
            : ''
        }
        <div class="flex items-center justify-end gap-1.5 pt-1">
          <button
            type="button"
            data-agenda-action="details"
            data-app-id="${a.id}"
            class="px-2 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300 text-[10px] font-bold transition flex items-center gap-1"
            title="Ver mais informações e editar"
          >
            <i class="fa-solid fa-file-lines text-[var(--pazo-accent)] dark:text-neutral-400"></i>
            <span>Ver mais</span>
          </button>
          ${
            a.origin_conversation_id || a.contact_wa_id
              ? html`<button
                type="button"
                data-agenda-action="conversation"
                data-app-id="${a.id}"
                class="pazo-secondary"
                title="Abrir conversa"
              >
                <i
                  class="fa-brands fa-${
                    a.origin_channel === 'instagram' ? 'instagram' : 'whatsapp'
                  }"
                ></i>
                ${a.origin_channel === 'instagram' ? 'Instagram' : 'WhatsApp'}
              </button>`
              : ''
          }
          ${
            !isDone && a.status !== 'cancelado'
              ? html`<button
                type="button"
                data-agenda-action="conclude"
                data-app-id="${a.id}"
                class="px-2 py-1 rounded-lg bg-neutral-200 dark:bg-neutral-700 hover:bg-neutral-300 text-neutral-700 dark:text-neutral-200 text-[10px] font-bold transition"
              >
                Concluir
              </button>`
              : ''
          }
          <button
            type="button"
            data-agenda-action="delete"
            data-app-id="${a.id}"
            class="p-1 rounded-lg text-neutral-400 hover:text-rose-500 transition"
            title="Excluir agendamento"
          >
            <i class="fa-regular fa-trash-can text-xs"></i>
          </button>
        </div>
      </div>`;
    })}`,
  );
}
