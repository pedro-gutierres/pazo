import { showToast } from '../core/feedback';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { apiFetch } from '../core/fetch';
import { loadAppointments } from './agenda-page';
import { openConversation } from '../core/router';
import { chatApi } from '../chat/chat-api';

export async function handleUpdateAppointmentStatus(id: number, newStatus: string) {
  try {
    const response = await apiFetch('/api/appointments', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, status: newStatus }),
    });
    if (!response.ok) throw new Error();
    await loadAppointments();
    showToast('Status da consulta atualizado!', 'emerald');
  } catch {
    showToast('Não foi possível alterar o status da consulta.', 'rose');
  }
}

export async function handleDeleteAppointment(id: number) {
  await runConfirmedAction(
    {
      title: 'Excluir consulta?',
      action: 'Excluir consulta',
      danger: true,
    },
    async () => {
      try {
        const response = await apiFetch('/api/appointments?id=' + id, { method: 'DELETE' });
        if (!response.ok) throw new Error();
        await loadAppointments();
        showToast('Agendamento excluído!', 'emerald');
      } catch {
        showToast('Não foi possível excluir o agendamento.', 'rose');
      }
    },
  );
}

export async function goToChatWithContact(phone: string) {
  try {
    const response = await chatApi.openPhone(phone);
    const result = await response.json();
    if (!response.ok || !result.conversation_id) {
      showToast(result.error || 'Não foi possível abrir a conversa.', 'rose');
      return;
    }
    await openConversation(result.conversation_id, 'whatsapp');
  } catch {
    showToast('Não foi possível abrir a conversa.', 'rose');
  }
}
