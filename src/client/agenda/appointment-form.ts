import { agendaHooks } from '../core/agenda-hooks';
import { appointments, professionals } from '../core/state';
import { renderHtml, html } from '../html';
import { populateAppointmentProfessionalSelects } from '../professionals-page';
import { agendaServices, PROF_WEEKDAY_SHORT, parseProfWorkingDays } from './agenda-state';
import { calendarState } from './calendar';
import { loadAppointments } from '../agenda-page';

export function populateProcedureSelect(selectedId = '') {
  const select = document.getElementById('appProcedure');
  const services = agendaServices.value;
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

export function onAppointmentServiceChange() {
  populateAppointmentProfessionalSelects();
  onAppointmentTimeOrProcChange();
}

// UTILITÁRIOS DE DURAÇÃO & TEMPO DA GRADE
export function parseDurationMinutes(durationStr) {
  if (!durationStr) return 30;
  const s = String(durationStr).toLowerCase().trim();
  let total = 0;
  const hMatch = s.match(/(\d+)\s*(?:h|hora)/);
  if (hMatch) total += parseInt(hMatch[1], 10) * 60;
  const mMatch = s.match(/(\d+)\s*(?:m|min)/);
  if (mMatch) total += parseInt(mMatch[1], 10);
  if (total === 0) {
    const num = parseInt(s, 10);
    if (!Number.isNaN(num) && num > 0) return num;
  }
  return total > 0 ? total : 30;
}

export function getProcedureDuration(serviceId: string) {
  return agendaServices.value.find((item) => item.id === serviceId)?.duration;
}

export function populateHourSelect(selectedHour = '09') {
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

export function parseLocalHmMinutes(hm) {
  if (!hm?.includes(':')) return null;
  const [h, m] = hm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function checkLocalConflict(
  dateStr,
  startMinutes,
  endMinutes,
  excludeId = null,
  professionalId = null,
) {
  const targetProfId = professionalId ? Number(professionalId) : null;

  if (targetProfId) {
    const prof = professionals.value.find((p) => Number(p.id) === targetProfId);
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
          if (daily?.[dayOfWeek]?.start && daily[dayOfWeek]?.end) {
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

  for (const a of appointments.value) {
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

// Quadro abaixo do horário: duração prevista e conflito com outros agendamentos.
const slotFeedback = {
  neutral: 'rounded-lg border border-pz-line bg-pz-soft p-3 text-[13px] text-pz-muted',
  conflict: 'rounded-lg border border-pz-danger bg-pz-danger-soft p-3 text-[13px] text-pz-danger',
};

export function onAppointmentTimeOrProcChange() {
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
    feedbackEl.className = slotFeedback.neutral;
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
      html`<span
        >Duração prevista: <strong class="font-semibold text-pz-ink">${timeSlotText}</strong>.
        Selecione uma data para verificar conflitos.</span
      >`,
    );
    feedbackEl.className = slotFeedback.neutral;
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
      html`<div class="flex items-start gap-2">
        <span aria-hidden="true" class="mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45 rounded-[1px] bg-current"></span>
        <div>
          <span class="block font-semibold">Horário indisponível</span>
          ${conflictDetail}
        </div>
      </div>`,
    );
    feedbackEl.className = slotFeedback.conflict;
    if (submitBtn) submitBtn.disabled = true;
  } else {
    renderHtml(
      feedbackEl,
      html`<div class="flex items-center justify-between gap-2">
        <span
          >Duração prevista: <strong class="font-semibold text-pz-ink">${timeSlotText}</strong></span
        >
        <span
          class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded bg-pz-success-soft px-2 text-xs font-medium text-pz-success"
          ><span aria-hidden="true" class="h-1.5 w-1.5 rotate-45 rounded-[1px] bg-current"></span
          >Disponível</span
        >
      </div>`,
    );
    feedbackEl.className = slotFeedback.neutral;
    if (submitBtn) submitBtn.disabled = false;
  }
}

let appointmentConversationId: string | undefined;
let appointmentFromInstagram = false;

export function openAppointmentModal(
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
    dateInput.value =
      defaultDate || calendarState.calSelectedDate || new Date().toISOString().slice(0, 10);
  }

  let defaultHour = '09';
  let defaultMinute = '00';
  if (defaultTime?.includes(':')) {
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
  const modal = document.querySelector<HTMLDialogElement>('#appointmentModal');
  if (modal && !modal.open) modal.showModal();
  if (conversationId) void agendaHooks.loadProfessionals();
  if (conversationId) void loadAppointments();
}

export function closeAppointmentModal() {
  appointmentConversationId = undefined;
  document.querySelector<HTMLDialogElement>('#appointmentModal')?.close();
}

export async function handleSaveAppointment(e) {
  e.preventDefault();
  const patientName = document.getElementById('appPatientName').value.trim();
  const contactWaId = document.getElementById('appPatientPhone').value.trim();
  const serviceId = document.getElementById('appProcedure').value;
  const profRaw = document.getElementById('appProfessional')?.value || '';
  const soloActiveProf = window.isSoloWorkspace?.()
    ? professionals.value.find((p) => Boolean(p.active))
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
  } catch {
    window.pazoUI.formError(form, 'Erro de comunicação ao salvar agendamento.');
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerText = 'Salvar Agendamento';
    }
  }
}
