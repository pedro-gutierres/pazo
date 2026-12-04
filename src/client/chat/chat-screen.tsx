import type { SupportedChannel } from '../../channels/core/channels';
import type { ConversationAttribution } from '../../crm/tracking-contract';
import {
  AlertIcon,
  ChartIcon,
  PaperclipIcon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
  SendIcon,
} from '../components/icons';
import { cx, initials, InstagramIcon, WhatsAppIcon } from '../components';
import { ChatFollowup, ChatOpportunity } from '../crm/chat-panels';
import type { CrmDetail, FollowupDetail } from '../crm/crm-shared';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { ConversationList, type ConversationListState } from './conversation-list-view';
import { MessageLog, type MessageLogState } from './message-log';

export type ChatQualificationItem = {
  question: string;
  evidence: { message_id: number; excerpt: string } | null;
};

export type ChatActiveContact = {
  id: string;
  name: string;
  phone: string;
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

export type ChatAttributionRow = { label: string; value: string };

export type ChatScreenState = {
  channel: SupportedChannel;
  channelReset: boolean;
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
  onSaveFollowup: (body: object) => Promise<void>;
  onOpenMobileDetails: () => void;
  onCloseMobileDetails: () => void;
};

const card = 'rounded-xl border border-pz-line bg-pz-panel p-3.5';
const label = 'mb-1 block text-[12px] font-medium text-pz-muted';
const secondary =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-[13px] font-medium text-pz-ink hover:bg-pz-soft disabled:cursor-not-allowed disabled:opacity-50';
const field =
  'w-full rounded-lg border border-pz-control bg-pz-panel px-3 py-2 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft';

export function buildAttributionRows(
  attribution: ConversationAttribution | null | undefined,
  channel: SupportedChannel,
): ChatAttributionRow[] {
  const source = attribution?.source;
  const pairs: [string, string | null | undefined][] = [
    [
      'Origem',
      source === 'meta_ctwa'
        ? 'Anúncio Meta'
        : source === 'meta_instagram'
          ? 'Anúncio no Instagram'
          : source === 'text_rule'
            ? attribution?.source_label || 'Regra de mensagem'
            : source === 'organic'
              ? 'Orgânica'
              : 'Sem atribuição',
    ],
    ['Campanha', attribution?.campaign_label],
    ['Anúncio', attribution?.ad_headline || attribution?.ad_source_id],
    [
      'Anúncio identificado',
      channel === 'whatsapp'
        ? attribution?.has_ctwa_clid
          ? 'Sim (rastreamento ativo)'
          : 'Não identificado'
        : null,
    ],
  ];
  return pairs
    .filter((pair): pair is [string, string] => Boolean(pair[1]))
    .map(([k, v]) => ({
      label: k,
      value: v,
    }));
}

function ToggleIcon({ kind }: { kind: ChatAiUiState['toggleIcon'] }) {
  if (kind === 'alert') return <AlertIcon size={14} class="h-3.5 w-3.5" />;
  if (kind === 'play') return <PlayIcon size={14} class="h-3.5 w-3.5" />;
  if (kind === 'pause') return <PauseIcon size={14} class="h-3.5 w-3.5" />;
  return null;
}

function ChatSidePanels({
  state,
  onSaveFollowup,
}: {
  state: ChatScreenState;
  onSaveFollowup: (body: object) => Promise<void>;
}) {
  const activeId = state.active?.id ?? '';
  return (
    <>
      <section
        id="chatQualification"
        hidden={!state.qualification.length}
        class={`${card} flex flex-col gap-2`}
        aria-labelledby="chatQualificationHeading"
      >
        <h3 id="chatQualificationHeading" class="m-0 text-[13px] font-semibold text-pz-ink">
          Qualificação
        </h3>
        <ul
          id="chatQualificationItems"
          class="pz-chat-facts m-0 flex list-none flex-col gap-2 p-0 break-words"
        >
          {state.qualification.map(({ question, evidence }, index) => (
            <li key={`${question}-${index}`}>
              <strong>{question}</strong>
              <p>
                {evidence
                  ? `Respondida segundo a IA · Mensagem ${evidence.message_id} · “${evidence.excerpt}”`
                  : 'Pendente'}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section
        id="chatTrackingCard"
        hidden={!state.showTrackingCard}
        class={`${card} flex flex-col gap-3`}
        aria-labelledby="chatTrackingHeading"
      >
        <h3 id="chatTrackingHeading" class="m-0 text-[13px] font-semibold text-pz-ink">
          {state.trackingVisible ? 'Origem do contato' : 'Funil e follow-up'}
        </h3>
        <dl
          id="chatAttributionDetails"
          hidden={!state.trackingVisible}
          class="pz-chat-facts m-0 flex flex-col gap-1 break-words"
        >
          {state.attributionRows.map((row) => (
            <>
              <dt key={`dt-${row.label}`}>{row.label}</dt>
              <dd key={`dd-${row.label}`}>{row.value}</dd>
            </>
          ))}
        </dl>
        <div
          id="chatCrmDetail"
          hidden={!state.crmVisible}
          class="flex flex-col gap-2 border-t border-pz-line pt-3"
        >
          {state.crmVisible && state.crm && <ChatOpportunity key={activeId} crm={state.crm} />}
        </div>
        <div
          id="chatFollowupDetail"
          hidden={!state.followupVisible}
          class="flex flex-col gap-2 border-t border-pz-line pt-3"
        >
          {state.followupVisible && state.followup && (
            <ChatFollowup key={activeId} followup={state.followup} onSave={onSaveFollowup} />
          )}
        </div>
      </section>
    </>
  );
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
  const attachRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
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

  useLayoutEffect(() => {
    if (!state.attachmentName && attachRef.current && attachRef.current.value) {
      attachRef.current.value = '';
    }
  }, [state.attachmentName]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mobileOpen && !dialog.open) dialog.showModal();
    else if (!mobileOpen && dialog.open) dialog.close();
  }, [mobileOpen]);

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
      <aside class="pazo-chat-contacts flex shrink-0 flex-col border-r border-pz-line bg-pz-panel">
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
              class={state.ai.toggleClass}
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
            data-chat-nav={state.ai.activationNotice?.nav ?? 'ativacao'}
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

        <div
          id="inputBar"
          class="flex shrink-0 flex-col gap-1.5 border-t border-pz-line bg-pz-panel px-3 py-3 sm:px-4"
        >
          <form
            id="chatSendForm"
            class="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              actions.onSend();
            }}
          >
            <input
              type="text"
              id="messageInput"
              disabled={!state.composerAvailable || state.sending || Boolean(state.attachmentName)}
              aria-label="Mensagem"
              placeholder={
                state.active && !state.composerAvailable
                  ? 'Conta do Instagram desconectada'
                  : 'Escreva sua mensagem'
              }
              value={state.draft}
              onInput={(event) => actions.onDraft(event.currentTarget.value)}
              class="h-11 min-w-0 flex-1 rounded-full border border-pz-control bg-pz-panel px-4 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:opacity-60"
            />
            <button
              type="button"
              id="chatAttachButton"
              hidden={!instagram}
              disabled={!state.composerAvailable || state.sending}
              aria-label={state.attachmentName ? 'Remover anexo' : 'Anexar foto ou áudio'}
              onClick={() => {
                if (state.attachmentName) actions.onAttachment(null);
                else attachRef.current?.click();
              }}
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-pz-muted hover:bg-pz-soft hover:text-pz-ink disabled:opacity-40"
            >
              <PaperclipIcon size={18} class="h-[18px] w-[18px]" />
            </button>
            <input
              ref={attachRef}
              type="file"
              id="chatAttachInput"
              hidden
              accept=".jpg,.jpeg,.png,.aac,.m4a,.wav,image/jpeg,image/png,audio/aac,audio/mp4,audio/wav"
              onChange={(event) => actions.onAttachment(event.currentTarget.files?.[0] ?? null)}
            />
            <button
              type="submit"
              id="sendBtn"
              disabled={!state.composerAvailable || state.sending}
              class="flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:opacity-40"
            >
              <span class="hidden sm:inline">Enviar</span>
              <SendIcon size={16} class="h-4 w-4" />
            </button>
          </form>
          <p
            id="chatAttachmentStatus"
            class="m-0 px-1 text-[13px] text-pz-muted"
            role="status"
            hidden={!state.attachmentName}
          >
            {state.attachmentName ? `${state.attachmentName} · Clique no clipe para remover.` : ''}
          </p>
          <p class="m-0 px-1 text-[12px] text-pz-muted">
            Ao enviar uma mensagem manual, a IA pausa neste contato até você reativar.
          </p>
        </div>
      </section>

      <aside class="pazo-chat-details shrink-0 flex-col border-l border-pz-line bg-pz-panel p-4">
        <div class="flex flex-col items-center gap-2 border-b border-pz-line pb-4 text-center">
          <span id="sideAvatar" class="pz-chat-avatar pz-chat-avatar-lg" aria-hidden="true">
            <span>{avatarText}</span>
          </span>
          <h3
            id="sideContactName"
            class="m-0 max-w-full truncate text-sm font-semibold text-pz-ink"
          >
            {sideName}
          </h3>
          <p
            id="sideContactPhone"
            class="m-0 max-w-full truncate text-[12px] tabular-nums text-pz-muted"
          >
            {sidePhone}
          </p>
        </div>

        <p
          id="chatSideEmpty"
          hidden={Boolean(state.active)}
          class="m-0 py-4 text-center text-[13px] leading-relaxed text-pz-muted"
        >
          Escolha uma conversa para ver o status da IA, a origem do contato e as vendas registradas.
        </p>
        <div
          id="chatSideDetails"
          hidden={!state.active}
          class="custom-scroll flex flex-1 flex-col gap-3 overflow-y-auto py-4 text-[13px]"
        >
          <div class={card}>
            <span class={label}>Status do atendimento</span>
            <div class="flex items-center justify-between gap-2">
              <span id="sideAiStatusText" class={state.ai.sideTextClass}>
                {state.ai.sideText}
              </span>
              <button
                id="sideToggleAiBtn"
                type="button"
                class={cx(
                  'text-[12px] font-semibold text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current',
                  !state.ai.showSideToggle && 'hidden',
                )}
                onClick={actions.onToggleAi}
              >
                Alterar
              </button>
            </div>
          </div>

          <div id="chatTrackingHome" class="flex flex-col gap-3">
            {!mobileOpen && (
              <ChatSidePanels state={state} onSaveFollowup={actions.onSaveFollowup} />
            )}
          </div>
        </div>
      </aside>

      <dialog
        ref={dialogRef}
        id="chatTrackingDialog"
        class="pazo-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-4"
        aria-label="Detalhes da conversa"
        onClose={() => {
          if (mobileOpen) actions.onCloseMobileDetails();
        }}
      >
        <div id="chatTrackingMobile" class="flex flex-col gap-3">
          {mobileOpen && <ChatSidePanels state={state} onSaveFollowup={actions.onSaveFollowup} />}
        </div>
        <form method="dialog" class="mt-3">
          <button class={secondary} type="submit">
            Fechar
          </button>
        </form>
      </dialog>
    </>
  );
}
