import type { QualificationAnswer } from '../../channels/core/conversation-contract';
import type { ConversationCrmBody } from '../../crm/crm-contract';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ConversationAttribution } from '../../crm/tracking-contract';
import type { SupportedChannel } from '../../shared/types';
import { cx } from '../components';
import { ChatFollowup, ChatOpportunity } from '../crm/chat-panels';
import type { CrmDetail, FollowupDetail } from '../crm/crm-shared';

export type ChatQualificationItem = QualificationAnswer;

export type ChatAttributionRow = { label: string; value: string };

const card = 'rounded-xl border border-pz-line bg-pz-panel p-3.5';
const label = 'mb-1 block text-[12px] font-medium text-pz-muted';
const secondary =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-[13px] font-medium text-pz-ink hover:bg-pz-soft disabled:cursor-not-allowed disabled:opacity-50';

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
            ? attribution?.source_label || 'Frase de campanha'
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

interface ChatSidePanelsProps {
  viewOnly?: boolean;
  activeId: string;
  qualification: ChatQualificationItem[];
  showTrackingCard: boolean;
  trackingVisible: boolean;
  attributionRows: ChatAttributionRow[];
  crmVisible: boolean;
  crm: CrmDetail | null;
  followupVisible: boolean;
  followup: FollowupDetail | null;
  onSaveFollowup: (body: ConversationCrmBody) => Promise<void>;
}

function ChatSidePanels({
  viewOnly,
  activeId,
  qualification,
  showTrackingCard,
  trackingVisible,
  attributionRows,
  crmVisible,
  crm,
  followupVisible,
  followup,
  onSaveFollowup,
}: ChatSidePanelsProps) {
  return (
    <>
      <section
        id="chatQualification"
        hidden={!qualification.length}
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
          {qualification.map(({ question, evidence }, index) => (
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
        hidden={!showTrackingCard}
        class={`${card} flex flex-col gap-3`}
        aria-labelledby="chatTrackingHeading"
      >
        <h3 id="chatTrackingHeading" class="m-0 text-[13px] font-semibold text-pz-ink">
          {trackingVisible ? 'Origem do contato' : 'Funil e follow-up'}
        </h3>
        <dl
          id="chatAttributionDetails"
          hidden={!trackingVisible}
          class="pz-chat-facts m-0 flex flex-col gap-1 break-words"
        >
          {attributionRows.map((row) => (
            <>
              <dt key={`dt-${row.label}`}>{row.label}</dt>
              <dd key={`dd-${row.label}`}>{row.value}</dd>
            </>
          ))}
        </dl>
        <div
          id="chatCrmDetail"
          hidden={!crmVisible}
          class="flex flex-col gap-2 border-t border-pz-line pt-3"
        >
          {crmVisible && crm && <ChatOpportunity key={activeId} crm={crm} viewOnly={viewOnly} />}
        </div>
        <div
          id="chatFollowupDetail"
          hidden={!followupVisible}
          class="flex flex-col gap-2 border-t border-pz-line pt-3"
        >
          {followupVisible && followup && (
            <ChatFollowup
              key={activeId}
              followup={followup}
              viewOnly={viewOnly}
              onSave={onSaveFollowup}
            />
          )}
        </div>
      </section>
    </>
  );
}

export interface ChatDetailPaneProps {
  viewOnly?: boolean;
  hasActive: boolean;
  activeId: string;
  avatarText: string;
  sideName: string;
  sidePhone: string;
  sideTextClass: string;
  sideText: string;
  showSideToggle: boolean;
  qualification: ChatQualificationItem[];
  showTrackingCard: boolean;
  trackingVisible: boolean;
  attributionRows: ChatAttributionRow[];
  crmVisible: boolean;
  crm: CrmDetail | null;
  followupVisible: boolean;
  followup: FollowupDetail | null;
  mobileOpen: boolean;
  onToggleAi: () => void;
  onSaveFollowup: (body: ConversationCrmBody) => Promise<void>;
  onCloseMobileDetails: () => void;
}

/** Painel lateral de detalhes da conversa e janela modal equivalente em telas menores. */
export function ChatDetailPane({
  viewOnly,
  hasActive,
  activeId,
  avatarText,
  sideName,
  sidePhone,
  sideTextClass,
  sideText,
  showSideToggle,
  qualification,
  showTrackingCard,
  trackingVisible,
  attributionRows,
  crmVisible,
  crm,
  followupVisible,
  followup,
  mobileOpen,
  onToggleAi,
  onSaveFollowup,
  onCloseMobileDetails,
}: ChatDetailPaneProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mobileOpen && !dialog.open) dialog.showModal();
    else if (!mobileOpen && dialog.open) dialog.close();
  }, [mobileOpen]);

  const panelProps: ChatSidePanelsProps = {
    viewOnly,
    activeId,
    qualification,
    showTrackingCard,
    trackingVisible,
    attributionRows,
    crmVisible,
    crm,
    followupVisible,
    followup,
    onSaveFollowup,
  };

  return (
    <>
      <aside class="pz-chat-details shrink-0 flex-col border-l border-pz-line bg-pz-panel p-4">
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
          hidden={hasActive}
          class="m-0 py-4 text-center text-[13px] leading-relaxed text-pz-muted"
        >
          Escolha uma conversa para ver o status da IA, a origem do contato e as vendas registradas.
        </p>
        <div
          id="chatSideDetails"
          hidden={!hasActive}
          class="custom-scroll flex flex-1 flex-col gap-3 overflow-y-auto py-4 text-[13px]"
        >
          <div class={card}>
            <span class={label}>Status do atendimento</span>
            <div class="flex items-center justify-between gap-2">
              <span id="sideAiStatusText" class={sideTextClass}>
                {sideText}
              </span>
              <button
                id="sideToggleAiBtn"
                type="button"
                class={cx(
                  'text-[12px] font-semibold text-pz-ink underline decoration-pz-control underline-offset-4 hover:decoration-current',
                  !showSideToggle && 'hidden',
                )}
                onClick={onToggleAi}
              >
                Alterar
              </button>
            </div>
          </div>

          <div id="chatTrackingHome" class="flex flex-col gap-3">
            {!mobileOpen && <ChatSidePanels {...panelProps} />}
          </div>
        </div>
      </aside>

      <dialog
        ref={dialogRef}
        id="chatTrackingDialog"
        class="pz-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-4"
        aria-label="Detalhes da conversa"
        onClose={() => {
          if (mobileOpen) onCloseMobileDetails();
        }}
      >
        <div id="chatTrackingMobile" class="flex flex-col gap-3">
          {mobileOpen && <ChatSidePanels {...panelProps} />}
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
