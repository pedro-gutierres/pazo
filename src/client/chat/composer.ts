import { activeChatChannel } from './context';
import { dashboardState } from '../state';
import { chatApi } from '../chat-api';
import { renderConversationList } from './conversation-list';
import { loadActiveMessages, loadConversations } from '../chat-page';

let sending = false;
export const attachmentInput = () =>
  document.getElementById('chatAttachInput') as HTMLInputElement | null;

export function chatAiAvailable() {
  return (
    currentAccess?.channels?.[activeChatChannel()]?.can_operate ??
    currentAccess?.can_operate === true
  );
}

export function updateChatComposer() {
  const selected = dashboardState.conversations?.find(
    (c) => c.id === dashboardState.activeConversationId,
  );
  const instagram = activeChatChannel() === 'instagram';
  const available = Boolean(selected && (!instagram || selected.can_send));
  const input = document.getElementById('messageInput');
  if (input) {
    input.disabled = !available || sending || Boolean(attachmentInput()?.files?.length);
    input.placeholder =
      selected && !available ? 'Conta do Instagram desconectada' : 'Escreva sua mensagem';
  }
  const button = document.getElementById('sendBtn');
  if (button) button.disabled = !available || sending;
  const attach = document.getElementById('chatAttachButton') as HTMLButtonElement | null;
  if (attach) {
    attach.hidden = !instagram;
    attach.disabled = !available || sending;
  }
}

export function resetAttachment() {
  const input = attachmentInput();
  if (input) input.value = '';
  const button = document.getElementById('chatAttachButton');
  button?.setAttribute('aria-label', 'Anexar foto ou áudio');
  const status = document.getElementById('chatAttachmentStatus');
  if (status) {
    status.textContent = '';
    status.hidden = true;
  }
}

export function updateAiStatusUI() {
  const badge = document.getElementById('activeAiBadge');
  const toggleBtn = document.getElementById('toggleAiBtn');
  const toggleText = document.getElementById('toggleAiText');
  const toggleIcon = document.getElementById('toggleAiIcon');
  const sideText = document.getElementById('sideAiStatusText');
  const sideBtn = document.getElementById('sideToggleAiBtn');

  const target = dashboardState.conversations.find(
    (item) => item.id === dashboardState.activeConversationId,
  );
  const reason = dashboardState.activeAiPaused ? target?.handoff_reason : null;
  for (const id of ['chatHandoffNotice', 'sideHandoffNotice']) {
    const notice = document.getElementById(id);
    if (!notice) continue;
    notice.classList.toggle('hidden', !reason);
    notice.querySelector('[data-handoff-reason]').textContent =
      typeof reason === 'string' ? reason : '';
  }

  badge.classList.remove('hidden');
  toggleBtn.classList.remove('hidden');

  if (
    (currentAccess && !chatAiAvailable()) ||
    (activeChatChannel() === 'instagram' && !target?.can_send)
  ) {
    badge.className = 'text-xs text-pazo-muted';
    badge.textContent = 'IA indisponível neste canal';
    toggleBtn.classList.add('hidden');
    sideText.textContent = 'IA indisponível neste canal';
    sideBtn.classList.add('hidden');
    return;
  }

  if (currentUser?.canManageWorkspace && !isCrucialTrainingComplete(activeChatChannel())) {
    badge.className =
      'text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60';
    badge.innerText = 'Preencha os dados do negócio';

    toggleBtn.className =
      'text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-1.5 transition shadow-sm';
    toggleIcon.className = 'fa-solid fa-lock text-[10px]';
    toggleText.innerText = 'Preencher informações';

    sideText.innerText = 'Aguardando dados do negócio';
    sideText.className = 'font-bold text-rose-600 dark:text-rose-400';
    sideBtn.classList.add('hidden');
    return;
  }

  sideBtn.classList.remove('hidden');

  if (dashboardState.activeAiPaused) {
    badge.className =
      'text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-400 border border-amber-200 dark:border-amber-800/60';
    badge.innerText = 'Com a equipe';

    toggleBtn.className =
      'text-xs font-semibold px-3 py-1.5 rounded-xl pazo-filled flex items-center gap-1.5 transition shadow-sm';
    toggleIcon.className = 'fa-solid fa-play text-[10px]';
    toggleText.innerText = 'Reativar IA neste Chat';

    sideText.innerText = 'IA Pausada (Você no controle)';
    sideText.className = 'font-bold text-amber-600 dark:text-amber-400';
  } else {
    badge.className =
      'text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] border border-[var(--pazo-accent-line)] ';
    badge.innerText = 'IA disponível';

    toggleBtn.className =
      'text-xs font-semibold px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1.5 transition shadow-sm';
    toggleIcon.className = 'fa-solid fa-pause text-[10px]';
    toggleText.innerText = 'Pausar IA (Assumir)';

    sideText.innerText = 'IA disponível nesta conversa';
    sideText.className = 'font-bold text-[var(--pazo-accent)] ';
  }
}

export async function handleSendMessage(e) {
  e.preventDefault();
  const input = document.getElementById('messageInput');
  const conversationId = dashboardState.activeConversationId;
  const revision = dashboardState.channelRevision;
  const channel = activeChatChannel();
  const message = (channel === 'instagram' && attachmentInput()?.files?.[0]) || input.value.trim();
  if (sending || !message || !conversationId) return;
  const isCurrent = () =>
    revision === dashboardState.channelRevision &&
    conversationId === dashboardState.activeConversationId;
  sending = true;
  updateChatComposer();
  try {
    const res = await chatApi.send(conversationId, message, channel);
    if (res.status === 401) {
      window.location.href = '/login';
      return;
    }
    const data = await res.json();
    if (!isCurrent()) return;
    if (data.success || data.sent_parts || data.uncertain) {
      if (typeof message === 'string') input.value = '';
      resetAttachment();
    }
    if (data.ai_paused) {
      dashboardState.activeAiPaused = true;
      const target = dashboardState.conversations.find((c) => c.id === conversationId);
      if (target) target.ai_paused = 1;
      updateAiStatusUI();
      renderConversationList();
    }
    if (data.warning) showToast(data.warning, 'amber');
    else if (!res.ok || !data.success) throw new Error(data.error || 'Erro ao enviar mensagem');
    if (data.success || data.sent_parts) await loadActiveMessages();
    if (isCurrent()) await loadConversations(true);
  } catch (err) {
    if (isCurrent())
      showToast(err instanceof Error ? err.message : 'Erro ao enviar mensagem', 'rose');
  } finally {
    sending = false;
    updateChatComposer();
  }
}

export async function handleToggleAi() {
  const conversationId = dashboardState.activeConversationId;
  if (!conversationId) return;
  if (currentUser?.canManageWorkspace && !isCrucialTrainingComplete(activeChatChannel())) {
    goToTrainingAndHighlightMissing();
    return;
  }
  const targetState = !dashboardState.activeAiPaused;
  const revision = dashboardState.channelRevision;

  try {
    const res = await chatApi.pause(conversationId, targetState, activeChatChannel());
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (
      revision !== dashboardState.channelRevision ||
      conversationId !== dashboardState.activeConversationId
    )
      return;

    dashboardState.activeAiPaused = data.ai_paused ?? targetState;
    const target = dashboardState.conversations.find((c) => c.id === conversationId);
    if (target) {
      target.ai_paused = dashboardState.activeAiPaused ? 1 : 0;
      target.handoff_reason = data.handoff_reason ?? null;
      target.handoff_at = data.handoff_at ?? null;
    }
    updateAiStatusUI();
    renderConversationList();

    await loadConversations(true);
  } catch (err) {
    showToast('Não foi possível alterar o status da IA.', 'rose');
  }
}
