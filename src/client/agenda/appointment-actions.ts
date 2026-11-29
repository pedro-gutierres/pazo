import { loadAppointments } from '../agenda-page';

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
    showToast('Status da consulta atualizado!', 'emerald');
  } catch (err) {
    showToast('Não foi possível alterar o status da consulta.', 'rose');
  }
}

export async function handleDeleteAppointment(id) {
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

export async function goToChatWithPatient(phone) {
  await selectNavigationTab('conversas');
  const conversation = window.pazoState?.conversations.find(
    (row) => row.external_contact_id === phone,
  );
  if (conversation) await selectChat(conversation.id);
}
