import { dashboardRefs } from './mounts';
const primary =
  'inline-flex min-h-10 items-center justify-center rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';

// O conteúdo é desenhado pelo Preact (src/client/overview/overview-screen.tsx). O estado vazio
// fica no servidor porque a lista de workspaces do menu o mostra ou esconde.
export function OverviewView({ hidden }: { hidden: boolean }) {
  return (
    <section
      id="viewOverview"
      data-dashboard-view
      class={`${hidden ? 'hidden ' : ''}flex-1 overflow-y-auto`}
    >
      <div class="pz-view-content pz-root font-pz text-pz-ink mx-auto w-full">
        <section
          id="overviewEmptyState"
          ref={dashboardRefs.overviewEmptyState}
          class="mx-auto flex max-w-2xl flex-col gap-4 rounded-xl border border-pz-line bg-pz-panel p-5 sm:p-6"
          aria-labelledby="overviewEmptyTitle"
          hidden
        >
          <div class="flex flex-col gap-1.5">
            <h2 id="overviewEmptyTitle" class="m-0 text-lg font-semibold text-pz-ink">
              Boas-vindas ao Pazo
            </h2>
            <p class="m-0 text-[15px] text-pz-muted">
              O Pazo coloca uma IA para atender os clientes do seu negócio no WhatsApp e no
              Instagram: ela tira dúvidas, agenda horários, vende e chama sua equipe quando precisa.
              Em poucos passos ela começa a atender.
            </p>
          </div>
          <ol class="m-0 flex list-none flex-col divide-y divide-pz-line p-0">
            <li class="flex flex-wrap items-center gap-3 py-2.5 text-sm font-semibold text-pz-ink">
              <span
                aria-hidden="true"
                class="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-pz-ink"
              >
                <span class="inline-block h-1.5 w-1.5 rotate-45 rounded-[1.5px] bg-pz-accent"></span>
              </span>
              <span class="mr-auto">Criar seu negócio</span>
              <button
                id="btnCreateFirstWorkspace"
                ref={dashboardRefs.btnCreateFirstWorkspace}
                type="button"
                class={primary}
              >
                Criar primeiro negócio
              </button>
            </li>
            <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted">
              <span
                aria-hidden="true"
                class="h-5 w-5 shrink-0 rounded-full border border-pz-control"
              ></span>
              Contar sobre o negócio (Configurações)
            </li>
            <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted">
              <span
                aria-hidden="true"
                class="h-5 w-5 shrink-0 rounded-full border border-pz-control"
              ></span>
              Cadastrar o que você oferece (Catálogo)
            </li>
            <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted">
              <span
                aria-hidden="true"
                class="h-5 w-5 shrink-0 rounded-full border border-pz-control"
              ></span>
              Preparar o atendimento e testar como cliente (Atendimento)
            </li>
            <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted">
              <span
                aria-hidden="true"
                class="h-5 w-5 shrink-0 rounded-full border border-pz-control"
              ></span>
              Conectar o WhatsApp ou o Instagram (Conexões)
            </li>
            <li class="flex items-center gap-3 py-2.5 text-sm text-pz-muted">
              <span
                aria-hidden="true"
                class="h-5 w-5 shrink-0 rounded-full border border-pz-control"
              ></span>
              Ligar a IA (Atendimento)
            </li>
          </ol>
        </section>
        <div id="overviewContent" ref={dashboardRefs.overviewContent}>
          <div id="overviewRoot" ref={dashboardRefs.overviewRoot}></div>
        </div>
      </div>
    </section>
  );
}
