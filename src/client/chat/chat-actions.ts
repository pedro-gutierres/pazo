import { goToTrainingAndHighlightMissing } from '../business/business-readiness';
import { chatApi } from './chat-api';
import { showToast } from '../core/feedback';
import { activeAiPaused, activeConversationId, channelRevision, currentUser } from '../core/state';
import { conversationCrmRoutes, type ConversationCrmBody } from '../../crm/crm-contract';
import type { ManualSendResult } from '../../channels/core/conversation-contract';
import { callApi } from '../core/api-client';
import { ApiError } from '../core/fetch';
import type { ClientConversationSummary } from '../core/client-types';
import { type ChatUiState, isTrainingComplete } from './chat-state-builder';
import { activeChatChannel } from './chat-context';

export interface ChatActionContext {
  ui: ChatUiState;
  draw: () => void;
  updateConversation: (id: string, changes: Partial<ClientConversationSummary>) => void;
  loadActiveMessages: () => Promise<void>;
  loadConversations: (isAutoRefresh?: boolean, more?: boolean) => Promise<void>;
  selectChat: (conversationId: string) => Promise<void>;
}

export async function openImportedChatContact(contact: string, ctx: ChatActionContext) {
  const revision = channelRevision.value;
  try {
    const data = await chatApi.openContact(contact);
    if (revision !== channelRevision.value) return;
    await ctx.loadConversations(true);
    if (revision === channelRevision.value) await ctx.selectChat(data.conversation_id);
  } catch {
    showToast('Não foi possível abrir o contato.', 'rose');
  }
}

/** O canal recusou, mas a resposta diz o que aconteceu com o envio e com a IA da conversa. */
function refusedSend(error: unknown): ManualSendResult {
  const result = error instanceof ApiError ? (error.payload as Partial<ManualSendResult>) : null;
  if (result && 'success' in result) return result as ManualSendResult;
  throw error;
}

export async function sendChatMessage(ctx: ChatActionContext) {
  const { ui, draw, updateConversation, loadActiveMessages, loadConversations } = ctx;
  const conversationId = activeConversationId.value;
  const revision = channelRevision.value;
  const channel = activeChatChannel();
  const message: File | string = (channel === 'instagram' && ui.attachment) || ui.draft.trim();
  if (ui.sending || !message || !conversationId) return;
  const isCurrent = () =>
    revision === channelRevision.value && conversationId === activeConversationId.value;
  ui.sending = true;
  draw();
  try {
    const data = await chatApi.send(conversationId, message, channel).catch(refusedSend);
    if (!isCurrent()) return;
    if (data.success || data.sent_parts || data.uncertain) {
      if (typeof message === 'string') ui.draft = '';
      ui.attachment = null;
    }
    if (data.ai_paused) {
      activeAiPaused.value = true;
      updateConversation(conversationId, { ai_paused: 1 });
    }
    if (data.warning) showToast(data.warning, 'amber');
    else if (!data.success || !data.channel_sent) throw new Error('Erro ao enviar mensagem');
    if (data.success || data.sent_parts) await loadActiveMessages();
    if (isCurrent()) await loadConversations(true);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      window.location.href = '/login';
      return;
    }
    if (isCurrent())
      showToast(err instanceof Error ? err.message : 'Erro ao enviar mensagem', 'rose');
  } finally {
    ui.sending = false;
    draw();
  }
}

export async function toggleChatAi(ctx: ChatActionContext) {
  const { draw, updateConversation, loadConversations } = ctx;
  const conversationId = activeConversationId.value;
  if (!conversationId) return;
  if (currentUser.value?.canManageWorkspace && !isTrainingComplete(activeChatChannel())) {
    goToTrainingAndHighlightMissing();
    return;
  }
  const targetState = !activeAiPaused.value;
  const revision = channelRevision.value;

  try {
    const data = await chatApi.pause(conversationId, targetState, activeChatChannel());
    if (revision !== channelRevision.value || conversationId !== activeConversationId.value) return;

    activeAiPaused.value = data.ai_paused;
    updateConversation(conversationId, {
      ai_paused: activeAiPaused.value ? 1 : 0,
      handoff_reason: data.handoff_reason,
      handoff_at: data.handoff_at,
      // Qualquer clique manual desliga a volta automática e o aviso de retomada.
      ai_resume_at: null,
      ai_auto_resumed_at: null,
    });
    draw();

    await loadConversations(true);
  } catch {
    showToast('Não foi possível alterar o status da IA.', 'rose');
  }
}

export async function saveConversationFollowup(data: ConversationCrmBody, ctx: ChatActionContext) {
  const id = activeConversationId.value;
  if (!id) return;
  const channel = activeChatChannel();
  const revision = channelRevision.value;
  await callApi(conversationCrmRoutes.update, {
    params: { channel, id },
    body: data,
    fallbackError: 'A operação não foi concluída.',
  });
  if (revision === channelRevision.value && id === activeConversationId.value)
    await ctx.loadActiveMessages();
}
