import { openConversation } from '../core/router';
import { appointments } from '../core/state';
import { populateDetailProfessionalSelect } from '../professionals-page';
import { appointmentLabel, formatScheduleDateTime } from './appointment-display';
import { getProcedureDuration } from './appointment-form';
import { renderHtml, html, emptyHtml } from '../html';
import { goToChatWithPatient } from './appointment-actions';
import { loadAppointments } from '../agenda-page';

// CONTROLE DO MODAL DE DETALHES (VER MAIS / EDITAR)
export const activeDetailAppointmentIdRef = { value: null };

export function openAppointmentDetailsModal(id) {
  window.pazoUI.formError(document.getElementById('appointmentDetailsModalContent'));
  const app = appointments.value.find((a) => a.id === id);
  if (!app) return;

  activeDetailAppointmentIdRef.value = id;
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
        html`<span
          class="inline-flex h-[22px] items-center gap-1.5 rounded bg-pz-success-soft px-2 text-xs font-medium text-pz-success"
          ><span aria-hidden="true" class="h-1.5 w-1.5 rotate-45 rounded-[1px] bg-current"></span
          >Confirmado ${app.confirmed_by === 'ai' ? 'pela IA' : ''}</span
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

  const modal = document.querySelector<HTMLDialogElement>('#appointmentDetailsModal');
  if (modal && !modal.open) modal.showModal();
  applyCommercialLocks();
}

export function closeAppointmentDetailsModal() {
  document.querySelector<HTMLDialogElement>('#appointmentDetailsModal')?.close();
  activeDetailAppointmentIdRef.value = null;
}

export function handleDetailOpenChat() {
  const app = appointments.value.find((a) => a.id === activeDetailAppointmentIdRef.value);
  if (!app || (!app.contact_wa_id && !app.origin_conversation_id)) return;
  closeAppointmentDetailsModal();
  openAppointmentConversation(app.id);
}

export function openAppointmentConversation(id) {
  const app = appointments.value.find((a) => a.id === id);
  if (!app) return;
  if (
    app.origin_conversation_id &&
    (app.origin_channel === 'instagram' || app.origin_channel === 'whatsapp')
  ) {
    void openConversation(app.origin_conversation_id, app.origin_channel);
  } else if (app.contact_wa_id) goToChatWithPatient(app.contact_wa_id);
}

export async function handleSaveAppointmentDetails() {
  if (!activeDetailAppointmentIdRef.value) return;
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
        id: activeDetailAppointmentIdRef.value,
        status: newStatus,
        notes: newNotes,
        professionalId:
          professionalId ===
          Number(
            appointments.value.find((a) => a.id === activeDetailAppointmentIdRef.value)
              ?.professional_id,
          )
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

export async function handleDeleteDetailAppointment() {
  const id = activeDetailAppointmentIdRef.value;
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
        if (activeDetailAppointmentIdRef.value === id) closeAppointmentDetailsModal();
        showToast('Consulta excluída com sucesso!', 'emerald');
      } catch {
        window.pazoUI.formError(
          document.getElementById('appointmentDetailsModalContent'),
          'Não foi possível excluir a consulta.',
        );
      }
    },
  );
}
