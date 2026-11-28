import {
  createChatAudioPlayers,
  renderChatBubble,
  renderChatMessageBody,
} from './chat-message-view';
import { conversationTab } from '../shared/dashboard-navigation';
import type { SupportedChannel } from '../channels/channels';
import { renderChatCrm } from './chat-crm';
import { chatApi } from './chat-api';
import { html, renderHtml, type TrustedHtml } from './html';
import { dashboardState } from './state';
import type { ConversationAttribution, ConversationConversions } from '../crm/tracking-contract';

let listRequest = 0;
let sending = false;
interface ImportedContact {
  contact_id: string;
  name: string | null;
  phone: string | null;
  username: string | null;
}
interface MessagePageItem {
  id: number;
  created_at: string;
}
let contactSearch = { query: '', results: [] as ImportedContact[] };
let contactSearchTimer: ReturnType<typeof setTimeout> | undefined;
let olderMessages: MessagePageItem[] = [];
let currentMessages: MessagePageItem[] = [];
let olderCursor: number | null = null;

function resetMessageHistory() {
  olderMessages = [];
  currentMessages = [];
  olderCursor = null;
}

function combineMessages(...pages: MessagePageItem[][]) {
  const messages = new Map<number, MessagePageItem>();
  for (const page of pages) for (const message of page) messages.set(message.id, message);
  return [...messages.values()].sort(
    (a, b) =>
      (parseIsoDate(a.created_at)?.getTime() ?? 0) - (parseIsoDate(b.created_at)?.getTime() ?? 0) ||
      a.id - b.id,
  );
}
const activeChatChannel = () => dashboardState.activeChannel ?? 'whatsapp';
const attachmentInput = () => document.getElementById('chatAttachInput') as HTMLInputElement | null;

function chatAiAvailable() {
  return (
    currentAccess?.channels?.[activeChatChannel()]?.can_operate ??
    currentAccess?.can_operate === true
  );
}

function updateChatComposer() {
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

function resetAttachment() {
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

function resetChatChannel(channel: SupportedChannel) {
  contactSearch = { query: '', results: [] };
  clearTimeout(contactSearchTimer);
  resetMessageHistory();
  dashboardState.activeChannel = channel;
  dashboardState.conversations = [];
  dashboardState.activeConversationId = null;
  dashboardState.activePhone = null;
  dashboardState.activeAiPaused = false;
  dashboardState.highestKnownMsgId = 0;
  dashboardState.highestActiveMsgId = 0;
  resetAttachment();
  closeImageLightbox();
  resetChatTracking();
  const search = document.getElementById('searchInput');
  search.value = '';
  search.placeholder =
    channel === 'instagram' ? 'Pesquisar conversa ou @usuário…' : 'Pesquisar conversa ou telefone…';
  document.getElementById('messageInput').value = '';
  document.getElementById('activeContactName').textContent = 'Nenhuma conversa selecionada';
  document.getElementById('sideContactName').textContent = 'Nenhuma conversa selecionada';
  for (const id of ['activeContactPhone', 'sideContactPhone', 'activeAvatar', 'sideAvatar'])
    document.getElementById(id).textContent = '—';
  for (const id of [
    'activeAiBadge',
    'toggleAiBtn',
    'sideToggleAiBtn',
    'chatHandoffNotice',
    'sideHandoffNotice',
  ]) {
    document.getElementById(id)?.classList.add('hidden');
  }
  for (const id of ['btnClearChat', 'btnScheduleThisPatient'])
    document.getElementById(id).disabled = true;
  document.getElementById('sideAiStatusText').textContent = 'Aguardando seleção';
  document.getElementById('sideProcedureDetected').replaceChildren();
  document.getElementById('messagesArea').replaceChildren();
  updateChatComposer();
  renderHtml(
    document.getElementById('conversationList'),
    html`<p class="p-8 text-center text-pazo-muted text-xs" role="status">
      Sincronizando conversas…
    </p>`,
  );
}

// 4. ATENDIMENTO WHATSAPP MULTI-CHAT
async function loadConversations(isAutoRefresh = false) {
  const request = ++listRequest;
  const channel = activeChatChannel();
  const revision = dashboardState.channelRevision;
  try {
    const res = await chatApi.list(channel);
    const data = await res.json();
    if (request !== listRequest || revision !== dashboardState.channelRevision) return;
    if (!res.ok) throw new Error(data.error || 'Conversas indisponíveis.');
    if (data.server_time) syncServerTime(data.server_time);
    dashboardState.conversations = (data.conversations || []).map((c) => ({
      ...c,
      contact_wa_id: c.external_contact_id,
      last_status: c.last_status || 'received',
    }));

    const countSpan = document.getElementById('chatCount');
    if (countSpan) countSpan.innerText = `${dashboardState.conversations.length} conversas ativas`;

    renderConversationList();
    updateChatComposer();

    if (dashboardState.activeConversationId) {
      const current = dashboardState.conversations.find(
        (c) => c.id === dashboardState.activeConversationId,
      );
      if (current && typeof current.ai_paused !== 'undefined') {
        dashboardState.activeAiPaused = current.ai_paused === 1;
        updateAiStatusUI();
      }
    }

    if (
      !dashboardState.activeConversationId &&
      dashboardState.conversations.length > 0 &&
      !isAutoRefresh
    ) {
      selectChat(dashboardState.conversations[0].id);
    }
  } catch (err) {
    if (request !== listRequest || revision !== dashboardState.channelRevision) return;
    console.error('Erro ao carregar conversas:', err);
    const list = dashboardState.conversations || [];
    const container = document.getElementById('conversationList');
    if (container && list.length === 0) {
      renderHtml(
        container,
        html`<div class="p-8 text-center text-pazo-danger text-xs" role="alert">
          Erro ao sincronizar conversas. Tentando reconectar…
        </div>`,
      );
    }
  }
}

function renderConversationList() {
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
    activeChatChannel() === 'whatsapp' && search && search === contactSearch.query
      ? contactSearch.results.filter(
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
          ? 'IA respondendo'
          : 'IA Pausada';
      const campaign =
        currentAccess?.modules?.tracking &&
        (c.attribution_campaign || (c.attribution_source === 'meta_ctwa' ? 'Anúncio Meta' : ''));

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

async function selectChat(conversationId) {
  if (
    dashboardState.activeConversationId === conversationId &&
    dashboardState.highestActiveMsgId > 0
  )
    return;
  const target = dashboardState.conversations.find((c) => c.id === conversationId);
  if (!target) return;
  resetMessageHistory();
  dashboardState.activeConversationId = conversationId;
  dashboardState.activePhone = target.external_contact_id || target.contact_wa_id;
  resetAttachment();
  document.getElementById('messageInput').value = '';
  dashboardState.highestActiveMsgId = 0;
  resetChatTracking();

  const phone =
    activeChatChannel() === 'instagram' && target.contact_username
      ? '@' + target.contact_username
      : dashboardState.activePhone;
  const name = target.contact_name || phone;
  const initial = name[0].toUpperCase();

  document.getElementById('activeContactName').innerText = name;
  document.getElementById('activeContactPhone').innerText = phone;
  document.getElementById('activeAvatar').innerText = initial;

  document.getElementById('sideContactName').innerText = name;
  document.getElementById('sideContactPhone').innerText = phone;
  document.getElementById('sideAvatar').innerText = initial;

  // Habilita controles
  applyCommercialLocks();
  updateChatComposer();
  document.getElementById('btnScheduleThisPatient').disabled =
    currentAccess?.modules?.agenda !== true;
  document.getElementById('btnClearChat').disabled = false;

  // Atualiza imediatamente o status da IA para o contato selecionado
  dashboardState.activeAiPaused = target ? target.ai_paused === 1 : false;
  updateAiStatusUI();

  renderConversationList();

  renderHtml(
    document.getElementById('messagesArea'),
    html`<div class="h-full flex items-center justify-center text-pazo-muted text-xs">
      <i
        class="fa-solid fa-circle-notch fa-spin text-sm mr-2 text-pazo-accent"
        aria-hidden="true"
      ></i>
      Abrindo conversa…
    </div>`,
  );

  await loadActiveMessages();
}

async function loadActiveMessages() {
  const conversationId = dashboardState.activeConversationId;
  if (!conversationId) return;
  const channel = activeChatChannel();
  const revision = dashboardState.channelRevision;
  try {
    const res = await chatApi.messages(conversationId, channel);
    const data = await res.json();
    if (
      !res.ok ||
      revision !== dashboardState.channelRevision ||
      conversationId !== dashboardState.activeConversationId
    )
      return;
    if (data.server_time) syncServerTime(data.server_time);
    const msgs = data.messages || [];

    dashboardState.activeAiPaused = data.conversation?.ai_paused === 1;
    const target = dashboardState.conversations.find((item) => item.id === conversationId);
    if (target && data.conversation) {
      target.ai_paused = data.conversation.ai_paused;
      target.handoff_reason = data.conversation.handoff_reason ?? null;
      target.handoff_at = data.conversation.handoff_at ?? null;
    }
    updateAiStatusUI();

    if (msgs.length > 0) {
      dashboardState.highestActiveMsgId = data.latest_id ?? Math.max(...msgs.map((m) => m.id));
    }

    if (channel === 'whatsapp') {
      if (!msgs.length) resetMessageHistory();
      currentMessages = msgs;
      if (!olderMessages.length) olderCursor = data.before ?? null;
      renderMessages(combineMessages(olderMessages, currentMessages));
    } else renderMessages(msgs);
    detectProcedureFromChat(msgs);
    renderChatTracking(data.attribution, data.conversions, Boolean(data.followup || data.crm));
    renderChatCrm(
      conversationId,
      data.crm,
      data.followup,
      async () => {
        if (
          revision === dashboardState.channelRevision &&
          conversationId === dashboardState.activeConversationId
        )
          await loadActiveMessages();
      },
      channel,
    );
  } catch (err) {
    console.error('Erro ao carregar mensagens:', err);
  }
}

const conversionForm = document.getElementById('chatConversionForm') as HTMLFormElement | null;
const conversionToggle = document.getElementById('toggleChatConversion');
const trackingDialog = document.getElementById('chatTrackingDialog') as HTMLDialogElement | null;
const amountFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const saleDateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
let conversionDraft:
  | { conversationId: string; value: number; notes: string; key: string; expectedCount: number }
  | undefined;
let trackingConversation: string | null = null;
let currentSaleCount = 0;

function syncChatTrackingView() {
  const modules = currentAccess?.modules;
  const enabled = Boolean(
    dashboardState.activeConversationId && (modules?.tracking || modules?.crm || modules?.followup),
  );
  const card = document.getElementById('chatTrackingCard');
  const mobileButton = document.getElementById('openChatTracking');
  const visible = enabled && trackingConversation === dashboardState.activeConversationId;
  if (card) card.hidden = !visible;
  if (mobileButton) mobileButton.hidden = !visible;
  for (const [id, allowed] of [
    ['chatCrmDetail', modules?.crm],
    ['chatFollowupDetail', modules?.followup],
    ['chatAttributionDetails', modules?.tracking],
  ] as const) {
    if (!allowed) document.getElementById(id)?.setAttribute('hidden', '');
  }
  if (!enabled && trackingDialog?.open) trackingDialog.close();
}

function resetChatTracking() {
  trackingConversation = null;
  conversionDraft = undefined;
  currentSaleCount = 0;
  renderChatCrm(null, null, null, loadActiveMessages);
  if (conversionForm) {
    conversionForm.reset();
    conversionForm.hidden = true;
  }
  conversionToggle?.setAttribute('aria-expanded', 'false');
  const status = document.getElementById('chatConversionStatus');
  if (status) status.textContent = '';
  syncChatTrackingView();
}

function renderChatTracking(
  attribution?: ConversationAttribution | null,
  conversions?: ConversationConversions,
  hasCrmDetails = false,
) {
  const details = document.getElementById('chatAttributionDetails');
  const total = document.getElementById('chatConversionTotal');
  const history = document.getElementById('chatConversionList');
  if (!details || !total || !history) return;
  trackingConversation = conversions || hasCrmDetails ? dashboardState.activeConversationId : null;
  currentSaleCount = conversions?.count ?? 0;
  details.hidden = currentAccess?.modules?.tracking !== true;
  document.getElementById('chatTrackingHeading')!.textContent = details.hidden
    ? 'Oportunidade e follow-up'
    : 'Origem do tráfego';
  document.getElementById('chatSales')!.hidden = !conversions;
  syncChatTrackingView();
  if (!conversions) return;
  details.replaceChildren();
  const source = attribution?.source;
  for (const [label, value] of [
    [
      'Origem',
      source === 'meta_ctwa'
        ? 'Anúncio Meta'
        : source === 'text_rule'
          ? attribution.source_label || 'Regra de mensagem'
          : source === 'organic'
            ? 'Orgânica'
            : 'Sem atribuição',
    ],
    ['Campanha', attribution?.campaign_label],
    ['Anúncio', attribution?.ad_headline || attribution?.ad_source_id],
    ['Clique do WhatsApp', attribution?.has_ctwa_clid ? 'Capturado' : 'Sem identificação'],
  ]) {
    if (!value) continue;
    const term = document.createElement('dt');
    term.className = 'font-semibold';
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    details.append(term, description);
  }
  total.textContent = conversions.count
    ? conversions.count +
      (conversions.count === 1 ? ' venda · ' : ' vendas · ') +
      amountFormat.format(conversions.total_cents / 100)
    : 'Nenhuma venda registrada.';
  history.replaceChildren();
  for (const sale of conversions.recent) {
    const row = document.createElement('li');
    row.className = 'rounded-lg border border-pazo-line bg-pazo-panel p-2 break-words';
    const date = new Date(sale.created_at.replace(' ', 'T') + 'Z');
    const description = document.createElement('strong');
    description.textContent = amountFormat.format(sale.value_cents / 100) + ' · ' + sale.actor_name;
    const meta = document.createElement('p');
    meta.textContent = Number.isNaN(date.valueOf()) ? '' : saleDateFormat.format(date);
    row.append(description, meta);
    if (sale.notes) {
      const note = document.createElement('p');
      note.textContent = sale.notes;
      row.append(note);
    }
    history.append(row);
  }
}

conversionToggle?.addEventListener('click', async () => {
  if (!conversionForm) return;
  const id = dashboardState.activeConversationId;
  const opening = conversionForm.hidden;
  if (opening) await loadActiveMessages();
  if (id !== dashboardState.activeConversationId) return;
  conversionForm.hidden = !opening;
  conversionToggle.setAttribute('aria-expanded', String(opening));
  if (opening) conversionForm.querySelector('input')?.focus();
});

conversionForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const conversationId = dashboardState.activeConversationId;
  const status = document.getElementById('chatConversionStatus');
  const submit = (event as SubmitEvent).submitter as HTMLButtonElement | null;
  if (
    !conversationId ||
    !status ||
    submit?.disabled ||
    (!currentAccess?.modules?.tracking && !currentAccess?.modules?.crm)
  )
    return;
  const fields = new FormData(conversionForm);
  const value = Number(fields.get('value'));
  const notes = String(fields.get('notes') || '').trim();
  if (
    conversionDraft?.conversationId !== conversationId ||
    conversionDraft.value !== value ||
    conversionDraft.notes !== notes
  ) {
    conversionDraft = {
      conversationId,
      value,
      notes,
      key: crypto.randomUUID(),
      expectedCount: currentSaleCount,
    };
  }
  if (submit) submit.disabled = true;
  status.textContent = 'Salvando venda…';
  try {
    const response = await chatApi.conversion(
      conversationId,
      value,
      notes,
      conversionDraft.key,
      conversionDraft.expectedCount,
      activeChatChannel(),
    );
    const data = await response.json();
    if (conversationId !== dashboardState.activeConversationId) return;
    if (!response.ok) {
      if (response.status === 409) {
        conversionDraft = undefined;
        await loadActiveMessages();
      }
      throw new Error(data.error || 'Não foi possível salvar a venda.');
    }
    conversionDraft = undefined;
    conversionForm.reset();
    conversionForm.hidden = true;
    conversionToggle?.setAttribute('aria-expanded', 'false');
    status.textContent = 'Venda registrada.';
    await loadActiveMessages();
  } catch (error) {
    if (conversationId === dashboardState.activeConversationId)
      status.textContent =
        error instanceof Error ? error.message : 'Não foi possível salvar a venda.';
  } finally {
    if (submit) submit.disabled = false;
  }
});

document.getElementById('openChatTracking')?.addEventListener('click', () => {
  const card = document.getElementById('chatTrackingCard');
  if (!card || !trackingDialog || trackingDialog.open) return;
  document.getElementById('chatTrackingMobile')?.append(card);
  trackingDialog.showModal();
});
trackingDialog?.addEventListener('close', () => {
  const card = document.getElementById('chatTrackingCard');
  if (card) document.getElementById('chatTrackingHome')?.append(card);
});

const { bindAudioPlayers, toggleAudioPlayback, toggleAudioTranscript } = createChatAudioPlayers(
  () => document.getElementById('messagesArea'),
);

function mediaUrl(id: number, attachment?: number, download = false) {
  const query = new URLSearchParams({ msg_id: String(id) });
  const workspace = window.__PAZO_CONTEXT__?.workspaceSlug;
  if (workspace) query.set('w', workspace);
  if (attachment !== undefined) query.set('attachment', String(attachment));
  if (download) query.set('download', '1');
  return '/api/media?' + query.toString();
}

function openImageLightbox(msgId, attachment?: number) {
  const modal = document.getElementById('imageLightboxModal');
  const img = document.getElementById('lightboxImg');
  const dl = document.getElementById('lightboxDownloadBtn');
  if (!modal || !img || !dl) return;
  delete modal.dataset.simulation;
  img.src = mediaUrl(msgId, attachment);
  dl.href = mediaUrl(msgId, attachment, true);
  modal.classList.remove('hidden');
}

function closeImageLightbox() {
  const modal = document.getElementById('imageLightboxModal');
  const img = document.getElementById('lightboxImg');
  if (modal) modal.classList.add('hidden');
  if (img) img.src = '';
}

async function loadOlderMessages(button: HTMLButtonElement) {
  const id = dashboardState.activeConversationId;
  const before = olderCursor;
  if (!id || !before || activeChatChannel() !== 'whatsapp' || button.disabled) return;
  const revision = dashboardState.channelRevision;
  button.disabled = true;
  try {
    const response = await chatApi.messages(id, 'whatsapp', before);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (id !== dashboardState.activeConversationId || revision !== dashboardState.channelRevision)
      return;
    olderMessages = combineMessages(data.messages ?? [], olderMessages);
    olderCursor = data.before ?? null;
    renderMessages(combineMessages(olderMessages, currentMessages), true);
    document.querySelector('[data-chat-action="older"]')?.focus();
  } catch {
    showToast('Não foi possível carregar as mensagens anteriores.', 'rose');
  } finally {
    button.disabled = false;
  }
}

function renderMessages(msgs, keepScroll = false) {
  const area = document.getElementById('messagesArea');
  if (msgs.length === 0) {
    renderHtml(
      area,
      html`<div class="h-full flex items-center justify-center text-pazo-muted text-xs">
        Nenhuma mensagem nesta conversa ainda.
      </div>`,
    );
    return;
  }

  const previousHeight = area.scrollHeight;
  const previousTop = area.scrollTop;
  let lastDateKey = null;
  const htmlParts: TrustedHtml[] =
    olderCursor && activeChatChannel() === 'whatsapp'
      ? [
          html`<button type="button" class="pazo-secondary self-center" data-chat-action="older">
            Carregar mensagens anteriores
          </button>`,
        ]
      : [];

  msgs.forEach((m) => {
    const d = parseIsoDate(m.created_at);
    const dateKey = d ? getBrasiliaDateKey(d) : 'sem_data';

    if (d && dateKey !== lastDateKey) {
      lastDateKey = dateKey;
      const dividerLabel = getWhatsAppDateDividerLabel(d);
      htmlParts.push(html`<div class="flex justify-center my-3.5 sticky top-1 z-10 select-none">
        <span
          class="px-3.5 py-1 rounded-lg text-[10px] font-semibold uppercase tracking-wider bg-pazo-panel text-pazo-muted border border-pazo-line"
        >
          ${dividerLabel}
        </span>
      </div>`);
    }

    const isPatient = m.direction === 'in';
    const isHumanAgent = m.status === 'human';
    const timeStr = formatMessageTime(m.created_at);
    const extras = (m.attachments || []).map((file) => {
      const position = Number(file.position);
      const url = mediaUrl(m.id, position);
      return file.media_type === 'image'
        ? html`<img
              loading="lazy"
              src="${url}"
              alt="Foto da conversa"
              data-chat-action="image"
              data-msg-id="${m.id}"
              data-attachment="${position}"
              class="max-w-full max-h-64 rounded-xl cursor-zoom-in"
            /><span class="hidden">Foto indisponível</span>`
        : html`<audio
            controls
            preload="metadata"
            src="${url}"
            class="max-w-full"
            aria-label="Áudio da conversa"
          ></audio>`;
    });
    const bodyHtml = html`${renderChatMessageBody(m, mediaUrl)}${extras}`;

    htmlParts.push(
      renderChatBubble({
        isPatient,
        isHumanAgent,
        bodyHtml,
        timeStr,
        delivery:
          m.wa_origin === 'business_app'
            ? 'Enviada pelo celular'
            : m.wa_origin === 'history'
              ? 'Histórico importado'
              : m.channel === 'instagram'
                ? 'Envio confirmado pela Meta'
                : 'Entregue e sincronizado',
      }),
    );
  });

  renderHtml(area, html`${htmlParts}`);
  bindAudioPlayers();
  area.scrollTop = keepScroll
    ? area.scrollHeight - previousHeight + previousTop
    : area.scrollHeight;
}

function updateAiStatusUI() {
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

async function handleSendMessage(e) {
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

async function handleToggleAi() {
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

function detectProcedureFromChat(msgs) {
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

function openAppointmentModalForCurrentPatient() {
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

async function handleClearCurrentChat() {
  const conversationId = dashboardState.activeConversationId;
  const revision = dashboardState.channelRevision;
  if (!conversationId) return;
  const channel = activeChatChannel();
  await window.pazoUI.runConfirmedAction(
    {
      title: 'Apagar histórico de mensagens?',
      action: 'Apagar histórico',
      danger: true,
    },
    async () => {
      try {
        const res = await chatApi.clear(conversationId, channel);
        if (!res.ok) throw new Error('Não foi possível limpar o histórico.');
        if (
          revision !== dashboardState.channelRevision ||
          conversationId !== dashboardState.activeConversationId
        )
          return;
        await loadActiveMessages();
        await loadConversations(true);
      } catch (err) {
        showToast('Não foi possível limpar o histórico.', 'rose');
      }
    },
  );
}

function filterChats() {
  clearTimeout(contactSearchTimer);
  renderConversationList();
  const query = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  if (activeChatChannel() !== 'whatsapp' || query.length < 2) return;
  const revision = dashboardState.channelRevision;
  contactSearchTimer = setTimeout(async () => {
    try {
      const response = await chatApi.contacts(query);
      if (!response.ok) return;
      const data = await response.json();
      if (
        revision !== dashboardState.channelRevision ||
        (document.getElementById('searchInput')?.value || '').toLowerCase().trim() !== query
      )
        return;
      contactSearch = { query, results: data.contacts ?? [] };
      renderConversationList();
    } catch {}
  }, 250);
}

async function openImportedContact(contact: string) {
  const revision = dashboardState.channelRevision;
  try {
    const response = await chatApi.openContact(contact);
    const data = await response.json();
    if (!response.ok) throw new Error();
    if (revision !== dashboardState.channelRevision) return;
    await loadConversations(true);
    if (revision === dashboardState.channelRevision) await selectChat(data.conversation_id);
  } catch {
    showToast('Não foi possível abrir o contato.', 'rose');
  }
}

document.getElementById('chatAttachButton')?.addEventListener('click', () => {
  if (attachmentInput()?.files?.length) {
    resetAttachment();
    updateChatComposer();
  } else attachmentInput()?.click();
});
attachmentInput()?.addEventListener('change', () => {
  const file = attachmentInput()?.files?.[0];
  const status = document.getElementById('chatAttachmentStatus');
  if (status && file) {
    status.textContent = file.name + ' · Clique no clipe para remover.';
    status.hidden = false;
    document.getElementById('chatAttachButton')?.setAttribute('aria-label', 'Remover anexo');
  } else resetAttachment();
  updateChatComposer();
});

const imageLightboxModalEl = document.getElementById('imageLightboxModal');
imageLightboxModalEl?.addEventListener('click', (event) => {
  if (
    event.target === imageLightboxModalEl ||
    (event.target instanceof Element && event.target.closest('[data-close-image-lightbox]'))
  ) {
    closeImageLightbox();
  }
});

// Bind page controls once; rendered rows use delegation so refreshes keep working.
document.getElementById('searchInput')?.addEventListener('input', filterChats);
document.getElementById('chatSendForm')?.addEventListener('submit', handleSendMessage);
for (const id of ['toggleAiBtn', 'sideToggleAiBtn'])
  document.getElementById(id)?.addEventListener('click', handleToggleAi);
document
  .getElementById('btnScheduleThisPatient')
  ?.addEventListener('click', openAppointmentModalForCurrentPatient);
document.getElementById('btnClearChat')?.addEventListener('click', handleClearCurrentChat);
document.getElementById('conversationList')?.addEventListener('click', (event) => {
  const row = event.target.closest('[data-chat-id]');
  if (row) selectChat(row.dataset.chatId);
  else {
    const contact = event.target.closest('[data-imported-contact]')?.dataset.importedContact;
    if (contact) void openImportedContact(contact);
  }
});
document.getElementById('messagesArea')?.addEventListener('click', (event) => {
  const control = event.target.closest('[data-chat-action]');
  if (!control) return;
  const id = Number(control.dataset.msgId);
  if (control.dataset.chatAction === 'older') void loadOlderMessages(control as HTMLButtonElement);
  if (control.dataset.chatAction === 'play') toggleAudioPlayback(id);
  if (control.dataset.chatAction === 'transcript') toggleAudioTranscript(id);
  if (control.dataset.chatAction === 'image')
    openImageLightbox(
      id,
      control.dataset.attachment === undefined ? undefined : Number(control.dataset.attachment),
    );
});
document.getElementById('messagesArea')?.addEventListener(
  'error',
  (event) => {
    if (event.target.matches('img[data-chat-action="image"]')) {
      event.target.classList.add('hidden');
      event.target.nextElementSibling?.classList.remove('hidden');
    }
  },
  true,
);
document.getElementById('viewChat')?.addEventListener('click', (event) => {
  const action = event.target.closest('[data-chat-nav]')?.dataset.chatNav;
  if (action === 'business-config') goToTrainingAndHighlightMissing();
});

async function openChannelChat(channel: SupportedChannel, conversationId?: string) {
  if (activeChatChannel() !== channel) resetChatChannel(channel);
  if (!currentAccess?.can_read_history) return;
  const revision = dashboardState.channelRevision;
  await loadConversations(Boolean(conversationId));
  if (
    conversationId &&
    revision === dashboardState.channelRevision &&
    document.body.dataset.view === 'chat'
  ) {
    await selectChat(conversationId);
  }
}

async function openCrmChat(id: string, channel: SupportedChannel = 'whatsapp') {
  await window.selectNavigationTab?.(conversationTab(channel), { conversationId: id });
}

Object.assign(window, {
  openChannelChat,
  openCrmChat,
  updateChatComposer,
  loadConversations,
  renderConversationList,
  selectChat,
  loadActiveMessages,
  syncChatTrackingView,
  toggleAudioPlayback,
  toggleAudioTranscript,
  openImageLightbox,
  closeImageLightbox,
  updateAiStatusUI,
  handleSendMessage,
  handleToggleAi,
  openAppointmentModalForCurrentPatient,
  handleClearCurrentChat,
  filterChats,
});
