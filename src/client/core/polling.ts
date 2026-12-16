import { chatApi } from '../chat/chat-api';
import {
  activeAiPaused,
  activeChannel,
  activeChannelAccountId,
  activeConversationId,
  channelRevision,
  conversations,
  highestActiveMsgId,
  highestKnownMsgId,
  currentAccess,
} from './state';
import { chatHooks } from './chat-hooks';
import { syncServerTime } from './clock';
import { ApiError, handleRevokedResponse } from './fetch';

let polledMedia: { conversationId: string | null; ready: number } = {
  conversationId: null,
  ready: 0,
};
export const pollingState: {
  isPollingBusy: boolean;
  pollingInterval: ReturnType<typeof setInterval> | null;
} = {
  isPollingBusy: false,
  pollingInterval: null,
};

// Sincronização do chat em segundo plano.
export function startPolling() {
  if (pollingState.pollingInterval) clearInterval(pollingState.pollingInterval);
  pollingState.pollingInterval = setInterval(checkSync, 3500);
}

export function stopPolling() {
  if (pollingState.pollingInterval) {
    clearInterval(pollingState.pollingInterval);
    pollingState.pollingInterval = null;
  }
  pollingState.isPollingBusy = false;
}

export async function checkSync() {
  if (pollingState.isPollingBusy || document.hidden || document.body.dataset.view !== 'conversas')
    return;
  if (!currentAccess.value?.can_read_history) return;
  pollingState.isPollingBusy = true;
  try {
    const conversationId = activeConversationId.value;
    const channel = activeChannel.value;
    const revision = channelRevision.value;
    const data = await chatApi.sync(
      {
        conversationId,
        lastId: highestKnownMsgId.value,
        activeMessageId: highestActiveMsgId.value,
        channelAccountId: activeChannelAccountId.value,
      },
      channel,
    );
    if (revision !== channelRevision.value || document.body.dataset.view !== 'conversas') return;
    syncServerTime(data.server_time);

    if (data.has_new_global) {
      highestKnownMsgId.value = data.latest_id;
      await chatHooks.loadConversations(true);
    } else {
      const states = new Map(data.reply_states.map((state) => [state.id, state]));
      let changed = false;
      const updated = conversations.value.map((conversation) => {
        const state = states.get(conversation.id);
        const paused = state?.ai_paused ?? 0;
        const scheduled = state?.reply_scheduled_for ?? null;
        const handoff = state?.handoff_reason ?? null;
        if (
          conversation.ai_paused !== paused ||
          (conversation.reply_scheduled_for ?? null) !== scheduled ||
          (conversation.handoff_reason ?? null) !== handoff
        ) {
          changed = true;
          return {
            ...conversation,
            ai_paused: paused,
            reply_scheduled_for: scheduled,
            handoff_reason: handoff,
          };
        }
        return conversation;
      });
      if (changed) {
        conversations.value = updated;
        chatHooks.refresh();
      }
    }
    if (
      revision !== channelRevision.value ||
      !conversationId ||
      conversationId !== activeConversationId.value
    )
      return;

    const target = conversations.value.find((c) => c.id === conversationId);
    const canSend = data.active_can_send;
    if (
      target &&
      channel === 'instagram' &&
      canSend !== undefined &&
      Boolean(target.can_send) !== canSend
    ) {
      conversations.value = conversations.value.map((item) =>
        item.id === conversationId ? { ...item, can_send: Number(canSend) } : item,
      );
      chatHooks.refresh();
    }
    const reason = data.active_handoff_reason;
    const pauseChanged =
      activeAiPaused.value !== data.active_ai_paused ||
      (target?.handoff_reason ?? null) !== reason ||
      (target?.ai_resume_at ?? null) !== data.active_ai_resume_at ||
      (target?.ai_auto_resumed_at ?? null) !== data.active_ai_auto_resumed_at;
    if (pauseChanged) {
      activeAiPaused.value = data.active_ai_paused;
      if (target) {
        conversations.value = conversations.value.map((item) =>
          item.id === conversationId
            ? {
                ...item,
                ai_paused: activeAiPaused.value ? 1 : 0,
                handoff_reason: reason,
                handoff_at: data.active_handoff_at,
                ai_resume_at: data.active_ai_resume_at,
                ai_auto_resumed_at: data.active_ai_auto_resumed_at,
              }
            : item,
        );
      }
      chatHooks.refresh();
    }

    const previousMedia = polledMedia.conversationId === conversationId ? polledMedia.ready : 0;
    const ready = data.active_media_ready;
    if (data.has_new_active || previousMedia !== ready) {
      await chatHooks.loadActiveMessages();
    }
    polledMedia = { conversationId, ready };
  } catch (error) {
    // Falha passageira fica em silêncio; acesso retirado fecha a tela.
    if (error instanceof ApiError) handleRevokedResponse(error.status, error.code, true);
  } finally {
    pollingState.isPollingBusy = false;
  }
}
