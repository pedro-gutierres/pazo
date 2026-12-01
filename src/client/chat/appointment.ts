import { renderHtml, html } from '../html';
import { dashboardState } from '../state';
import { activeChatChannel } from './context';

export function detectProcedureFromChat(msgs) {
  const container = document.getElementById('sideProcedureDetected');
  const allText = msgs
    .map((m) => m.body)
    .join(' ')
    .toLowerCase();

  const procedures = [
    'botox',
    'toxina botulínica',
    'preenchimento',
    'harmonização',
    'clareamento',
    'aparelho',
    'invisalign',
    'implante',
    'lentes',
    'canal',
    'limpeza',
    'siso',
    'papada',
  ];

  const found = procedures.filter((p) => allText.includes(p));
  if (found.length > 0) {
    renderHtml(
      container,
      html`${found.map(
        (p) => html`<span
          class="inline-block px-2 py-0.5 rounded-md bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] font-bold text-[10px] mr-1 mb-1 capitalize border border-[var(--pazo-accent-line)] "
          >${p}</span
        >`,
      )}`,
    );
  } else {
    container.innerText = 'Em análise pela conversa...';
  }
}

export function openAppointmentModalForCurrentPatient() {
  if (!dashboardState.activePhone) return;
  const target = dashboardState.conversations.find(
    (c) => c.id === dashboardState.activeConversationId,
  );
  const name = target?.contact_name || '';

  document.getElementById('appPatientName').value = name;
  document.getElementById('appPatientPhone').value =
    activeChatChannel() === 'instagram' ? '' : dashboardState.activePhone;
  if (activeChatChannel() === 'instagram') {
    openAppointmentModal('', '', '09:00', dashboardState.activeConversationId, 'instagram');
  } else openAppointmentModal('', '', '09:00', dashboardState.activeConversationId);
}
