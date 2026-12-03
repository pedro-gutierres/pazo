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
    <section id="overviewEmptyState" class="mx-auto flex max-w-2xl flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5 sm:p-6" aria-labelledby="overviewEmptyTitle" hidden>
      <div class="flex flex-col gap-1.5">
        <h2 id="overviewEmptyTitle" class="m-0 text-lg font-semibold text-pz-ink">Boas-vindas ao Pazo</h2>
        <p class="m-0 text-[15px] text-pz-muted">O Pazo coloca uma IA para atender os clientes do seu negócio no WhatsApp e no Instagram: ela tira dúvidas, agenda horários, vende e chama sua equipe quando precisa. Em poucos passos ela começa a atender.</p>
      </div>
      <ol class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
        <li class="flex flex-wrap items-center gap-3 py-2.5 text-sm font-semibold text-pz-ink"><span aria-hidden="true" class="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-pz-ink"><span class="inline-block h-1.5 w-1.5 rotate-45 rounded-[1.5px] bg-pz-accent"></span></span><span class="mr-auto">Criar seu negócio</span><button id="btnCreateFirstWorkspace" type="button" class="${primary}">Criar primeiro negócio</button></li>
        <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted"><span aria-hidden="true" class="h-5 w-5 shrink-0 rounded-full border border-pz-control"></span>Contar sobre o negócio (Configurações)</li>
        <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted"><span aria-hidden="true" class="h-5 w-5 shrink-0 rounded-full border border-pz-control"></span>Cadastrar o que você oferece (Catálogo)</li>
        <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted"><span aria-hidden="true" class="h-5 w-5 shrink-0 rounded-full border border-pz-control"></span>Criar uma regra e testar no simulador (Regras)</li>
        <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted"><span aria-hidden="true" class="h-5 w-5 shrink-0 rounded-full border border-pz-control"></span>Conectar o WhatsApp ou o Instagram</li>
        <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted"><span aria-hidden="true" class="h-5 w-5 shrink-0 rounded-full border border-pz-control"></span>Ligar a IA (Ativação)</li>
      </ol>
    </section>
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
