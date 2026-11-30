import { loadAppointments } from '../agenda-page';
import { chatApi } from '../chat-api';

export function handleConcludeAppointment(id) {
  handleUpdateAppointmentStatus(id, 'concluido');
}

export async function handleUpdateAppointmentStatus(id, newStatus) {
  try {
    const response = await fetch('/api/appointments', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, status: newStatus }),
    });
    if (!response.ok) throw new Error();
    await loadAppointments();
    showToast('Situação do agendamento atualizada!', 'emerald');
  } catch (err) {
    showToast('Não foi possível alterar a situação do agendamento.', 'rose');
  }
}

export async function handleDeleteAppointment(id) {
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Excluir agendamento?',
      action: 'Excluir agendamento',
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

export async function goToChatWithPatient(phone) {
  try {
    const response = await chatApi.openPhone(phone);
    const result = await response.json();
    if (!response.ok || !result.conversation_id) {
      showToast(result.error || 'Não foi possível abrir a conversa.', 'rose');
      return;
    }
    await window.openCrmChat?.(result.conversation_id, 'whatsapp');
  } catch {
    showToast('Não foi possível abrir a conversa.', 'rose');
  }
}
