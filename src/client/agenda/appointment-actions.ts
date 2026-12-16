import { ApiError } from '../core/fetch';
import { showToast } from '../core/feedback';
import { runConfirmedAction } from '../ui/confirmation-ui';
import { appointmentRoutes } from '../../agenda/agenda-contract';
import { callApi } from '../core/api-client';
import { loadAppointments } from './agenda-page';
import { openConversation } from '../core/router';
import { chatApi } from '../chat/chat-api';

export async function handleDeleteAppointment(id: number) {
  await runConfirmedAction(
    {
      title: 'Excluir consulta?',
      action: 'Excluir consulta',
      danger: true,
    },
    async () => {
      try {
        await callApi(appointmentRoutes.remove, { body: { id } });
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
    const { conversation_id } = await chatApi.openPhone(phone);
    await openConversation(conversation_id, 'whatsapp');
  } catch (error) {
    showToast(
      error instanceof ApiError ? error.message : 'Não foi possível abrir a conversa.',
      'rose',
    );
  }
}
