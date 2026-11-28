import { emptyHtml, html, renderHtml, type TrustedHtml } from './html';

// 5. GESTÃO DA AGENDA DE CONSULTAS & CALENDÁRIO INTERATIVO
let calCurrentYear = new Date().getFullYear();
let calCurrentMonth = new Date().getMonth();
let calSelectedDate = new Date().toISOString().slice(0, 10);

const MONTH_NAMES = [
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

const WEEKDAY_NAMES = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

let appointmentRefresh = 0;

async function loadAppointments() {
  const request = ++appointmentRefresh;
  const tenantId = currentUser?.tenantId;
  try {
    const response = await fetch('/api/appointments');
    if (!response.ok) return;
    const data = await response.json();
    if (request !== appointmentRefresh || tenantId !== currentUser?.tenantId) return;
    appointments = data.appointments || [];
    renderAppointmentsTable();
    renderCalendar();
    if (currentUser?.canManageWorkspace && document.body.dataset.view === 'agenda')
      await loadAgendaBlocks();
    applyCommercialLocks();
  } catch (error) {
    console.error('Erro ao carregar agenda:', error);
  }
}

function formatScheduleDateTime(dateStr) {
  if (!dateStr) return '-';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (match) {
    const [_, y, m, d, hh, mm] = match;
    const dateFormatted = d + '/' + m + '/' + y;
    if (hh && mm) {
      return dateFormatted + ' às ' + hh + ':' + mm;
    }
    return dateFormatted;
  }
  const dt = new Date(dateStr);
  if (!isNaN(dt.getTime())) {
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();
    const hours = String(dt.getHours()).padStart(2, '0');
    const minutes = String(dt.getMinutes()).padStart(2, '0');
    return day + '/' + month + '/' + year + ' às ' + hours + ':' + minutes;
  }
  return dateStr;
}

function populateProcedureSelect(selectedId = '') {
  const select = document.getElementById('appProcedure');
  const services = getAgendaServices();
  renderHtml(
    select,
    html`<option value="">Selecione o serviço</option>${services.map(
      (item) => html`<option value="${item.id}">${item.name}</option>`,
    )}`,
  );
  if (services.some((item) => item.id === selectedId)) select.value = selectedId;
  document.getElementById('appointmentServicesEmpty').hidden = services.length > 0;
  document.getElementById('appointmentServicesManager').hidden = !currentUser?.canManageWorkspace;
  document.getElementById('appointmentServicesMember').hidden = Boolean(
    currentUser?.canManageWorkspace,
  );
}

function onAppointmentServiceChange() {
  populateAppointmentProfessionalSelects();
  onAppointmentTimeOrProcChange();
}

function calNavigateMonth(offset) {
  calCurrentMonth += offset;
  if (calCurrentMonth < 0) {
    calCurrentMonth = 11;
    calCurrentYear--;
  } else if (calCurrentMonth > 11) {
    calCurrentMonth = 0;
    calCurrentYear++;
  }
  renderCalendar();
}

function calGoToToday() {
  const today = new Date();
  calCurrentYear = today.getFullYear();
  calCurrentMonth = today.getMonth();
  calSelectedDate = today.toISOString().slice(0, 10);
  renderCalendar();
}

function calSelectDay(dateStr) {
  calSelectedDate = dateStr;
  renderCalendar();
  renderDailySchedule();
}

function openAppointmentModalForSelectedDay() {
  openAppointmentModal('', calSelectedDate, '09:00');
}

function appointmentLabel(appointment, fallback = 'Atendimento') {
  return appointment.procedure || fallback;
}

function renderCalendar() {
  const titleEl = document.getElementById('calendarMonthTitle');
  if (titleEl) {
    titleEl.innerText = `${MONTH_NAMES[calCurrentMonth]} de ${calCurrentYear}`;
  }

  const gridEl = document.getElementById('calendarGrid');
  if (!gridEl) return;

  const firstDayIndex = new Date(calCurrentYear, calCurrentMonth, 1).getDay();
  const totalDays = new Date(calCurrentYear, calCurrentMonth + 1, 0).getDate();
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
    const monthPadded = String(calCurrentMonth + 1).padStart(2, '0');
    const dateKey = `${calCurrentYear}-${monthPadded}-${dayPadded}`;

    const isToday = dateKey === todayStr;
    const isSelected = dateKey === calSelectedDate;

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

function appointmentStatusBadge(status: string): TrustedHtml {
  if (status === 'confirmado') {
    return html`<span
      class="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-950/80 text-neutral-800 dark:text-neutral-400 font-bold text-[10px] border border-neutral-200 dark:border-neutral-800/60"
      >Confirmado</span
    >`;
  }
  if (status === 'concluido') {
    return html`<span
      class="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-950/80 text-neutral-800 dark:text-neutral-400 font-bold text-[10px] border border-neutral-200 dark:border-neutral-800/60"
      >Concluído</span
    >`;
  }
  if (status === 'cancelado') {
    return html`<span
      class="px-2 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 font-bold text-[10px]"
      >Cancelado</span
    >`;
  }
  return html`<span
    class="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-400 font-bold text-[10px] border border-amber-200 dark:border-amber-800/60"
    >Agendado</span
  >`;
}

function renderDailySchedule() {
  const container = document.getElementById('dailyScheduleList');
  const titleEl = document.getElementById('dailyScheduleTitle');
  if (!container) return;

  const [y, m, d] = calSelectedDate.split('-').map(Number);
  const selectedDateObj = new Date(y, (m || 1) - 1, d || 1);
  const weekday = WEEKDAY_NAMES[selectedDateObj.getDay()] || '';
  const dateFormatted = weekday + ', ' + d + ' de ' + MONTH_NAMES[(m || 1) - 1] + ' de ' + y;

  if (titleEl) titleEl.innerText = dateFormatted;

  const professionalId = document.getElementById('dailyProfessionalFilter')?.value;
  const dayAppointments = appointments.filter((a) => {
    if (!a.scheduled_at || (professionalId && String(a.professional_id) !== professionalId))
      return false;
    return a.scheduled_at.startsWith(calSelectedDate) || a.scheduled_at.includes(calSelectedDate);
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

function renderAppointmentsTable() {
  const tbody = document.getElementById('appointmentTableBody');
  const search = (document.getElementById('appointmentSearchInput')?.value || '')
    .toLowerCase()
    .trim();
  const filter = document.getElementById('appointmentStatusFilter')?.value || 'todos';

  const filtered = appointments.filter((a) => {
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

  if (filtered.length === 0) {
    renderHtml(
      tbody,
      html`<tr>
        <td colspan="6" class="p-8 text-center text-neutral-400">
          Nenhum agendamento encontrado para os filtros selecionados.
        </td>
      </tr>`,
    );
    return;
  }

  renderHtml(
    tbody,
    html`${filtered.map((a) => {
      const statusBadge = appointmentStatusBadge(a.status);
      const formattedDate = formatScheduleDateTime(a.scheduled_at);
      const profBadge = getProfessionalBadgeHtml(a.professional_id, a.professional_name);

      return html`<tr class="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30 transition">
        <td class="py-3 px-4">
          <div class="font-bold text-neutral-900 dark:text-white">${a.patient_name}</div>
          <div class="text-[10px] text-neutral-400 font-mono">${a.contact_wa_id}</div>
        </td>
        <td class="py-3 px-4">
          <div class="font-semibold text-neutral-800 dark:text-neutral-200">
            ${appointmentLabel(a, 'Avaliação Inicial')}
          </div>
          ${profBadge ? html`<div class="mt-1">${profBadge}</div>` : ''}
        </td>
        <td class="py-3 px-4 font-medium text-neutral-700 dark:text-neutral-300">
          <i class="fa-regular fa-clock mr-1 text-neutral-400"></i>${formattedDate}
        </td>
        <td class="py-3 px-4">${statusBadge}</td>
        <td class="py-3 px-4">${a.created_by_name || 'Não informado'}</td>
        <td class="py-3 px-4 text-center whitespace-nowrap">
          <button
            type="button"
            data-agenda-action="details"
            data-app-id="${a.id}"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 hover:border-neutral-500 hover:bg-neutral-50/40 dark:hover:bg-neutral-800 text-[var(--pazo-accent)] dark:text-neutral-400 font-bold text-xs transition shadow-sm"
          >
            <i class="fa-solid fa-file-lines text-xs"></i>
            <span>Ver mais / Editar</span>
          </button>
        </td>
      </tr>`;
    })}`,
  );
}

function filterAppointments() {
  renderAppointmentsTable();
}

function handleConcludeAppointment(id) {
  handleUpdateAppointmentStatus(id, 'concluido');
}

async function handleUpdateAppointmentStatus(id, newStatus) {
  try {
    const response = await fetch('/api/appointments', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, status: newStatus }),
    });
    if (!response.ok) throw new Error();
    await loadAppointments();
    showToast('Status da consulta atualizado!', 'emerald');
  } catch (err) {
    showToast('Não foi possível alterar o status da consulta.', 'rose');
  }
}

async function handleDeleteAppointment(id) {
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Excluir consulta?',
      action: 'Excluir consulta',
      danger: true,
    },
    async () => {
      try {
        const response = await fetch('/api/appointments?id=' + id, { method: 'DELETE' });
        if (!response.ok) throw new Error();
        await loadAppointments();
        showToast('Agendamento excluído!', 'emerald');
      } catch (err) {
        showToast('Não foi possível excluir o agendamento.', 'rose');
      }
    },
  );
}

async function goToChatWithPatient(phone) {
  await selectNavigationTab('conversas');
  const conversation = window.pazoState?.conversations.find(
    (row) => row.external_contact_id === phone,
  );
  if (conversation) await selectChat(conversation.id);
}

// UTILITÁRIOS DE DURAÇÃO & TEMPO DA GRADE
function parseDurationMinutes(durationStr) {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  let total = 0;
  const hMatch = s.match(/(\d+)\s*(?:h|hora)/);
  if (hMatch) total += parseInt(hMatch[1], 10) * 60;
  const mMatch = s.match(/(\d+)\s*(?:m|min)/);
  if (mMatch) total += parseInt(mMatch[1], 10);
  if (total === 0) {
    const num = parseInt(s, 10);
    if (!isNaN(num) && num > 0) return num;
  }
  return total > 0 ? total : 30;
}

function getProcedureDuration(serviceId: string) {
  return getAgendaServices().find((item) => item.id === serviceId)?.duration;
}

function populateHourSelect(selectedHour = '09') {
  const select = document.getElementById('appHourSelect');
  if (!select) return;
  const options = Array.from({ length: 24 }, (_, h) => {
    const hh = String(h).padStart(2, '0');
    return hh === selectedHour
      ? html`<option value="${hh}" selected>${hh}:00h</option>`
      : html`<option value="${hh}">${hh}:00h</option>`;
  });
  renderHtml(select, html`${options}`);
}

function parseLocalHmMinutes(hm) {
  if (!hm || !hm.includes(':')) return null;
  const [h, m] = hm.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function checkLocalConflict(
  dateStr,
  startMinutes,
  endMinutes,
  excludeId = null,
  professionalId = null,
) {
  const targetProfId = professionalId ? Number(professionalId) : null;

  if (targetProfId) {
    const prof = professionals.find((p) => Number(p.id) === targetProfId);
    if (prof) {
      const isActive = Boolean(prof.active);
      if (!isActive) {
        return {
          conflict: true,
          reason: 'O profissional ' + prof.name + ' está pausado/inativo no momento.',
        };
      }

      const [yy, mm, dd] = dateStr.split('-').map(Number);
      const dayOfWeek = new Date(Date.UTC(yy, (mm || 1) - 1, dd || 1)).getUTCDay();
      const workingDays = parseProfWorkingDays(prof.working_days);
      if (!workingDays.includes(dayOfWeek)) {
        const daysLabel = workingDays
          .map((d) => PROF_WEEKDAY_SHORT[d] || '')
          .filter(Boolean)
          .join(', ');
        return {
          conflict: true,
          reason:
            prof.name +
            ' não atende neste dia (' +
            (PROF_WEEKDAY_SHORT[dayOfWeek] || '') +
            '). Dias: ' +
            (daysLabel || 'não configurados') +
            '.',
        };
      }

      let dayStartStr = prof.start_hour;
      let dayEndStr = prof.end_hour;
      if (prof.daily_hours_json) {
        try {
          const daily = JSON.parse(prof.daily_hours_json);
          if (daily && daily[dayOfWeek]?.start && daily[dayOfWeek]?.end) {
            dayStartStr = daily[dayOfWeek].start;
            dayEndStr = daily[dayOfWeek].end;
          }
        } catch {}
      }
      const shiftStart = parseLocalHmMinutes(dayStartStr);
      const shiftEnd = parseLocalHmMinutes(dayEndStr);
      if (
        shiftStart !== null &&
        shiftEnd !== null &&
        (startMinutes < shiftStart || endMinutes > shiftEnd)
      ) {
        return {
          conflict: true,
          reason:
            'Horário fora do expediente de ' +
            prof.name +
            ' (' +
            dayStartStr +
            ' às ' +
            dayEndStr +
            ').',
        };
      }

      const breakStart = parseLocalHmMinutes(prof.break_start);
      const breakEnd = parseLocalHmMinutes(prof.break_end);
      if (breakStart !== null && breakEnd !== null && breakStart < breakEnd) {
        if (startMinutes < breakEnd && endMinutes > breakStart) {
          return {
            conflict: true,
            reason:
              'Horário coincide com o intervalo de ' +
              prof.name +
              ' (' +
              prof.break_start +
              ' às ' +
              prof.break_end +
              ').',
          };
        }
      }
    }
  }

  for (const a of appointments) {
    if (excludeId && a.id === excludeId) continue;
    if (a.status === 'cancelado') continue;
    if (!a.scheduled_at) continue;

    if (Number(a.professional_id) !== targetProfId) continue;

    let aDate = '';
    let aTime = '09:00';
    if (a.scheduled_at.includes('T')) {
      const parts = a.scheduled_at.split('T');
      aDate = parts[0];
      aTime = (parts[1] || '09:00').slice(0, 5);
    } else if (a.scheduled_at.includes(' ')) {
      const parts = a.scheduled_at.split(' ');
      aDate = parts[0];
      aTime = (parts[1] || '09:00').slice(0, 5);
    } else {
      aDate = a.scheduled_at.slice(0, 10);
    }

    if (aDate !== dateStr) continue;

    const [ah, am] = aTime.split(':').map(Number);
    const aStart = (ah || 0) * 60 + (am || 0);
    const aDur = parseDurationMinutes(a.duration || getProcedureDuration(a.service_id));
    const aEnd = aStart + aDur;

    // Sobreposição: startMinutes < aEnd && endMinutes > aStart
    if (startMinutes < aEnd && endMinutes > aStart) {
      const aEndH = String(Math.floor(aEnd / 60) % 24).padStart(2, '0');
      const aEndM = String(aEnd % 60).padStart(2, '0');
      return {
        conflict: true,
        patientName: a.patient_name || 'Paciente',
        procedure: a.procedure || 'Consulta',
        startStr: aTime,
        endStr: aEndH + ':' + aEndM,
      };
    }
  }
  return { conflict: false };
}

function onAppointmentTimeOrProcChange() {
  const dateInput = document.getElementById('appDate');
  const hourSelect = document.getElementById('appHourSelect');
  const minSelect = document.getElementById('appMinuteSelect');
  const procSelect = document.getElementById('appProcedure');
  const profSelect = document.getElementById('appProfessional');
  const feedbackEl = document.getElementById('appTimeSlotFeedback');
  const submitBtn = document.getElementById('btnSaveAppointmentModal');

  if (!feedbackEl) return;

  const dateVal = dateInput ? dateInput.value : '';
  const hourVal = hourSelect ? hourSelect.value : '09';
  const minVal = minSelect ? minSelect.value : '00';
  const procVal = procSelect ? procSelect.value : '';
  const profVal = profSelect ? profSelect.value : '';
  const profId = profVal ? Number(profVal) : null;

  const durStr = getProcedureDuration(procVal);
  if (!durStr || !profId) {
    feedbackEl.textContent = !durStr
      ? 'Selecione um serviço.'
      : 'Selecione um profissional habilitado.';
    if (submitBtn) submitBtn.disabled = true;
    return;
  }
  const durMin = parseDurationMinutes(durStr);

  const startTotalMin = parseInt(hourVal, 10) * 60 + parseInt(minVal, 10);
  const endTotalMin = startTotalMin + durMin;

  const startHStr = String(Math.floor(startTotalMin / 60) % 24).padStart(2, '0');
  const startMStr = String(startTotalMin % 60).padStart(2, '0');
  const endHStr = String(Math.floor(endTotalMin / 60) % 24).padStart(2, '0');
  const endMStr = String(endTotalMin % 60).padStart(2, '0');

  const timeSlotText =
    startHStr + ':' + startMStr + ' às ' + endHStr + ':' + endMStr + ' (' + durMin + ' min)';

  if (!dateVal) {
    renderHtml(
      feedbackEl,
      html`<span class="text-neutral-500 dark:text-neutral-400"
        >Duração prevista: <strong>${timeSlotText}</strong>. Selecione uma data para verificar
        conflitos.</span
      >`,
    );
    feedbackEl.className =
      'mt-2 p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-100/70 dark:bg-neutral-900/40 text-[11px] transition-all';
    if (submitBtn) submitBtn.disabled = false;
    return;
  }

  const check = checkLocalConflict(dateVal, startTotalMin, endTotalMin, null, profId);
  if (check.conflict) {
    const conflictDetail = check.reason
      ? html`<span>${check.reason}</span>`
      : html`<span
          >Já existe consulta para <strong>${check.patientName}</strong> agendada das
          <strong>${check.startStr} às ${check.endStr}</strong>. Escolha outro horário, profissional
          ou data.</span
        >`;

    renderHtml(
      feedbackEl,
      html`<div class="flex items-start gap-2 text-rose-600 dark:text-rose-400 font-medium">
        <i class="fa-solid fa-triangle-exclamation text-rose-500 mt-0.5"></i>
        <div>
          <span class="font-bold block">Horário indisponível</span>
          ${conflictDetail}
        </div>
      </div>`,
    );
    feedbackEl.className =
      'mt-2 p-2.5 rounded-xl border border-rose-300 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 text-[11px] transition-all';
    if (submitBtn) submitBtn.disabled = true;
  } else {
    renderHtml(
      feedbackEl,
      html`<div class="flex items-center justify-between text-neutral-700 dark:text-neutral-300">
        <div class="flex items-center gap-2">
          <i class="fa-solid fa-circle-check text-neutral-500"></i>
          <span>Duração prevista: <strong>${timeSlotText}</strong></span>
        </div>
        <span
          class="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-neutral-500/20 text-neutral-800 dark:text-neutral-300"
          >Disponível</span
        >
      </div>`,
    );
    feedbackEl.className =
      'mt-2 p-2.5 rounded-xl border border-neutral-300 dark:border-neutral-900/60 bg-neutral-50/80 dark:bg-neutral-950/30 text-[11px] transition-all';
    if (submitBtn) submitBtn.disabled = false;
  }
}

let appointmentConversationId: string | undefined;
let appointmentFromInstagram = false;

function openAppointmentModal(
  defaultProc = '',
  defaultDate = '',
  defaultTime = '09:00',
  conversationId?: string,
  channel?: 'instagram',
) {
  if (currentAccess?.modules?.agenda === false)
    return showToast('A Agenda está desativada.', 'amber');
  appointmentConversationId = conversationId;
  appointmentFromInstagram = Boolean(conversationId && channel === 'instagram');
  const phone = document.getElementById('appPatientPhone') as HTMLInputElement | null;
  if (phone) {
    phone.required = !appointmentFromInstagram;
    const label = phone.parentElement;
    if (label) label.hidden = appointmentFromInstagram;
  }

  populateProcedureSelect(defaultProc);
  populateAppointmentProfessionalSelects('');

  const dateInput = document.getElementById('appDate');
  if (dateInput) {
    dateInput.value = defaultDate || calSelectedDate || new Date().toISOString().slice(0, 10);
  }

  let defaultHour = '09';
  let defaultMinute = '00';
  if (defaultTime && defaultTime.includes(':')) {
    const parts = defaultTime.split(':');
    defaultHour = (parts[0] || '09').padStart(2, '0');
    const m = parseInt(parts[1] || '0', 10);
    const snappedM = Math.min(50, Math.floor(m / 10) * 10);
    defaultMinute = String(snappedM).padStart(2, '0');
  }

  populateHourSelect(defaultHour);

  const minSelect = document.getElementById('appMinuteSelect');
  if (minSelect) {
    minSelect.value = defaultMinute;
  }

  onAppointmentTimeOrProcChange();
  window.pazoUI.formError(document.getElementById('appointmentForm'));
  const modal = document.getElementById('appointmentModal');
  modal.classList.remove('hidden');
  if (conversationId) void loadProfessionals();
  if (conversationId) void loadAppointments();
}

function closeAppointmentModal() {
  appointmentConversationId = undefined;
  document.getElementById('appointmentModal').classList.add('hidden');
}

async function handleSaveAppointment(e) {
  e.preventDefault();
  const patientName = document.getElementById('appPatientName').value.trim();
  const contactWaId = document.getElementById('appPatientPhone').value.trim();
  const serviceId = document.getElementById('appProcedure').value;
  const profRaw = document.getElementById('appProfessional')?.value || '';
  const soloActiveProf = window.isSoloWorkspace?.()
    ? professionals.find((p) => Boolean(p.active))
    : null;
  const professionalId = profRaw
    ? Number(profRaw)
    : soloActiveProf
      ? Number(soloActiveProf.id)
      : null;
  const dateVal = document.getElementById('appDate').value;
  const hourVal = document.getElementById('appHourSelect')?.value || '09';
  const minVal = document.getElementById('appMinuteSelect')?.value || '00';
  const status = document.getElementById('appStatus').value;
  const notes = document.getElementById('appNotes').value.trim();

  const form = document.getElementById('appointmentForm');
  const issues = [
    {
      field: document.getElementById('appPatientName') as HTMLInputElement,
      missing: !patientName,
      message: 'Informe o nome do paciente.',
    },
    {
      field: document.getElementById('appPatientPhone') as HTMLInputElement,
      missing: !appointmentFromInstagram && !contactWaId,
      message: 'Informe o telefone do paciente.',
    },
    {
      field: document.getElementById('appProcedure') as unknown as HTMLSelectElement,
      missing: !serviceId,
      message: 'Selecione o serviço.',
    },
    {
      field: document.getElementById('appProfessional') as unknown as HTMLSelectElement,
      missing: !professionalId,
      message: 'Selecione o profissional.',
    },
    {
      field: document.getElementById('appDate') as HTMLInputElement,
      missing: !dateVal,
      message: 'Selecione a data da consulta.',
    },
  ]
    .filter((issue) => issue.missing)
    .map(({ field, message }) => ({ field, message, resolved: () => !!field.value.trim() }));
  if (!window.pazoUI.showFieldErrors(issues)) return;
  window.pazoUI.formError(form);

  const scheduledAt = dateVal + ' ' + hourVal + ':' + minVal;

  const saveBtn = document.getElementById('btnSaveAppointmentModal');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerText = 'Salvando...';
  }

  try {
    const res = await fetch('/api/appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        patientName,
        contactWaId,
        serviceId,
        scheduledAt,
        status,
        notes,
        professionalId,
        conversationId: appointmentConversationId,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      window.pazoUI.formError(form, data.error || 'Erro ao salvar agendamento na grade.');
      return;
    }
    closeAppointmentModal();
    await loadAppointments();
    showToast('Agendamento salvo com sucesso!', 'emerald');
  } catch (err) {
    window.pazoUI.formError(form, 'Erro de comunicação ao salvar agendamento.');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerText = 'Salvar Agendamento';
    }
  }
}

// CONTROLE DO MODAL DE DETALHES (VER MAIS / EDITAR)
let activeDetailAppointmentId = null;

function openAppointmentDetailsModal(id) {
  window.pazoUI.formError(document.getElementById('appointmentDetailsModalContent'));
  const app = appointments.find((a) => a.id === id);
  if (!app) return;

  activeDetailAppointmentId = id;
  document.getElementById('detAppId').value = id;
  document.getElementById('detPatientName').innerText = app.patient_name || '-';
  document.getElementById('detPatientPhone').innerText = app.contact_wa_id || '-';
  document.getElementById('detProcedure').innerText = appointmentLabel(app, 'Avaliação Inicial');

  const dur = app.duration || getProcedureDuration(app.service_id);
  document.getElementById('detDuration').innerText = dur ? dur + ' estimada' : 'Tempo padrão';

  document.getElementById('detScheduledAt').innerText = formatScheduleDateTime(app.scheduled_at);

  const confirmBadge = document.getElementById('detConfirmationBadge');
  if (confirmBadge) {
    if (app.status === 'confirmado') {
      renderHtml(
        confirmBadge,
        html`<span class="text-neutral-600 dark:text-neutral-400 font-bold"
          ><i class="fa-solid fa-circle-check mr-1"></i>Confirmado
          ${app.confirmed_by === 'ai' ? 'pela IA' : ''}</span
        >`,
      );
    } else {
      renderHtml(confirmBadge, emptyHtml());
    }
  }

  populateDetailProfessionalSelect(app.service_id, app.professional_id);

  const detStatus = document.getElementById('detStatus');
  if (detStatus) {
    detStatus.value = app.status === 'pre_agendado' ? 'agendado' : app.status || 'agendado';
  }

  const detNotes = document.getElementById('detNotes');
  if (detNotes) {
    detNotes.value = app.notes || '';
  }

  document.getElementById('appointmentDetailsModal').classList.remove('hidden');
  applyCommercialLocks();
}

function closeAppointmentDetailsModal() {
  document.getElementById('appointmentDetailsModal').classList.add('hidden');
  activeDetailAppointmentId = null;
}

function handleDetailOpenChat() {
  const app = appointments.find((a) => a.id === activeDetailAppointmentId);
  if (!app || (!app.contact_wa_id && !app.origin_conversation_id)) return;
  closeAppointmentDetailsModal();
  openAppointmentConversation(app.id);
}

function openAppointmentConversation(id) {
  const app = appointments.find((a) => a.id === id);
  if (!app) return;
  if (
    app.origin_conversation_id &&
    (app.origin_channel === 'instagram' || app.origin_channel === 'whatsapp')
  ) {
    void window.openCrmChat?.(app.origin_conversation_id, app.origin_channel);
  } else if (app.contact_wa_id) goToChatWithPatient(app.contact_wa_id);
}

async function handleSaveAppointmentDetails() {
  if (!activeDetailAppointmentId) return;
  const newStatus = document.getElementById('detStatus').value;
  const newNotes = document.getElementById('detNotes').value.trim();
  const profRaw = document.getElementById('detProfessional')?.value || '';
  const professionalId = profRaw ? Number(profRaw) : null;

  const details = document.getElementById('appointmentDetailsModalContent');
  window.pazoUI.formError(details);
  const saveBtn = document.getElementById('btnSaveAppointmentDetails');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerText = 'Salvando...';
  }

  try {
    const res = await fetch('/api/appointments', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: activeDetailAppointmentId,
        status: newStatus,
        notes: newNotes,
        professionalId:
          professionalId ===
          Number(appointments.find((a) => a.id === activeDetailAppointmentId)?.professional_id)
            ? undefined
            : professionalId,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Falha ao salvar');

    await loadAppointments();
    closeAppointmentDetailsModal();
    showToast('Alterações salvas com sucesso!', 'emerald');
  } catch (err) {
    window.pazoUI.formError(details, err?.message || 'Erro ao salvar alterações da consulta.');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerText = 'Salvar Alterações';
    }
  }
}

async function handleDeleteDetailAppointment() {
  const id = activeDetailAppointmentId;
  if (!id) return;
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Excluir consulta?',
      action: 'Excluir consulta',
      danger: true,
    },
    async () => {
      try {
        const response = await fetch('/api/appointments?id=' + id, { method: 'DELETE' });
        if (!response.ok) throw new Error();
        await loadAppointments();
        if (activeDetailAppointmentId === id) closeAppointmentDetailsModal();
        showToast('Consulta excluída com sucesso!', 'emerald');
      } catch (err) {
        window.pazoUI.formError(
          document.getElementById('appointmentDetailsModalContent'),
          'Não foi possível excluir a consulta.',
        );
      }
    },
  );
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
document.getElementById('dailyProfessionalFilter')?.addEventListener('change', () => {
  renderDailySchedule();
});
document.getElementById('appointmentSearchInput')?.addEventListener('input', () => {
  filterAppointments();
});
document.getElementById('appointmentStatusFilter')?.addEventListener('change', () => {
  filterAppointments();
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
    else if (action === 'conclude') void handleConcludeAppointment(id);
    else if (action === 'delete') void handleDeleteAppointment(id);
  });
}

Object.assign(window, {
  get calCurrentYear() {
    return calCurrentYear;
  },
  set calCurrentYear(v) {
    calCurrentYear = v;
  },
  get calCurrentMonth() {
    return calCurrentMonth;
  },
  set calCurrentMonth(v) {
    calCurrentMonth = v;
  },
  get calSelectedDate() {
    return calSelectedDate;
  },
  set calSelectedDate(v) {
    calSelectedDate = v;
  },
  MONTH_NAMES,
  WEEKDAY_NAMES,
  get activeDetailAppointmentId() {
    return activeDetailAppointmentId;
  },
  set activeDetailAppointmentId(v) {
    activeDetailAppointmentId = v;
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
  handleConcludeAppointment,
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
  refreshAppointmentServiceOptions: () => {
    if (document.getElementById('appointmentModal').classList.contains('hidden')) return;
    populateProcedureSelect(document.getElementById('appProcedure').value);
    onAppointmentServiceChange();
  },
  openAppointmentModal,
  closeAppointmentModal,
  handleSaveAppointment,
  openAppointmentDetailsModal,
  closeAppointmentDetailsModal,
  handleDetailOpenChat,
  handleSaveAppointmentDetails,
  handleDeleteDetailAppointment,
});
