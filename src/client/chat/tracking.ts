import { dashboardState } from '../state';
import { renderChatCrm } from '../chat-crm';
import { loadActiveMessages } from '../chat-page';
import type { ConversationAttribution, ConversationConversions } from '../../crm/tracking-contract';
import { activeChatChannel } from './context';

const trackingDialog = document.getElementById('chatTrackingDialog') as HTMLDialogElement | null;
let trackingConversation: string | null = null;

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
  renderChatCrm(null, null, null, loadActiveMessages);
  syncChatTrackingView();
}

export function renderChatTracking(
  attribution?: ConversationAttribution | null,
  conversions?: ConversationConversions,
  hasCrmDetails = false,
) {
  const details = document.getElementById('chatAttributionDetails');
  if (!details) return;
  trackingConversation = conversions || hasCrmDetails ? dashboardState.activeConversationId : null;
  details.hidden = currentAccess?.modules?.tracking !== true;
  document.getElementById('chatTrackingHeading')!.textContent = details.hidden
    ? 'Funil e follow-up'
    : 'Origem do contato';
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
    term.textContent = label;
    const description = document.createElement('dd');
    description.textContent = value;
    details.append(term, description);
  }
}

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
