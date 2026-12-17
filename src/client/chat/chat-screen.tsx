import type { ConversationCrmBody } from '../../crm/crm-contract';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { SupportedChannel } from '../../shared/types';
import { cx, InstagramIcon, initials, WhatsAppIcon } from '../components';
import { AlertIcon, ChartIcon, PauseIcon, PlayIcon, SearchIcon } from '../components/icons';
import type { CrmDetail, FollowupDetail } from '../crm/crm-shared';
import { ChatComposer } from './chat-composer';
import {
  buildAttributionRows,
  type ChatAttributionRow,
  ChatDetailPane,
  type ChatQualificationItem,
} from './chat-detail-pane';
import { ConversationList, type ConversationListState } from './conversation-list-view';
import { MessageLog, type MessageLogState } from './message-log';

export { buildAttributionRows, type ChatAttributionRow, type ChatQualificationItem };

export type ChatActiveContact = {
  id: string;
  name: string;
  phone: string;
  accountLabel?: string;
};

export type ChatAiUiState = {
  badgeClass: string;
  badgeText: string;
  toggleClass: string;
  toggleIcon: 'alert' | 'play' | 'pause' | null;
  toggleText: string;
  sideTextClass: string;
  sideText: string;
  showSideToggle: boolean;
  activationNotice: {
    title: string;
    text: string;
    nav: string;
    actionLabel: string;
    canManage: boolean;
  } | null;
  handoffReason: string | null;
  handoffResume: string;
  autoResumeText: string;
};

export type ChatScreenState = {
  /** Só acompanha: lê as conversas, sem responder, pausar a IA nem mexer no follow-up. */
  viewOnly?: boolean;
  channel: SupportedChannel;
  channelReset: boolean;
  accountFilter?: { selected: number | null; options: Array<{ id: number; label: string }> };
  search: string;
  totalCount: number;
  hasMore: boolean;
  list: ConversationListState;
  active: ChatActiveContact | null;
  ai: ChatAiUiState;
  messages: MessageLogState;
  scroll: { token: number; keepScroll: boolean };
  draft: string;
  sending: boolean;
  composerAvailable: boolean;
  attachmentName: string | null;
  qualification: ChatQualificationItem[];
  showTrackingCard: boolean;
  trackingVisible: boolean;
  attributionRows: ChatAttributionRow[];
  crmVisible: boolean;
  crm: CrmDetail | null;
  followupVisible: boolean;
  followup: FollowupDetail | null;
  mobileDetailsOpen: boolean;
};

export type ChatScreenActions = {
  onChannel: (channel: SupportedChannel) => void;
  onAccountFilter?: (accountId: number | null) => void;
  onSearch: (query: string) => void;
  onSelect: (id: string) => void;
  onOpenContact: (contact: string) => void;
  onLoadMore: () => void;
  onOlderMessages: () => void;
  onOpenImage: (id: number, attachment?: number) => void;
  onPlayError: () => void;
  onDraft: (text: string) => void;
  onAttachment: (file: File | null) => void;
  onSend: () => void;
  onToggleAi: () => void;
  onNavigate: (tab: string) => void;
  onSaveFollowup: (body: ConversationCrmBody) => Promise<void>;
  onOpenMobileDetails: () => void;
  onCloseMobileDetails: () => void;
};

const secondary =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-[13px] font-medium text-pz-ink hover:bg-pz-soft disabled:cursor-not-allowed disabled:opacity-50';
const field =
  'w-full rounded-lg border border-pz-control bg-pz-panel px-3 py-2 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft';

function ToggleIcon({ kind }: { kind: ChatAiUiState['toggleIcon'] }) {
  if (kind === 'alert') return <AlertIcon size={14} class="h-3.5 w-3.5" />;
  if (kind === 'play') return <PlayIcon size={14} class="h-3.5 w-3.5" />;
  if (kind === 'pause') return <PauseIcon size={14} class="h-3.5 w-3.5" />;
  return null;
}

/** Tela de Conversas: lista do canal, histórico, envio e painel lateral de detalhes. */
export function ChatScreen({
  state,
  actions,
}: {
  state: ChatScreenState;
  actions: ChatScreenActions;
}) {
  const messagesRef = useRef<HTMLDivElement>(null);
  const lastScroll = useRef({ token: 0, height: 0, top: 0 });

  const instagram = state.channel === 'instagram';
  const showDetails = state.showTrackingCard || state.qualification.length > 0;
  const mobileOpen = state.mobileDetailsOpen && showDetails;

  useLayoutEffect(() => {
    const root = messagesRef.current;
    if (!root) return;
    if (state.scroll.token !== lastScroll.current.token) {
      const prev = lastScroll.current;
      root.scrollTop = state.scroll.keepScroll
        ? root.scrollHeight - prev.height + prev.top
        : root.scrollHeight;
      lastScroll.current = {
        token: state.scroll.token,
        height: root.scrollHeight,
        top: root.scrollTop,
      };
    } else {
      lastScroll.current.height = root.scrollHeight;
      lastScroll.current.top = root.scrollTop;
    }
  });

  const avatarText = state.active ? initials(state.active.name) : state.channelReset ? '—' : '?';
  const headerName = state.active
    ? state.active.name
    : state.channelReset
      ? 'Nenhuma conversa selecionada'
      : 'Selecione uma conversa';
  const sideName = state.active ? state.active.name : 'Nenhuma conversa selecionada';
  const headerPhone = state.active
    ? state.active.phone
    : state.channelReset
      ? '—'
      : 'Nenhum chat selecionado';
  const sidePhone = state.active ? state.active.phone : state.channelReset ? '—' : '-';

  return (
    <>
      <aside class="pz-chat-contacts flex shrink-0 flex-col border-r border-pz-line bg-pz-panel">
        <div class="flex flex-col gap-2.5 border-b border-pz-line p-3">
          <fieldset class="pz-segmented m-0 border-0" aria-label="Canal">
            <button
              type="button"
              data-conversation-channel="whatsapp"
              aria-pressed={state.channel === 'whatsapp' ? 'true' : 'false'}
              class="pz-segment"
              onClick={() => actions.onChannel('whatsapp')}
            >
              <WhatsAppIcon size={16} class="h-4 w-4" />
              <span>WhatsApp</span>
            </button>
            <button
              type="button"
              data-conversation-channel="instagram"
              aria-pressed={state.channel === 'instagram' ? 'true' : 'false'}
              class="pz-segment"
              onClick={() => actions.onChannel('instagram')}
            >
              <InstagramIcon size={16} class="h-4 w-4" />
              <span>Instagram</span>
            </button>
          </fieldset>
          {state.accountFilter &&
            state.accountFilter.options.length > 1 &&
            actions.onAccountFilter && (
              <select
                id="chatAccountFilter"
                aria-label="Filtrar por conexão"
                value={state.accountFilter.selected ?? ''}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  actions.onAccountFilter?.(raw ? Number(raw) : null);
                }}
                class={`${field} h-9 py-1 text-[13px]`}
              >
                <option value="">Todas as conexões</option>
                {state.accountFilter.options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          <div class="relative">
            <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-pz-muted">
              <SearchIcon size={16} class="h-4 w-4" />
            </span>
            <input
              type="text"
              id="searchInput"
              aria-label="Pesquisar conversas"
              placeholder={
                instagram ? 'Pesquisar conversa ou @usuário…' : 'Pesquisar conversa ou telefone…'
              }
              value={state.search}
              onInput={(event) => actions.onSearch(event.currentTarget.value)}
              class={`${field} h-10 pl-9 text-[14px]`}
            />
          </div>
          <div hidden aria-hidden="true">
            <span id="chatCount">
              {state.totalCount > 0 ? `${state.totalCount} conversas ativas` : ''}
            </span>
            <span id="sidebarAiGlobalBadge" class="hidden" />
          </div>
        </div>
        <div id="conversationList" class="custom-scroll flex-1 overflow-y-auto">
          <ConversationList
            state={state.list}
            actions={{ onSelect: actions.onSelect, onOpenContact: actions.onOpenContact }}
          />
        </div>
        <button
          type="button"
          id="loadMoreConversations"
          hidden={!state.hasMore}
          onClick={actions.onLoadMore}
          class={`${secondary} m-3`}
        >
          Carregar mais
        </button>
      </aside>

      <section class="relative flex min-w-0 flex-1 flex-col">
        <div
          id="chatHeader"
          class="flex min-h-14 shrink-0 items-center justify-between gap-3 border-b border-pz-line bg-pz-panel px-4 py-2"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span id="activeAvatar" class="pz-chat-avatar" aria-hidden="true">
              <span>{avatarText}</span>
            </span>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h2
                  id="activeContactName"
                  class="m-0 truncate text-sm font-semibold leading-tight text-pz-ink"
                >
                  {headerName}
                </h2>
                <span id="activeAiBadge" class={state.ai.badgeClass}>
                  {state.ai.badgeText}
                </span>
              </div>
              <p
                id="activeContactPhone"
                class="m-0 mt-0.5 truncate text-[12px] tabular-nums text-pz-muted"
              >
                {headerPhone}
                {state.active?.accountLabel && (
                  <span data-chat-active-account class="ml-2 font-medium text-pz-ink">
                    · {state.viewOnly ? '' : 'Enviando por '}
                    {state.active.accountLabel}
                  </span>
                )}
              </p>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <button
              id="openChatTracking"
              type="button"
              hidden={!showDetails}
              class={secondary}
              aria-label="Detalhes da conversa"
              onClick={actions.onOpenMobileDetails}
            >
              <ChartIcon size={16} class="h-4 w-4" />
              <span class="hidden sm:inline">Oportunidade</span>
            </button>
            <button
              id="toggleAiBtn"
              type="button"
              hidden={state.viewOnly}
              class={state.viewOnly ? 'hidden' : state.ai.toggleClass}
              disabled={!state.active}
              onClick={actions.onToggleAi}
            >
              <span id="toggleAiIcon" class="flex" aria-hidden="true">
                <ToggleIcon kind={state.ai.toggleIcon} />
              </span>
              <span id="toggleAiText">{state.ai.toggleText}</span>
            </button>
          </div>
        </div>

        <div
          id="chatActivationNotice"
          hidden={!state.ai.activationNotice}
          class="mx-4 mt-3 flex flex-col justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel p-3.5 sm:flex-row sm:items-center"
        >
          <div class="text-[13px]">
            <strong id="chatActivationTitle" class="block font-semibold text-pz-ink">
              {state.ai.activationNotice?.title ?? 'A IA ainda não responde neste canal'}
            </strong>
            <p id="chatActivationText" class="m-0 text-pz-muted">
              {state.ai.activationNotice?.text ??
                'Faltam etapas na Ativação. Enquanto isso, você pode responder por aqui.'}
            </p>
          </div>
          <button
            type="button"
            id="chatActivationAction"
            data-chat-nav={state.ai.activationNotice?.nav ?? 'atendimento'}
            hidden={state.ai.activationNotice ? !state.ai.activationNotice.canManage : false}
            onClick={() =>
              state.ai.activationNotice && actions.onNavigate(state.ai.activationNotice.nav)
            }
            class={`${secondary} self-start whitespace-nowrap sm:self-center`}
          >
            {state.ai.activationNotice?.actionLabel ?? 'Ir para Ativação'}
          </button>
        </div>

        <div
          id="chatHandoffNotice"
          class={cx(
            'rounded-xl bg-pz-attention-soft px-3.5 py-3 text-[13px] text-pz-attention break-words mx-4 mt-3',
            !state.ai.handoffReason && 'hidden',
          )}
          role="status"
        >
          <strong class="mb-0.5 block">Precisa de atendimento humano</strong>
          <span data-handoff-reason>{state.ai.handoffReason ?? ''}</span>
          <span data-handoff-resume class="mt-1 block">
            {state.ai.handoffResume}
          </span>
        </div>

        <div
          id="chatAutoResumeNotice"
          class={cx(
            'mx-4 mt-3 rounded-xl bg-pz-accent-soft px-3.5 py-3 text-[13px] text-pz-ink break-words',
            !state.ai.autoResumeText && 'hidden',
          )}
          role="status"
        >
          <strong class="mb-0.5 block">A IA voltou a atender</strong>
          <span data-auto-resume-text>{state.ai.autoResumeText}</span>
        </div>

        <div
          id="messagesArea"
          ref={messagesRef}
          class="custom-scroll flex flex-1 flex-col gap-3 overflow-y-auto bg-pz-bg p-4 md:p-6"
        >
          <MessageLog
            state={state.messages}
            actions={{
              onOlder: actions.onOlderMessages,
              onImage: actions.onOpenImage,
              onPlayError: actions.onPlayError,
            }}
          />
        </div>

        {!state.viewOnly && (
          <ChatComposer
            hasActive={Boolean(state.active)}
            instagram={instagram}
            composerAvailable={state.composerAvailable}
            sending={state.sending}
            draft={state.draft}
            attachmentName={state.attachmentName}
            onDraft={actions.onDraft}
            onAttachment={actions.onAttachment}
            onSend={actions.onSend}
          />
        )}
      </section>

      <ChatDetailPane
        hasActive={Boolean(state.active)}
        activeId={state.active?.id ?? ''}
        avatarText={avatarText}
        sideName={sideName}
        sidePhone={sidePhone}
        sideTextClass={state.ai.sideTextClass}
        sideText={state.ai.sideText}
        viewOnly={state.viewOnly}
        showSideToggle={state.ai.showSideToggle && !state.viewOnly}
        qualification={state.qualification}
        showTrackingCard={state.showTrackingCard}
        trackingVisible={state.trackingVisible}
        attributionRows={state.attributionRows}
        crmVisible={state.crmVisible}
        crm={state.crm}
        followupVisible={state.followupVisible}
        followup={state.followup}
        mobileOpen={mobileOpen}
        onToggleAi={actions.onToggleAi}
        onSaveFollowup={actions.onSaveFollowup}
        onCloseMobileDetails={actions.onCloseMobileDetails}
      />
    </>
  );
}
