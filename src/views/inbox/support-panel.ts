export const INBOX_SUPPORT_PANEL_HTML = `
<button id="supportOpenButton" type="button" class="pazo-support-launcher pazo-primary" aria-expanded="false" aria-controls="supportPanel">
  <i class="fa-solid fa-headset" aria-hidden="true"></i><span>Suporte</span>
</button>
<aside id="supportPanel" class="pazo-support-panel" aria-labelledby="supportPanelTitle" aria-hidden="true" inert>
  <div class="pazo-support-chat">
    <header class="pazo-support-toolbar">
      <h2 id="supportPanelTitle" tabindex="-1">Suporte</h2>
      <button id="supportResetButton" type="button" class="pazo-text-button" onclick="resetSupportConversation()" hidden>Nova conversa</button>
      <button id="supportCloseButton" type="button" class="pazo-icon-button" aria-label="Fechar suporte" title="Fechar suporte">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </header>
    <div id="supportTranscript" class="pazo-support-transcript custom-scroll">
      <div class="pazo-support-context">
        <p class="pazo-description">Tire dúvidas sobre como usar o Pazo.</p>
        <p class="pazo-field-hint">Use dados fictícios ao descrever casos de contatos. Mantenha senhas e códigos de acesso protegidos.</p>
      </div>
      <button id="supportHistoryButton" type="button" class="pazo-text-button pazo-support-reload" onclick="loadOlderSupportMessages()" hidden>Carregar mensagens anteriores</button>
      <div id="supportMessagesArea" class="pazo-support-messages" role="log" aria-label="Mensagens da conversa"></div>
    </div>
    <p id="supportNotice" class="pazo-support-notice" role="status" hidden></p>
    <button id="supportReloadButton" type="button" class="pazo-text-button pazo-support-reload" onclick="refreshSupportState()" hidden>Tentar novamente</button>
    <button id="supportRetryButton" type="button" class="pazo-text-button pazo-support-reload" onclick="retrySavedSupportMessage()" hidden>Tentar obter resposta da IA</button>
    <form onsubmit="handleSupportSubmit(event)" class="pazo-support-form">
      <input id="supportMessageInput" maxlength="2000" required aria-label="Mensagem de suporte" placeholder="Escreva sua dúvida..." class="flex-1 min-w-0" oninput="updateSupportRetryButton()" disabled>
      <button id="supportSendButton" class="pazo-primary" disabled>Enviar</button>
    </form>
  </div>
</aside>`;
