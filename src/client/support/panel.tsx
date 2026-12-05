import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { SupportMessage, SupportSummary } from '../../support/support-contract';
import { groupSupportHistory } from '../support-history';

export type SupportPanelState = {
  open: boolean;
  history: boolean;
  selected: string | null;
  draft: string;
  messages: SupportMessage[];
  empty: boolean;
  waiting: boolean;
  canSend: boolean;
  notice: string;
  loadError: boolean;
  replyFailed: boolean;
  canRetry: boolean;
  moreMessages: boolean;
  loadingMessages: boolean;
  historyNotice: string;
  historyError: boolean;
  historyItems: SupportSummary[];
  moreHistory: boolean;
  loadingHistory: boolean;
};

export type SupportPanelRefs = {
  panel: HTMLElement;
  launcher: HTMLButtonElement;
  toolbarTitle: HTMLHeadingElement;
  showHistoryButton: HTMLButtonElement;
  historyTitle: HTMLHeadingElement;
  transcript: HTMLDivElement;
  form: HTMLFormElement;
};

type SupportPanelProps = {
  state: SupportPanelState;
  refsReady: (refs: SupportPanelRefs) => void;
  onOpen: () => void;
  onClose: () => void;
  onHistory: (show: boolean) => void;
  onSelect: (id: string | null) => void;
  onMoreHistory: () => void;
  onReloadHistory: () => void;
  onReloadConversation: () => void;
  onEarlierMessages: () => void;
  onRetry: () => void;
  onDraft: (draft: string) => void;
  onSubmit: () => void;
};

function SupportIcon({ path }: { path: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
}

export function SupportPanel({ state, refsReady, ...actions }: SupportPanelProps) {
  const panel = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const toolbarTitle = useRef<HTMLHeadingElement>(null);
  const showHistoryButton = useRef<HTMLButtonElement>(null);
  const historyTitle = useRef<HTMLHeadingElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (
      panel.current &&
      launcher.current &&
      toolbarTitle.current &&
      showHistoryButton.current &&
      historyTitle.current &&
      transcript.current &&
      form.current
    ) {
      refsReady({
        panel: panel.current,
        launcher: launcher.current,
        toolbarTitle: toolbarTitle.current,
        showHistoryButton: showHistoryButton.current,
        historyTitle: historyTitle.current,
        transcript: transcript.current,
        form: form.current,
      });
    }
  }, [refsReady]);
  const historyGroups = useMemo(
    () =>
      groupSupportHistory(
        [...state.historyItems].sort(
          (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
        ),
      ),
    [state.historyItems],
  );
  return (
    <>
      <button
        id="supportOpenButton"
        type="button"
        class="pz-support-launcher pz-primary"
        aria-label="Abrir suporte"
        title="Abrir suporte"
        aria-expanded={state.open}
        aria-controls="supportPanel"
        ref={launcher}
        onClick={actions.onOpen}
      >
        <span class="pz-support-mark" aria-hidden="true" />
      </button>
      <aside
        id="supportPanel"
        class="pz-support-panel"
        aria-labelledby="supportPanelTitle"
        aria-hidden={!state.open}
        inert={!state.open}
        ref={panel}
      >
        <div
          id="supportChat"
          class="pz-support-chat"
          data-view={state.history ? 'history' : 'conversation'}
        >
          <header class="pz-support-toolbar">
            <div class="pz-support-toolbar-start">
              <button
                id="supportShowHistoryButton"
                type="button"
                class="pz-icon-button"
                aria-label="Histórico de conversas"
                title="Histórico de conversas"
                aria-controls="supportHistoryView"
                hidden={state.history}
                ref={showHistoryButton}
                onClick={() => actions.onHistory(true)}
              >
                <SupportIcon path="M4 6h16M4 12h16M4 18h16" />
              </button>
              <button
                id="supportNewButton"
                type="button"
                class="pz-icon-button"
                aria-label="Nova conversa"
                title="Nova conversa"
                hidden={!state.history}
                onClick={() => actions.onSelect(null)}
              >
                <SupportIcon path="M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M11 13l1-4 6-6a2 2 0 0 1 3 3l-6 6-4 1Z" />
              </button>
            </div>
            <h2 id="supportPanelTitle" tabIndex={-1} ref={toolbarTitle}>
              <span class="pz-sr-only">Suporte</span>
              <span class="pz-support-brand" aria-hidden="true" />
            </h2>
            <div class="pz-support-toolbar-end">
              <button
                id="supportCloseButton"
                type="button"
                class="pz-icon-button"
                aria-label="Fechar suporte"
                title="Fechar suporte"
                hidden={state.history}
                onClick={actions.onClose}
              >
                <SupportIcon path="m6 6 12 12M18 6 6 18" />
              </button>
              <button
                id="supportBackButton"
                type="button"
                class="pz-icon-button"
                aria-label="Voltar à conversa"
                title="Voltar à conversa"
                hidden={!state.history}
                onClick={() => actions.onHistory(false)}
              >
                <SupportIcon path="M4 12h16m-7-7 7 7-7 7" />
              </button>
            </div>
          </header>
          <div class="pz-support-screens">
            <section
              id="supportConversationView"
              class="pz-support-conversation"
              aria-label="Conversa"
              aria-hidden={state.history}
              inert={state.history}
              data-empty={String(state.empty)}
              data-waiting={String(state.waiting)}
            >
              <div class="pz-support-welcome">
                <span class="pz-support-mark" aria-hidden="true" />
                <h3>Como podemos ajudar?</h3>
              </div>
              <div
                id="supportTranscript"
                class="pz-support-transcript custom-scroll"
                ref={transcript}
              >
                <button
                  id="supportHistoryButton"
                  type="button"
                  class="pz-text-button pz-support-reload"
                  hidden={!state.moreMessages}
                  disabled={state.loadingMessages}
                  onClick={actions.onEarlierMessages}
                >
                  Carregar mensagens anteriores
                </button>
                <div
                  id="supportMessagesArea"
                  class="pz-support-messages"
                  role="log"
                  aria-label="Mensagens da conversa"
                >
                  {state.messages.map((message) => (
                    <div
                      key={message.id}
                      class={`pz-support-bubble${message.role === 'user' ? ' is-user' : ''}`}
                    >
                      <span class="pz-support-author">
                        {message.role === 'user' ? 'Você' : 'Assistente do Pazo'}
                      </span>
                      <p>{message.content}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div class="pz-support-composer">
                <p
                  id="supportNotice"
                  class="pz-support-notice"
                  role="status"
                  hidden={!state.notice}
                >
                  {state.notice}
                </p>
                <button
                  id="supportReloadButton"
                  type="button"
                  class="pz-text-button pz-support-reload"
                  hidden={!state.loadError}
                  onClick={actions.onReloadConversation}
                >
                  Tentar novamente
                </button>
                <button
                  id="supportRetryButton"
                  type="button"
                  class="pz-text-button pz-support-reload"
                  hidden={!state.replyFailed}
                  disabled={!state.canRetry}
                  onClick={actions.onRetry}
                >
                  Tentar obter resposta da IA
                </button>
                <form
                  id="supportForm"
                  class="pz-support-form"
                  ref={form}
                  onSubmit={(event) => {
                    event.preventDefault();
                    actions.onSubmit();
                  }}
                >
                  <input
                    id="supportMessageInput"
                    maxLength={2000}
                    required
                    aria-label="Mensagem de suporte"
                    placeholder="Escreva sua dúvida…"
                    class="flex-1 min-w-0"
                    value={state.draft}
                    onInput={(event) => actions.onDraft(event.currentTarget.value)}
                  />
                  <button
                    id="supportSendButton"
                    type="submit"
                    class="pz-primary"
                    aria-label="Enviar mensagem"
                    title="Enviar mensagem"
                    disabled={!state.canSend}
                  >
                    <SupportIcon path="M12 20V4m-7 7 7-7 7 7" />
                  </button>
                </form>
              </div>
            </section>
            <section
              id="supportHistoryView"
              class="pz-support-history custom-scroll"
              aria-labelledby="supportHistoryTitle"
              aria-hidden={!state.history}
              inert={!state.history}
            >
              <h3 id="supportHistoryTitle" tabIndex={-1} ref={historyTitle}>
                Histórico de conversas
              </h3>
              <p
                id="supportHistoryNotice"
                class="pz-description"
                role="status"
                hidden={!state.historyNotice}
              >
                {state.historyNotice}
              </p>
              <div id="supportConversationList">
                {historyGroups.map((group) => (
                  <section key={group.label}>
                    <h4>{group.label}</h4>
                    <ul>
                      {group.conversations.map((conversation) => (
                        <li key={conversation.id}>
                          <button
                            type="button"
                            data-thread-id={conversation.id}
                            aria-current={conversation.id === state.selected ? 'true' : undefined}
                            onClick={() => actions.onSelect(conversation.id)}
                          >
                            {conversation.title}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              <button
                id="supportHistoryReloadButton"
                type="button"
                class="pz-text-button"
                hidden={!state.historyError}
                onClick={actions.onReloadHistory}
              >
                Tentar novamente
              </button>
              <button
                id="supportHistoryMoreButton"
                type="button"
                class="pz-text-button"
                hidden={!state.moreHistory}
                disabled={state.loadingHistory}
                onClick={actions.onMoreHistory}
              >
                Carregar mais conversas
              </button>
            </section>
          </div>
        </div>
      </aside>
    </>
  );
}
