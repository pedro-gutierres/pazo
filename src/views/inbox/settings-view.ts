export const INBOX_SETTINGS_VIEW_HTML = `
<main id="viewSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section id="settingsPanelWhatsapp" class="space-y-6">
    <div class="pazo-page-heading"><div><h2 id="settingsClinicHeading">Seu WhatsApp de atendimento</h2><p class="pazo-description">Gerencie o número que recebe mensagens neste negócio.</p></div><span id="settingsWaTopPill" class="pazo-note text-xs">Verificando conexão...</span></div>
    <span id="settingsTenantBadge" hidden></span><span id="settingsRoleBadge" hidden></span>
    <section class="pazo-card"><div class="pazo-section-head"><h3>WhatsApp</h3><button onclick="loadClinicSettingsView()" class="pazo-text-button">Atualizar</button></div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-5"><div><p class="pazo-field-hint">Situação</p><p id="waStatConfigured" class="text-sm font-semibold mt-2">Não conectado</p><p id="waStatConnectedAt" class="pazo-field-hint mt-1"></p></div><div><p class="pazo-field-hint">Número de atendimento</p><p id="waStatDisplayPhone" class="text-sm font-semibold mt-2">—</p></div></div>
      <div id="waVerifiedNameRow" class="hidden flex flex-wrap justify-between items-center gap-3 mt-5"><span class="pazo-field-hint">Nome na Meta: <b id="waStatVerifiedName"></b></span><button id="btnDisconnectWaTop" onclick="handleDisconnectWhatsApp()" class="hidden pazo-text-button">Desconectar número</button></div>
      <details class="pazo-disclosure"><summary>Dados técnicos da conexão</summary><div class="pazo-disclosure-content space-y-2 text-xs"><p id="waStatPhoneId"></p><p id="waStatWabaId"></p><p id="waStatTokenSource"></p><p id="waWebhookUrlText" class="break-all"></p></div></details>
    </section>
    <section class="pazo-card space-y-4"><h3>Conectar um número</h3>
      <label class="pazo-field" for="waNumberScenario">Qual número você vai usar?<select id="waNumberScenario" onchange="updateNumberScenarioHint()"><option value="">Selecione</option><option value="new_dedicated">Número novo, dedicado ao atendimento</option><option value="existing">Número que já utiliza WhatsApp</option></select></label>
      <p id="numberScenarioHint" class="pazo-field-hint">Recomendamos um número dedicado a novos interessados.</p>
      <span id="esModeBadge" hidden></span>
      <div id="esMissingEnvAlert" class="hidden pazo-note"><b class="text-xs">Conexão guiada ainda indisponível</b><p id="esMissingEnvText" class="pazo-field-hint mt-1"></p></div>
      <p id="esStaffReadOnlyAlert" class="hidden pazo-note">Somente o responsável pela conta pode conectar ou desconectar o número.</p>
      <div class="flex flex-wrap gap-4 items-end"><label class="pazo-field" for="esPinInput">PIN do número <span class="pazo-field-hint">Opcional, se solicitado pela Meta</span><input type="text" id="esPinInput" maxlength="6" pattern="[0-9]{6}" inputmode="numeric" autocomplete="off" placeholder="6 dígitos"></label><button id="btnLaunchEmbeddedSignup" onclick="launchMetaEmbeddedSignup()" class="pazo-primary"><span id="btnLaunchEmbeddedSignupText">Conectar com a Meta</span><span aria-hidden="true">↗</span></button></div>
      <p class="pazo-field-hint">A janela da Meta orienta a autorização.</p>
      <p class="pazo-note" data-attendance-active-notice hidden>O atendimento está ativo neste negócio. Ao concluir a conexão e as pendências, o WhatsApp pode começar a responder.</p>
      <div id="esProgressBox" class="hidden pazo-note"></div>
    </section>
    <details id="manualWaDetails" class="pazo-card pazo-manual-connection"><summary class="text-sm font-semibold">Conexão manual <span class="pazo-field-hint">· Para quem já possui as credenciais</span></summary><form onsubmit="handleSaveManualWhatsApp(event)" class="pazo-disclosure-content space-y-4"><p class="pazo-description">Use os identificadores e o token fornecidos pela Meta para este número.</p>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4"><label class="pazo-field" for="manualPhoneNumberId">Phone Number ID<input id="manualPhoneNumberId" required placeholder="Identificador do número"></label><label class="pazo-field" for="manualWabaId">WABA ID<input id="manualWabaId" placeholder="Identificador da conta WhatsApp Business"></label></div>
      <label class="pazo-field" for="manualAccessToken">Token de acesso<input type="password" id="manualAccessToken" autocomplete="off" placeholder="Cole o token da Meta"><span class="pazo-field-hint">Na primeira conexão, informe o token. Para manter o que já está salvo, deixe em branco.</span></label>
      <div class="flex justify-between gap-3"><button type="button" id="btnDisconnectWaManual" onclick="handleDisconnectWhatsApp()" class="hidden pazo-text-button">Desconectar</button><button id="btnSaveManualWa" class="pazo-primary ml-auto">Verificar e conectar</button></div>
    </form></details>
    <section class="pazo-card"><div class="pazo-section-head"><div><h3>Está tudo funcionando?</h3><p class="pazo-field-hint mt-2">Confira o número, a autorização e o recebimento de mensagens.</p></div><button id="btnRunWaDiagnose" onclick="runWhatsAppDiagnostics()" class="pazo-secondary">Verificar conexão</button></div><button id="btnSubscribeWebhook" onclick="handleSubscribeWebhook()" class="hidden pazo-secondary mb-4">Ativar recebimento de mensagens</button><div id="waDiagnosticsResults" class="space-y-3" aria-live="polite"></div></section>
    <section class="pazo-note"><b class="text-xs">Cobrança da Meta</b><p class="mt-1">Os custos do WhatsApp são separados do plano Pazo. Os valores ainda não aparecem aqui; confira-os na sua conta Meta.</p></section>
  </section>
</div></main>`;

export const INBOX_INSTAGRAM_SETTINGS_VIEW_HTML = `
<main id="viewInstagramSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section class="pazo-card space-y-3" id="settingsInstagramCard" aria-labelledby="settingsInstagramTitle">
    <h2 id="settingsInstagramTitle">Conta profissional do Instagram</h2>
    <p id="settingsInstagramStatus" class="text-sm font-semibold">Verificando conexão…</p>
    <p id="settingsInstagramNotice" class="pazo-field-hint" role="status"></p>
    <p class="pazo-note" data-attendance-active-notice hidden>O atendimento está ativo neste negócio. Ao concluir a conexão e as pendências, o Instagram pode começar a responder.</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="settingsInstagramConnect" class="pazo-primary" disabled>Conectar com Instagram ou Facebook</button>
      <button type="button" id="settingsInstagramDisconnect" class="pazo-secondary" hidden>Desconectar</button>
    </div>
    <p class="pazo-field-hint">A Meta solicita acesso ao perfil profissional e às mensagens diretas que serão atendidas no Pazo.</p>
  </section>
</div></main>`;
