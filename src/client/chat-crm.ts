import { h } from 'preact';
import type { SupportedChannel } from '../channels/core/channels';
import { mountScreen } from './components';
import { workspaceApi, type CrmDetail, type FollowupDetail } from './crm/crm-shared';
import { ChatFollowup, ChatOpportunity } from './crm/chat-panels';

export function renderChatCrm(
  id: string | null,
  crm: CrmDetail | null | undefined,
  followup: FollowupDetail | null | undefined,
  refresh: () => Promise<void>,
  channel: SupportedChannel = 'whatsapp',
) {
  const panel = document.getElementById('chatCrmDetail');
  const cadence = document.getElementById('chatFollowupDetail');
  if (!panel || !cadence) return;
  panel.hidden = !id || !crm || currentAccess?.modules?.crm !== true;
  cadence.hidden = !id || !followup || currentAccess?.modules?.followup !== true;
  const save = async (data: object, key?: string) => {
    await workspaceApi(
      '/api/channels/' + channel + '/conversations/' + encodeURIComponent(id!) + '/crm',
      'PATCH',
      data,
      key,
    );
    await refresh();
  };
  // A chave por conversa recomeça os blocos ao trocar de contato.
  mountScreen(
    panel,
    crm && !panel.hidden ? h(ChatOpportunity, { key: id, crm, onSave: save }) : h('span', null),
  );
  mountScreen(
    cadence,
    followup && !cadence.hidden
      ? h(ChatFollowup, { key: id, followup, onSave: save })
      : h('span', null),
  );
}
