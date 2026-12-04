// A tela do Funil é desenhada pelo Preact em #crmRoot (src/client/crm/crm-screen.tsx).
// #paymentClaimsRoot fica fora do #crmRoot porque o núcleo atualiza os pagamentos pendentes mesmo antes de abrir o Funil.
export const CRM_VIEW_HTML = `
<main id="viewCrm" class="hidden flex-1 overflow-y-auto">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-7xl flex-col gap-4">
    <div id="paymentClaimsRoot"></div>
    <div id="crmRoot" class="flex flex-col gap-4"></div>
  </div>
</main>`;

// A tela de Follow-up é desenhada pelo Preact em #followupRoot (src/client/crm/followup-screen.tsx).
export const FOLLOWUP_VIEW_HTML = `
<main id="viewFollowup" class="hidden flex-1 overflow-y-auto">
  <div id="followupRoot" class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4"></div>
</main>`;
