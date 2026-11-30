import { dashboardState } from '../state';
import { renderChatCrm } from '../chat-crm';
import { loadActiveMessages } from '../chat-page';
import type { ConversationAttribution, ConversationConversions } from '../../crm/tracking-contract';
import { chatApi } from '../chat-api';
import { activeChatChannel } from './context';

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

export function syncChatTrackingView() {
  const modules = currentAccess?.modules;
  const enabled = Boolean(
    dashboardState.activeConversationId && (modules?.tracking || modules?.crm || modules?.followup),
  );
  const card = document.getElementById('chatTrackingCard');
  const mobileButton = document.getElementById('openChatTracking');
  const visible = enabled && trackingConversation === dashboardState.activeConversationId;
  if (card) card.hidden = !visible;
  const qualification = document.getElementById('chatQualification');
  const showDetails = visible || Boolean(qualification && !qualification.hidden);
  if (mobileButton) mobileButton.hidden = !showDetails;
  for (const [id, allowed] of [
    ['chatCrmDetail', modules?.crm],
    ['chatFollowupDetail', modules?.followup],
    ['chatAttributionDetails', modules?.tracking],
  ] as const) {
    if (!allowed) document.getElementById(id)?.setAttribute('hidden', '');
  }
  if (!showDetails && trackingDialog?.open) trackingDialog.close();
}

export function resetChatTracking() {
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

export function renderChatTracking(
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
    : 'Origem do contato';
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
        : source === 'meta_instagram'
          ? 'Anúncio no Instagram'
          : source === 'text_rule'
            ? attribution.source_label || 'Regra de mensagem'
            : source === 'organic'
              ? 'Orgânica'
              : 'Sem atribuição',
    ],
    ['Campanha', attribution?.campaign_label],
    ['Anúncio', attribution?.ad_headline || attribution?.ad_source_id],
    [
      'Anúncio identificado',
      activeChatChannel() === 'whatsapp'
        ? attribution?.has_ctwa_clid
          ? 'Sim (rastreamento ativo)'
          : 'Não identificado'
        : null,
    ],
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
  const qualification = document.getElementById('chatQualification');
  const mobile = document.getElementById('chatTrackingMobile');
  if (qualification) mobile?.append(qualification);
  mobile?.append(card);
  trackingDialog.showModal();
});
trackingDialog?.addEventListener('close', () => {
  const card = document.getElementById('chatTrackingCard');
  const home = document.getElementById('chatTrackingHome');
  const qualification = document.getElementById('chatQualification');
  if (qualification) home?.append(qualification);
  if (card) home?.append(card);
});
