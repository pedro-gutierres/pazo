export const INBOX_SUPPORT_VIEW_HTML = `
<main id="viewSupport" class="hidden flex-1 min-h-0 flex flex-col relative">
  <!-- GATE QUANDO NENHUM WORKSPACE ESTÁ SELECIONADO -->
  <div id="viewSupportNoWsGate" class="hidden absolute inset-0 z-30 bg-white/95 dark:bg-[#171717]/95 backdrop-blur-xs flex items-center justify-center p-8 text-center">
    <div class="max-w-md space-y-3">
      <div class="w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 flex items-center justify-center text-xl text-neutral-400 mx-auto mb-2"><i class="fa-solid fa-cubes-stacked"></i></div>
      <h2 class="text-xl font-bold text-neutral-900 dark:text-white">Selecione ou crie um workspace para começar</h2>
      <p class="text-xs text-neutral-500 dark:text-neutral-400">O suporte do Pazo e o simulador de IA utilizam os parâmetros do seu workspace ativo.</p>
      <div class="pt-2 flex items-center justify-center gap-2">
        <button type="button" onclick="openCreateWorkspaceModal()" class="pazo-primary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-plus mr-1"></i> Criar novo workspace</button>
        <button type="button" onclick="toggleWorkspaceDropdown(event)" class="pazo-secondary px-4 py-2 rounded-xl text-xs font-bold"><i class="fa-solid fa-layer-group mr-1"></i> Escolher workspace</button>
      </div>
    </div>
  </div>
  <div class="pazo-support-toolbar">
    <div id="supportModes" class="pazo-support-modes" role="group" aria-label="Tipo de conversa" hidden>
      <button id="supportModeButton" type="button" aria-pressed="true" onclick="selectNavigationTab('support')">Suporte do Pazo</button>
      <button id="simulationModeButton" type="button" aria-pressed="false" onclick="selectNavigationTab('support-simular')">Simular atendimento</button>
    </div>
    <button id="supportResetButton" type="button" class="pazo-text-button" onclick="resetSupportConversation()" hidden>Nova conversa</button>
    <div class="pazo-support-context">
      <div id="supportContext">
        <p class="pazo-description">Tire dúvidas sobre como usar o Pazo.</p>
        <p class="pazo-field-hint">Use dados fictícios ao descrever casos de pacientes. Mantenha senhas e códigos de acesso protegidos.</p>
      </div>
      <div id="simulationContext" hidden>
        <p class="pazo-description">Converse como se fosse um paciente. A simulação usa os Parâmetros de atendimento salvos e mantém os horários e envios fictícios.</p>
        <button type="button" class="pazo-text-button" onclick="selectNavigationTab('config')">Abrir Parâmetros de atendimento</button>
      </div>
    </div>
  </div>
  <button id="supportHistoryButton" type="button" class="pazo-text-button pazo-support-reload" onclick="loadOlderSupportMessages()" hidden>Carregar mensagens anteriores</button>
  <div id="supportMessagesArea" class="pazo-support-messages flex-1 overflow-y-auto custom-scroll" role="log" aria-label="Mensagens da conversa"></div>
  <p id="supportNotice" class="pazo-support-notice" role="status" hidden></p>
  <button id="supportReloadButton" type="button" class="pazo-text-button pazo-support-reload" onclick="refreshSupportState()" hidden>Tentar novamente</button>
  <button id="supportRetryButton" type="button" class="pazo-text-button pazo-support-reload" onclick="retrySavedSupportMessage()" hidden>Tentar obter resposta da IA</button>
  <form onsubmit="handleSupportSubmit(event)" class="pazo-support-form">
    <input id="supportMessageInput" maxlength="2000" required aria-label="Mensagem de suporte" placeholder="Escreva sua dúvida..." class="flex-1 min-w-0" oninput="updateSupportRetryButton()" disabled>
    <button id="supportSendButton" class="pazo-primary" disabled>Enviar</button>
  </form>
</main>`;
