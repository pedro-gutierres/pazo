export const INBOX_SETTINGS_VIEW_HTML = `
<main id="viewSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section class="pazo-card space-y-3" id="settingsWhatsappCard" aria-labelledby="settingsWhatsappTitle">
    <h2 id="settingsWhatsappTitle">Número do WhatsApp</h2>
    <p id="settingsWhatsappStatus" class="text-sm font-semibold">Verificando conexão…</p>
    <p id="settingsWhatsappNotice" class="pazo-field-hint" role="status"></p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="btnLaunchEmbeddedSignup" class="pazo-primary" onclick="launchMetaEmbeddedSignup()" disabled>Conectar com a Meta</button>
      <button type="button" id="btnDisconnectWhatsapp" class="pazo-secondary" onclick="handleDisconnectWhatsApp()" hidden>Desconectar</button>
    </div>
    <p class="pazo-field-hint">A janela da Meta orienta a autorização do número oficial.</p>
  </section>
</div></main>`;

export const INBOX_INSTAGRAM_SETTINGS_VIEW_HTML = `
<main id="viewInstagramSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section class="pazo-card space-y-3" id="settingsInstagramCard" aria-labelledby="settingsInstagramTitle">
    <h2 id="settingsInstagramTitle">Conta profissional do Instagram</h2>
    <p id="settingsInstagramStatus" class="text-sm font-semibold">Verificando conexão…</p>
    <p id="settingsInstagramNotice" class="pazo-field-hint" role="status"></p>
    <p class="pazo-field-hint">Após conectar uma conta, veja os requisitos e ative a IA em Atendimento por IA.</p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="settingsInstagramConnect" class="pazo-primary" disabled>Conectar com Instagram ou Facebook</button>
      <button type="button" id="settingsInstagramDisconnect" class="pazo-secondary" hidden>Desconectar</button>
    </div>
    <p class="pazo-field-hint">A Meta solicita acesso ao perfil profissional e às mensagens diretas que serão atendidas no Pazo.</p>
  </section>
</div></main>`;
