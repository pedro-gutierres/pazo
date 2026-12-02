import { type TrustedHtml, html, renderHtml } from '../html';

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

export function appointmentStatusBadge(status: string): TrustedHtml {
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

export function renderAppointmentsTable() {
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

export function filterAppointments() {
  renderAppointmentsTable();
}
