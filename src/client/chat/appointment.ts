import { renderHtml, html } from '../html';
import { dashboardState } from '../state';
import { activeChatChannel } from './context';

export function detectProcedureFromChat(msgs) {
  const container = document.getElementById('sideProcedureDetected');
  const normalize = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const allText = normalize(msgs.map((m) => String(m.body ?? '')).join(' '));
  const items = dashboardState.currentConfig?.procedure_items ?? [];
  const found = items
    .filter((item) => item.checked !== false && typeof item.name === 'string' && item.name.trim())
    .map((item) => item.name.trim())
    .filter((name) => allText.includes(normalize(name)));
  if (found.length > 0) {
    renderHtml(
      container,
      html`${found.map(
        (name) => html`<span
          class="inline-block px-2 py-0.5 rounded-md bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] font-bold text-[10px] mr-1 mb-1 border border-[var(--pazo-accent-line)] "
          >${name}</span
        >`,
      )}`,
    );
  } else {
    container.innerText = 'Nenhum interesse identificado ainda.';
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
