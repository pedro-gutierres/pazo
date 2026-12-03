const secondary =
  'inline-flex min-h-10 items-center justify-center rounded-lg border border-pz-control bg-pz-panel px-4 text-sm font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const primary =
  'inline-flex min-h-10 items-center justify-center rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

// O conteúdo é desenhado pelo Preact (src/client/overview/overview-screen.tsx). O estado vazio
// fica no servidor porque a lista de workspaces do menu o mostra ou esconde.
export function inboxOverviewViewHtml(isHidden: boolean) {
  return `
<main id="viewOverview" class="${isHidden ? 'hidden ' : ''}flex-1 overflow-y-auto">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto w-full">
    <div id="overviewEmptyState" class="mx-auto flex max-w-xl flex-col items-start gap-3 rounded-xl border border-dashed border-pz-control px-6 py-8" hidden>
      <strong class="text-base font-semibold text-pz-ink">Você ainda não tem nenhum negócio.</strong>
      <p class="m-0 text-[15px] text-pz-muted">Crie o primeiro para conectar o WhatsApp ou o Instagram e configurar o atendimento.</p>
      <button id="btnCreateFirstWorkspace" type="button" class="${primary}">Criar primeiro negócio</button>
    </div>
    <div id="overviewContent"><div id="overviewRoot"></div></div>
  </div>
  <dialog id="overviewQuotaDialog" class="pazo-tracking-dialog pz-root font-pz text-pz-ink rounded-xl border border-pz-line bg-pz-panel p-5" aria-labelledby="overviewQuotaTitle">
    <form id="overviewQuotaForm" class="flex flex-col gap-4">
      <div class="flex flex-col gap-1">
        <h2 id="overviewQuotaTitle" class="m-0 text-base font-semibold text-pz-ink">Limite de respostas deste negócio</h2>
        <p id="overviewQuotaWorkspace" class="m-0 text-[13px] text-pz-muted"></p>
      </div>
      <label class="flex flex-col gap-1.5 text-sm font-medium text-pz-ink">Teto mensal de respostas
        <input name="limit" type="number" min="0" step="1" placeholder="Sem limite próprio" class="h-11 w-full max-w-[13rem] rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft">
      </label>
      <p class="m-0 text-[13px] text-pz-muted">Deixe em branco para este negócio usar livremente as respostas do seu plano. Use zero para pausar novas respostas da IA neste negócio.</p>
      <p id="overviewQuotaStatus" role="status" class="m-0 text-[13px] text-pz-danger empty:hidden"></p>
      <div class="flex flex-wrap justify-end gap-2"><button class="${secondary}" id="overviewQuotaCancel" type="button">Cancelar</button><button class="${primary}" type="submit">Salvar limite</button></div>
    </form>
  </dialog>
</main>`;
}
