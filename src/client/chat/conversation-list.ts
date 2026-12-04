import { h } from 'preact';
import { type ImportedContact, contactSearchTimerRef } from '../chat-page';
import { dashboardState } from '../state';
import { channelRevision } from '../core/state';
import { activeChatChannel } from './context';
import { chatAiAvailable } from './composer';
import { chatApi } from '../chat-api';
import { mountScreen } from '../components';
import {
  ConversationList,
  type ConversationListActions,
  type ConversationListState,
  type ConversationRow,
} from './conversation-list-view';

export const contactSearchRef = { value: { query: '', results: [] as ImportedContact[] } };

let status: ConversationListState['status'] = 'loading';
let listActions: ConversationListActions = { onSelect: () => {}, onOpenContact: () => {} };

/** Liga os cliques da lista ao controlador da página (definido em chat-page). */
export function setConversationListActions(actions: ConversationListActions) {
  listActions = actions;
}

const searchQuery = () =>
  ((document.getElementById('searchInput') as HTMLInputElement | null)?.value || '')
    .toLowerCase()
    .trim();

function statusOf(c: (typeof dashboardState.conversations)[number], available: boolean) {
  const ready = available && (activeChatChannel() !== 'instagram' || Boolean(c.can_send));
  if (!ready) return { label: 'IA Desligada', tone: 'danger' } as const;
  if (c.ai_paused !== 0)
    return {
      label: c.handoff_reason ? 'Atendimento humano' : 'IA pausada',
      tone: 'attention',
    } as const;
  return c.reply_scheduled_for != null
    ? ({ label: 'IA respondendo…', tone: 'ai' } as const)
    : ({ label: 'IA ativa', tone: 'ai' } as const);
}

function campaignOf(c: (typeof dashboardState.conversations)[number]) {
  if (!currentAccess?.modules?.tracking) return undefined;
  return (
    c.attribution_campaign ||
    (c.attribution_source === 'meta_instagram'
      ? 'Anúncio no Instagram'
      : c.attribution_source === 'meta_ctwa'
        ? 'Anúncio Meta'
        : undefined)
  );
}

/** Marca a lista como carregando ou com erro; `ready` volta a mostrar as conversas. */
export function setConversationListStatus(next: ConversationListState['status']) {
  status = next;
  renderConversationList();
}

export function renderConversationList() {
  const container = document.getElementById('conversationList');
  if (!container) return;
  const search = searchQuery();
  const list = dashboardState.conversations || [];
  if (list.length) status = 'ready';
  const filtered = list.filter(
    (c) =>
      (c.contact_name || '').toLowerCase().includes(search) ||
      ('@' + (c.contact_username || '')).toLowerCase().includes(search) ||
      (c.contact_wa_id || '').includes(search) ||
      (c.last_body || '').toLowerCase().includes(search),
  );
  const contacts =
    activeChatChannel() === 'whatsapp' && search && search === contactSearchRef.value.query
      ? contactSearchRef.value.results.filter(
          (contact) => !list.some((row) => row.external_contact_id === contact.contact_id),
        )
      : [];
  const available = chatAiAvailable();
  const rows: ConversationRow[] = filtered.map((c) => ({
    id: c.id,
    name: c.contact_name || c.contact_wa_id,
    time: formatConversationItemTime(c.last_created_at),
    preview: (c.last_body || 'Sem mensagens').replace(/^\[Áudio transcrito\]:\s*/i, 'Áudio: '),
    outgoing: c.last_direction === 'out',
    status: statusOf(c, available),
    campaign: campaignOf(c),
    selected: c.id === dashboardState.activeConversationId,
  }));
  mountScreen(
    container,
    h(ConversationList, {
      state: {
        status,
        rows,
        contacts: contacts.map((contact) => ({
          id: contact.contact_id,
          name: contact.name || contact.username || contact.phone || 'Contato do WhatsApp',
          phone: contact.phone ?? undefined,
        })),
      },
      actions: listActions,
    }),
  );
}

export function filterChats() {
  clearTimeout(contactSearchTimerRef.value);
  renderConversationList();
  const query = searchQuery();
  if (activeChatChannel() !== 'whatsapp' || query.length < 2) return;
  const revision = channelRevision.value;
  contactSearchTimerRef.value = setTimeout(async () => {
    try {
      const response = await chatApi.contacts(query);
      if (!response.ok) return;
      const data = await response.json();
      if (revision !== channelRevision.value || searchQuery() !== query) return;
      contactSearchRef.value = { query, results: data.contacts ?? [] };
      renderConversationList();
    } catch {}
  }, 250);
}
