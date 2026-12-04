// Página Configurações. O formulário inteiro é desenhado pelo Preact
// (src/client/business/business-screen.tsx), montado por src/client/business-page.ts.
export const INBOX_WORKSPACE_SETTINGS_VIEW_HTML = `
<main id="viewWorkspaceSettings" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
    <section id="businessConfiguration" aria-label="Configurações do negócio">
      <div id="businessSettingsRoot"><p class="m-0 p-8 text-center text-[13px] text-pz-muted">Carregando configurações…</p></div>
    </section>
  </div>
</main>
`;
