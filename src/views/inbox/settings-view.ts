export const INBOX_SETTINGS_VIEW_HTML = `
<main id="viewSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section class="pazo-card space-y-3" id="settingsWhatsappCard" aria-labelledby="settingsWhatsappTitle">
    <h2 id="settingsWhatsappTitle">Número do WhatsApp</h2>
    <p id="settingsWhatsappStatus" class="text-sm font-semibold">Verificando conexão…</p>
    <p id="settingsWhatsappNotice" class="pazo-field-hint" role="status"></p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="btnLaunchEmbeddedSignup" class="pazo-primary" disabled>Conectar WhatsApp</button>
      <button type="button" id="btnWhatsappPin" class="pazo-secondary" hidden>Ver código de segurança (PIN)</button>
      <button type="button" id="btnDisconnectWhatsapp" class="pazo-secondary" hidden>Desconectar</button>
    </div>
    <p id="settingsWhatsappHint" class="pazo-field-hint">Use um número novo ou conecte o número que você já usa no WhatsApp Business.</p>
    <p id="settingsWhatsappSync" class="pazo-field-hint" role="status" hidden></p>
    <dialog id="whatsappPinDialog" class="pazo-tracking-dialog pazo-card space-y-3" aria-labelledby="whatsappPinTitle">
      <h3 id="whatsappPinTitle">Código de segurança do número (PIN)</h3>
      <form id="whatsappPinForm" class="space-y-3">
        <p class="pazo-field-hint">Confirme sua senha para ver o código de segurança de 6 dígitos deste número. Guarde-o caso precise reconectar ou transferir o número no futuro.</p>
        <label class="block" for="whatsappPinPassword">Senha atual</label>
        <input class="pazo-input w-full" id="whatsappPinPassword" name="currentPassword" type="password" autocomplete="current-password" required maxlength="128">
        <button id="whatsappPinSubmit" class="pazo-primary" type="submit">Mostrar código</button>
      </form>
      <p id="whatsappPinResult" role="status"></p>
      <form method="dialog"><button class="pazo-secondary">Fechar</button></form>
    </dialog>
  </section>
</div></main>`;

export const INBOX_INSTAGRAM_SETTINGS_VIEW_HTML = `
<main id="viewInstagramSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section class="pazo-card space-y-3" id="settingsInstagramCard" aria-labelledby="settingsInstagramTitle">
    <h2 id="settingsInstagramTitle">Conta profissional do Instagram</h2>
    <p id="settingsInstagramStatus" class="text-sm font-semibold">Verificando conexão…</p>
    <p id="settingsInstagramNotice" class="pazo-field-hint" role="status"></p>
    <p class="pazo-field-hint">Após conectar uma conta, veja os requisitos e ative a IA em Ativação.</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="settingsInstagramConnect" class="pazo-primary" disabled>Conectar com Instagram ou Facebook</button>
      <button type="button" id="settingsInstagramDisconnect" class="pazo-secondary" hidden>Desconectar</button>
    </div>
    <p class="pazo-field-hint">A Meta solicita acesso ao perfil profissional e às mensagens diretas que serão atendidas no Pazo.</p>
  </section>
</div></main>`;
