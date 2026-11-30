import { type ImportedContact, contactSearchTimerRef } from '../chat-page';
import { dashboardState } from '../state';
import { activeChatChannel } from './context';
import { renderHtml, html } from '../html';
import { chatAiAvailable } from './composer';
import { chatApi } from '../chat-api';

export const contactSearchRef = { value: { query: '', results: [] as ImportedContact[] } };

export function renderConversationList() {
  const container = document.getElementById('conversationList');
  const search = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  const list = dashboardState.conversations || [];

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
  if (filtered.length === 0 && contacts.length === 0) {
    renderHtml(
      container,
      html`<div class="p-8 text-center text-pazo-muted text-xs">Nenhuma conversa encontrada.</div>`,
    );
    return;
  }

  const channelAvailable = chatAiAvailable();
  const instagram = activeChatChannel() === 'instagram';

  renderHtml(
    container,
    html`${filtered.map((c) => {
      const trainingComplete = channelAvailable && (!instagram || Boolean(c.can_send));
      const isSelected = c.id === dashboardState.activeConversationId;
      const initial = (c.contact_name || c.contact_wa_id)[0].toUpperCase();
      const timeStr = formatConversationItemTime(c.last_created_at);
      const isAiOn = trainingComplete && c.ai_paused === 0;
      const statusDotClass = !trainingComplete
        ? 'bg-rose-500'
        : isAiOn
          ? 'bg-[var(--pazo-accent)]'
          : 'bg-amber-500';
      const statusBadgeClass = !trainingComplete
        ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-800/40'
        : isAiOn
          ? 'bg-[var(--pazo-accent-soft)] text-[var(--pazo-accent)] border border-[var(--pazo-accent-line)] '
          : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800/40';
      const statusBadgeText = !trainingComplete
        ? 'IA Desligada'
        : isAiOn
          ? c.reply_scheduled_for != null
            ? 'IA respondendo…'
            : 'IA ativa'
          : 'IA Pausada';
      const campaign =
        currentAccess?.modules?.tracking &&
        (c.attribution_campaign ||
          (c.attribution_source === 'meta_instagram'
            ? 'Anúncio no Instagram'
            : c.attribution_source === 'meta_ctwa'
              ? 'Anúncio Meta'
              : ''));

      return html`<div
        data-chat-id="${c.id}"
        class="p-3.5 flex items-center gap-3 cursor-pointer transition select-none ${
          isSelected ? 'bg-pazo-accent-soft border-l-2 border-pazo-accent' : 'hover:bg-pazo-soft'
        }"
      >
        <div class="relative shrink-0">
          <div
            class="w-10 h-10 rounded-full bg-pazo-soft border border-pazo-line text-pazo-text flex items-center justify-center font-semibold text-sm uppercase"
          >
            ${initial}
          </div>
          <span
            class="absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-pazo-panel ${statusDotClass}"
          ></span>
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between gap-2 mb-0.5">
            <h4 class="text-xs font-semibold text-pazo-text truncate">
              ${c.contact_name || c.contact_wa_id}
            </h4>
            <span class="text-[10px] text-pazo-muted font-medium tabular-nums shrink-0"
              >${timeStr}</span
            >
          </div>
          <p class="text-[11px] text-pazo-muted truncate">
            ${
              c.last_direction === 'out' ? html`<span class="text-pazo-text/70">Você: </span>` : ''
            }${(c.last_body || 'Sem mensagens').replace(/^\[Áudio transcrito\]:\s*/i, 'Áudio: ')}
          </p>
          <div class="flex items-center gap-1.5 mt-1.5">
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${statusBadgeClass}">
              ${statusBadgeText}
            </span>
            ${
              campaign
                ? html`<span
                  class="truncate rounded-md bg-pazo-soft border border-pazo-line px-1.5 py-0.5 text-[10px] font-medium text-pazo-muted"
                  >${campaign}</span
                >`
                : ''
            }
          </div>
        </div>
      </div>`;
    })}${
      contacts.length
        ? html`<h3 class="px-3 pt-3 text-xs font-semibold">Contatos do WhatsApp</h3>${contacts.map(
            (contact) => html`<button
            type="button"
            data-imported-contact="${contact.contact_id}"
            class="block w-full px-3 py-2 text-left text-xs hover:bg-pazo-soft"
          >
            ${contact.name || contact.username || contact.phone || 'Contato do WhatsApp'}
            ${
              contact.phone ? html`<span class="block text-pazo-muted">${contact.phone}</span>` : ''
            }
          </button>`,
          )}`
        : ''
    }`,
  );
}

export function filterChats() {
  clearTimeout(contactSearchTimerRef.value);
  renderConversationList();
  const query = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  if (activeChatChannel() !== 'whatsapp' || query.length < 2) return;
  const revision = dashboardState.channelRevision;
  contactSearchTimerRef.value = setTimeout(async () => {
    try {
      const response = await chatApi.contacts(query);
      if (!response.ok) return;
      const data = await response.json();
      if (
        revision !== dashboardState.channelRevision ||
        (document.getElementById('searchInput')?.value || '').toLowerCase().trim() !== query
      )
        return;
      contactSearchRef.value = { query, results: data.contacts ?? [] };
      renderConversationList();
    } catch {}
  }, 250);
}
