export const INBOX_SETTINGS_VIEW_HTML = `
<main id="viewSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-5xl mx-auto space-y-6">
  <section class="pazo-card space-y-3" id="settingsWhatsappCard" aria-labelledby="settingsWhatsappTitle">
    <h2 id="settingsWhatsappTitle">Número do WhatsApp</h2>
    <p id="settingsWhatsappStatus" class="text-sm font-semibold">Verificando conexão…</p>
    <p id="settingsWhatsappNotice" class="pazo-field-hint" role="status"></p>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="btnLaunchEmbeddedSignup" class="pazo-primary" disabled>Conectar WhatsApp</button>
      <button type="button" id="btnWhatsappPin" class="pazo-secondary" hidden>Ver PIN de registro</button>
      <button type="button" id="btnDisconnectWhatsapp" class="pazo-secondary" hidden>Desconectar</button>
    </div>
    <p id="settingsWhatsappHint" class="pazo-field-hint">Use um número novo ou conecte o número que você já usa no WhatsApp Business.</p>
    <p id="settingsWhatsappSync" class="pazo-field-hint" role="status" hidden></p>
    <dialog id="whatsappPinDialog" class="pazo-tracking-dialog pazo-card space-y-3" aria-labelledby="whatsappPinTitle">
      <h3 id="whatsappPinTitle">PIN de registro do WhatsApp</h3>
      <form id="whatsappPinForm" class="space-y-3">
        <p class="pazo-field-hint">Confirme sua senha para ver o PIN deste número.</p>
        <label class="block" for="whatsappPinPassword">Senha atual</label>
        <input class="pazo-input w-full" id="whatsappPinPassword" name="currentPassword" type="password" autocomplete="current-password" required maxlength="128">
        <button id="whatsappPinSubmit" class="pazo-primary" type="submit">Mostrar PIN</button>
      </form>
      <p id="whatsappPinResult" role="status"></p>
      <form method="dialog"><button class="pazo-secondary">Fechar</button></form>
    </dialog>
    <div id="whatsappReviewDemo" class="space-y-2" hidden>
      <h3>Envio de teste para a Meta</h3>
      <p id="whatsappReviewDemoHint" class="pazo-field-hint"></p>
      <button type="button" id="btnWhatsAppReviewDemo" class="pazo-secondary">Enviar mensagem de teste</button>
      <p id="whatsappReviewDemoResult" class="break-all text-sm" role="status"></p>
    </div>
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
    <div id="settingsInstagramChoice" class="space-y-3" hidden>
      <p class="text-sm font-semibold">Sua conta do Instagram está vinculada a uma Página do Facebook?</p>
      <div class="space-y-1" id="settingsInstagramFacebookOption">
        <button type="button" id="settingsInstagramConnectFacebook" class="pazo-primary" data-instagram-login="facebook" disabled>Sim · Conectar pelo Facebook</button>
        <p class="pazo-field-hint">Na tela da Meta, selecione a conta do Instagram <strong>e</strong> a Página vinculada. Sem a Página, as mensagens diretas podem não chegar ao Pazo.</p>
      </div>
      <div class="space-y-1" id="settingsInstagramInstagramOption">
        <button type="button" id="settingsInstagramConnect" class="pazo-secondary" data-instagram-login="instagram" disabled>Não · Conectar pelo Instagram</button>
        <p class="pazo-field-hint">Entre com o login do próprio Instagram.</p>
      </div>
      <p class="pazo-field-hint">Não sabe? No app do Instagram, abra seu perfil e toque em <strong>Editar perfil</strong>: se houver uma Página, ela aparece no campo <strong>Página</strong>.</p>
    </div>
    <div class="flex flex-wrap gap-2">
      <button type="button" id="settingsInstagramDisconnect" class="pazo-secondary" hidden>Desconectar</button>
    </div>
    <p class="pazo-field-hint">A Meta solicita acesso ao perfil profissional e às mensagens diretas que serão atendidas no Pazo.</p>
  </section>
</div></main>`;
