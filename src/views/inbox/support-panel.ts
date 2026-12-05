function supportActionIcon(path: string) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

export const INBOX_SUPPORT_PANEL_HTML = `
<button id="supportOpenButton" type="button" class="pz-support-launcher pz-primary" aria-label="Abrir suporte" title="Abrir suporte" aria-expanded="false" aria-controls="supportPanel">
  <span class="pz-support-mark" aria-hidden="true"></span>
</button>
<aside id="supportPanel" class="pz-support-panel" aria-labelledby="supportPanelTitle" aria-hidden="true" inert>
  <div id="supportChat" class="pz-support-chat" data-view="conversation">
    <header class="pz-support-toolbar">
      <div class="pz-support-toolbar-start">
        <button id="supportShowHistoryButton" type="button" class="pz-icon-button" aria-label="Histórico de conversas" title="Histórico de conversas" aria-controls="supportHistoryView">
          ${supportActionIcon('M4 6h16M4 12h16M4 18h16')}
        </button>
        <button id="supportNewButton" type="button" class="pz-icon-button" aria-label="Nova conversa" title="Nova conversa" hidden>
          ${supportActionIcon('M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M11 13l1-4 6-6a2 2 0 0 1 3 3l-6 6-4 1Z')}
        </button>
      </div>
      <h2 id="supportPanelTitle" tabindex="-1"><span class="pz-sr-only">Suporte</span><span class="pz-support-brand" aria-hidden="true"></span></h2>
      <div class="pz-support-toolbar-end">
        <button id="supportCloseButton" type="button" class="pz-icon-button" aria-label="Fechar suporte" title="Fechar suporte">
          ${supportActionIcon('m6 6 12 12M18 6 6 18')}
        </button>
        <button id="supportBackButton" type="button" class="pz-icon-button" aria-label="Voltar à conversa" title="Voltar à conversa" hidden>
          ${supportActionIcon('M4 12h16m-7-7 7 7-7 7')}
        </button>
      </div>
    </header>
    <div class="pz-support-screens">
      <section id="supportConversationView" class="pz-support-conversation" aria-label="Conversa" data-empty="true">
        <div class="pz-support-welcome">
          <span class="pz-support-mark" aria-hidden="true"></span>
          <h3>Como podemos ajudar?</h3>
        </div>
        <div id="supportTranscript" class="pz-support-transcript custom-scroll">
          <button id="supportHistoryButton" type="button" class="pz-text-button pz-support-reload" hidden>Carregar mensagens anteriores</button>
          <div id="supportMessagesArea" class="pz-support-messages" role="log" aria-label="Mensagens da conversa"></div>
        </div>
        <div class="pz-support-composer">
          <p id="supportNotice" class="pz-support-notice" role="status" hidden></p>
          <button id="supportReloadButton" type="button" class="pz-text-button pz-support-reload" hidden>Tentar novamente</button>
          <button id="supportRetryButton" type="button" class="pz-text-button pz-support-reload" hidden>Tentar obter resposta da IA</button>
          <form id="supportForm" class="pz-support-form">
            <input id="supportMessageInput" maxlength="2000" required aria-label="Mensagem de suporte" placeholder="Escreva sua dúvida…" class="flex-1 min-w-0">
            <button id="supportSendButton" type="submit" class="pz-primary" aria-label="Enviar mensagem" title="Enviar mensagem" disabled>
              ${supportActionIcon('M12 20V4m-7 7 7-7 7 7')}
            </button>
          </form>
        </div>
      </section>
      <section id="supportHistoryView" class="pz-support-history custom-scroll" aria-labelledby="supportHistoryTitle" aria-hidden="true" inert>
        <h3 id="supportHistoryTitle" tabindex="-1">Histórico de conversas</h3>
        <p id="supportHistoryNotice" class="pz-description" role="status" hidden></p>
        <div id="supportConversationList"></div>
        <button id="supportHistoryReloadButton" type="button" class="pz-text-button" hidden>Tentar novamente</button>
        <button id="supportHistoryMoreButton" type="button" class="pz-text-button" hidden>Carregar mais conversas</button>
      </section>
    </div>
  </div>
</aside>`;
