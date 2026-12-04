import { h } from 'preact';
import { mountScreen } from '../components';
import { appointments, professionals } from '../core/state';
import { type AgendaItem, type AgendaProfessional, AppointmentRows } from './agenda-views';

export function formatScheduleDateTime(dateStr) {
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
  if (!Number.isNaN(dt.getTime())) {
    const day = String(dt.getDate()).padStart(2, '0');
    const month = String(dt.getMonth() + 1).padStart(2, '0');
    const year = dt.getFullYear();
    const hours = String(dt.getHours()).padStart(2, '0');
    const minutes = String(dt.getMinutes()).padStart(2, '0');
    return day + '/' + month + '/' + year + ' às ' + hours + ':' + minutes;
  }
  return dateStr;
}

export function appointmentLabel(appointment, fallback = 'Atendimento') {
  return appointment.procedure || fallback;
}

type Appointment = (typeof appointments.value)[number];

function professionalOf(a: Appointment): AgendaProfessional {
  if (window.isSoloWorkspace?.()) return null;
  const prof = a.professional_id
    ? professionals.value.find((p) => Number(p.id) === Number(a.professional_id))
    : null;
  const name = prof ? prof.name : a.professional_name || '';
  if (!name) return null;
  const color = String((prof as { color?: string } | null)?.color ?? '').trim();
  return { name, color: /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#0ea5e9' };
}

/** Dados de um agendamento prontos para os componentes da Agenda. */
export function agendaItem(a: Appointment, fallback: string): AgendaItem {
  const scheduled = String(a.scheduled_at || '');
  return {
    id: a.id,
    patient: a.patient_name,
    contact: String(a.contact_wa_id || ''),
    service: appointmentLabel(a, fallback),
    time: scheduled.includes(' ') ? scheduled.split(' ')[1] : scheduled,
    when: formatScheduleDateTime(a.scheduled_at),
    status: a.status,
    notes: String(a.notes || ''),
    createdBy: a.created_by_name || 'Não informado',
    professional: professionalOf(a),
    channel:
      a.origin_conversation_id || a.contact_wa_id
        ? a.origin_channel === 'instagram'
          ? 'instagram'
          : 'whatsapp'
        : undefined,
  };
}

export function renderAppointmentsTable() {
  const tbody = document.getElementById('appointmentTableBody');
  if (!tbody) return;
  const search = (
    (document.getElementById('appointmentSearchInput') as HTMLInputElement | null)?.value || ''
  )
    .toLowerCase()
    .trim();
  const filter =
    (document.getElementById('appointmentStatusFilter') as HTMLSelectElement | null)?.value ||
    'todos';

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
    tbody,
    h(AppointmentRows, { items: filtered.map((a) => agendaItem(a, 'Avaliação Inicial')) }),
  );
}

export function filterAppointments() {
  renderAppointmentsTable();
}
