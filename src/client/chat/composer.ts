import { activeChatChannel } from './context';
import { dashboardState } from '../state';
import { channelRevision } from '../core/state';
import { chatApi } from '../chat-api';
import { renderConversationList } from './conversation-list';
import { loadActiveMessages, loadConversations } from '../chat-page';
import { raw, renderHtml } from '../html';
import { icon } from '../../shared/icons';
import { aiResumeWhen } from './ai-resume-when';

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

const badgeBase =
  'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded px-2 text-xs font-medium';
const badgeTones = {
  ai: 'bg-pz-accent-soft text-pz-accent',
  attention: 'bg-pz-attention-soft text-pz-attention',
  danger: 'bg-pz-danger-soft text-pz-danger',
  neutral: 'bg-pz-soft text-pz-muted',
};
const buttonBase =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const buttonTones = {
  primary: 'border-pz-primary bg-pz-primary text-pz-on-primary hover:bg-pz-primary-hover',
  secondary: 'border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft',
  danger: 'border-pz-danger bg-pz-panel text-pz-danger hover:bg-pz-danger-soft',
};
const sideTones = {
  ai: 'font-semibold text-pz-accent',
  attention: 'font-semibold text-pz-attention',
  danger: 'font-semibold text-pz-danger',
};

function setBadge(badge: HTMLElement, tone: keyof typeof badgeTones, text: string) {
  badge.className = badgeBase + ' ' + badgeTones[tone];
  badge.textContent = text;
}

function setToggle(
  button: HTMLElement,
  tone: keyof typeof buttonTones,
  name: 'alert' | 'play' | 'pause',
  text: string,
) {
  button.className = buttonBase + ' ' + buttonTones[tone];
  const iconBox = document.getElementById('toggleAiIcon');
  if (iconBox) renderHtml(iconBox, raw(icon(name, 'h-3.5 w-3.5')));
  const label = document.getElementById('toggleAiText');
  if (label) label.textContent = text;
}

/** Um só aviso, acima das mensagens, explica por que a IA não responde e onde resolver. */
function syncActivationNotice(state: 'inactive' | 'disconnected' | null) {
  const notice = document.getElementById('chatActivationNotice');
  const title = document.getElementById('chatActivationTitle');
  const text = document.getElementById('chatActivationText');
  const action = document.getElementById('chatActivationAction');
  if (!notice || !title || !text || !action) return;
  const canManage = currentUser?.canManageWorkspace === true;
  notice.hidden = !state;
  if (!state) return;
  if (state === 'disconnected') {
    title.textContent = 'A conta do Instagram está desconectada';
    text.textContent = canManage
      ? 'Reconecte a conta para a IA e a equipe voltarem a responder por aqui.'
      : 'Peça a quem administra o negócio para reconectar a conta.';
    action.dataset.chatNav = 'instagram-conexao';
    action.textContent = 'Reconectar Instagram';
  } else {
    title.textContent = 'A IA ainda não responde neste canal';
    text.textContent = canManage
      ? 'Faltam etapas na Ativação. Enquanto isso, você pode responder por aqui.'
      : 'Faltam etapas na Ativação, feitas por quem administra o negócio. Enquanto isso, você pode responder por aqui.';
    action.dataset.chatNav = 'ativacao';
    action.textContent = 'Ir para Ativação';
  }
  action.hidden = !canManage;
}

export function updateAiStatusUI() {
  const badge = document.getElementById('activeAiBadge');
  const toggleBtn = document.getElementById('toggleAiBtn');
  const sideText = document.getElementById('sideAiStatusText');
  const sideBtn = document.getElementById('sideToggleAiBtn');
  if (!badge || !toggleBtn || !sideText || !sideBtn) return;

  const target = dashboardState.conversations.find(
    (item) => item.id === dashboardState.activeConversationId,
  );
  const reason = dashboardState.activeAiPaused ? target?.handoff_reason : null;
  for (const id of ['chatHandoffNotice']) {
    const notice = document.getElementById(id);
    if (!notice) continue;
    notice.classList.toggle('hidden', !reason);
    notice.querySelector('[data-handoff-reason]').textContent =
      typeof reason === 'string' ? reason : '';
    const resume = notice.querySelector('[data-handoff-resume]');
    if (resume)
      resume.textContent =
        reason && target?.ai_resume_at
          ? `Se ninguém da equipe responder, a IA volta a atender ${aiResumeWhen(target.ai_resume_at)}.`
          : '';
  }
  const resumedAt = dashboardState.activeAiPaused ? null : target?.ai_auto_resumed_at;
  const autoNotice = document.getElementById('chatAutoResumeNotice');
  const recentResume = Boolean(resumedAt) && Date.now() - Date.parse(resumedAt!) < 86_400_000;
  if (autoNotice) {
    autoNotice.classList.toggle('hidden', !recentResume);
    autoNotice.querySelector('[data-auto-resume-text]').textContent = recentResume
      ? `Ninguém da equipe respondeu em 12 h depois da transferência, então a IA retomou ${aiResumeWhen(resumedAt!)}. Ela responde à próxima mensagem do contato.`
      : '';
  }

  const disconnected = activeChatChannel() === 'instagram' && target && !target.can_send;
  const inactive = Boolean(currentAccess) && !chatAiAvailable();
  syncActivationNotice(
    !target || (!disconnected && !inactive) ? null : disconnected ? 'disconnected' : 'inactive',
  );
  if (disconnected || inactive) {
    badge.className = 'hidden';
    toggleBtn.className = 'hidden';
    sideText.className = 'font-semibold text-pz-muted';
    sideText.textContent = disconnected
      ? 'Instagram desconectado'
      : 'IA ainda não ativada neste canal';
    sideBtn.classList.add('hidden');
    return;
  }

  if (currentUser?.canManageWorkspace && !isCrucialTrainingComplete(activeChatChannel())) {
    setBadge(badge, 'danger', 'Preencha os dados do negócio');
    setToggle(toggleBtn, 'danger', 'alert', 'Preencher informações');
    sideText.className = sideTones.danger;
    sideText.textContent = 'Aguardando dados do negócio';
    sideBtn.classList.add('hidden');
    return;
  }

  sideBtn.classList.remove('hidden');
  if (dashboardState.activeAiPaused) {
    // Transferência da IA: o contato precisa de alguém. Pausa pelo botão: só a IA parada.
    const status = reason ? 'Precisa de atendimento humano' : 'IA pausada';
    setBadge(badge, 'attention', status);
    setToggle(toggleBtn, 'primary', 'play', 'Reativar IA');
    sideText.className = sideTones.attention;
    sideText.textContent = status;
  } else {
    setBadge(badge, 'ai', 'IA disponível');
    setToggle(toggleBtn, 'secondary', 'pause', 'Pausar IA');
    sideText.className = sideTones.ai;
    sideText.textContent = 'IA disponível nesta conversa';
  }
}

export async function handleSendMessage(e) {
  e.preventDefault();
  const input = document.getElementById('messageInput');
  const conversationId = dashboardState.activeConversationId;
  const revision = channelRevision.value;
  const channel = activeChatChannel();
  const message = (channel === 'instagram' && attachmentInput()?.files?.[0]) || input.value.trim();
  if (sending || !message || !conversationId) return;
  const isCurrent = () =>
    revision === channelRevision.value && conversationId === dashboardState.activeConversationId;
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
  const revision = channelRevision.value;

  try {
    const res = await chatApi.pause(conversationId, targetState, activeChatChannel());
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    if (
      revision !== channelRevision.value ||
      conversationId !== dashboardState.activeConversationId
    )
      return;

    dashboardState.activeAiPaused = data.ai_paused ?? targetState;
    const target = dashboardState.conversations.find((c) => c.id === conversationId);
    if (target) {
      target.ai_paused = dashboardState.activeAiPaused ? 1 : 0;
      target.handoff_reason = data.handoff_reason ?? null;
      target.handoff_at = data.handoff_at ?? null;
      // Qualquer clique manual desliga a volta automática e o aviso de retomada.
      target.ai_resume_at = null;
      target.ai_auto_resumed_at = null;
    }
    updateAiStatusUI();
    renderConversationList();

    await loadConversations(true);
  } catch {
    showToast('Não foi possível alterar o status da IA.', 'rose');
  }
}
