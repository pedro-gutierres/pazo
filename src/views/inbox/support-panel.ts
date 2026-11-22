function supportActionIcon(path: string) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

export const INBOX_SUPPORT_PANEL_HTML = `
<button id="supportOpenButton" type="button" class="pazo-support-launcher pazo-primary" aria-expanded="false" aria-controls="supportPanel">
  <i class="fa-solid fa-headset" aria-hidden="true"></i><span>Suporte</span>
</button>
<aside id="supportPanel" class="pazo-support-panel" aria-labelledby="supportPanelTitle" aria-hidden="true" inert>
  <div id="supportChat" class="pazo-support-chat" data-view="conversation">
    <header class="pazo-support-toolbar">
      <div class="pazo-support-toolbar-start">
        <button id="supportShowHistoryButton" type="button" class="pazo-icon-button" aria-label="Histórico de conversas" title="Histórico de conversas" aria-controls="supportHistoryView">
          ${supportActionIcon('M4 6h16M4 12h16M4 18h16')}
        </button>
        <button id="supportNewButton" type="button" class="pazo-icon-button" aria-label="Nova conversa" title="Nova conversa" hidden>
          ${supportActionIcon('M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M11 13l1-4 6-6a2 2 0 0 1 3 3l-6 6-4 1Z')}
        </button>
      </div>
      <h2 id="supportPanelTitle" tabindex="-1"><span class="pazo-sr-only">Suporte</span><span class="pazo-support-mark" aria-hidden="true"></span></h2>
      <div class="pazo-support-toolbar-end">
        <button id="supportCloseButton" type="button" class="pazo-icon-button" aria-label="Fechar suporte" title="Fechar suporte">
          ${supportActionIcon('m6 6 12 12M18 6 6 18')}
        </button>
        <button id="supportBackButton" type="button" class="pazo-icon-button" aria-label="Voltar à conversa" title="Voltar à conversa" hidden>
          ${supportActionIcon('M20 12H4m7 7-7-7 7-7')}
        </button>
      </div>
    </header>
    <div class="pazo-support-screens">
      <section id="supportConversationView" class="pazo-support-conversation" aria-label="Conversa" data-empty="true">
        <div class="pazo-support-welcome">
          <span class="pazo-support-mark" aria-hidden="true"></span>
          <h3>Como podemos ajudar?</h3>
          <p class="pazo-description">Tire dúvidas sobre como usar o Pazo.</p>
        </div>
        <div id="supportTranscript" class="pazo-support-transcript custom-scroll">
          <button id="supportHistoryButton" type="button" class="pazo-text-button pazo-support-reload" hidden>Carregar mensagens anteriores</button>
          <div id="supportMessagesArea" class="pazo-support-messages" role="log" aria-label="Mensagens da conversa"></div>
        </div>
        <div class="pazo-support-composer">
          <p id="supportNotice" class="pazo-support-notice" role="status" hidden></p>
          <button id="supportReloadButton" type="button" class="pazo-text-button pazo-support-reload" hidden>Tentar novamente</button>
          <button id="supportRetryButton" type="button" class="pazo-text-button pazo-support-reload" hidden>Tentar obter resposta da IA</button>
          <form id="supportForm" class="pazo-support-form">
            <input id="supportMessageInput" maxlength="2000" required aria-label="Mensagem de suporte" aria-describedby="supportInputHint" placeholder="Escreva sua dúvida…" class="flex-1 min-w-0">
            <button id="supportSendButton" type="submit" class="pazo-primary" aria-label="Enviar mensagem" title="Enviar mensagem" disabled>
              ${supportActionIcon('M12 20V4m-7 7 7-7 7 7')}
            </button>
          </form>
          <p id="supportInputHint" class="pazo-support-input-hint pazo-field-hint">Use dados fictícios e proteja senhas e códigos de acesso.</p>
        </div>
      </section>
      <section id="supportHistoryView" class="pazo-support-history custom-scroll" aria-labelledby="supportHistoryTitle" aria-hidden="true" inert>
        <h3 id="supportHistoryTitle" tabindex="-1">Histórico de conversas</h3>
        <p id="supportHistoryNotice" class="pazo-description" role="status" hidden></p>
        <div id="supportConversationList"></div>
        <button id="supportHistoryReloadButton" type="button" class="pazo-text-button" hidden>Tentar novamente</button>
        <button id="supportHistoryMoreButton" type="button" class="pazo-text-button" hidden>Carregar mais conversas</button>
      </section>
    </div>
  </div>
</aside>`;
