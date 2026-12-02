import { icon } from '../../shared/icons';
import { pz } from './pz-classes';

// Os cartões são desenhados pelo Preact (src/client/agenda/professional-cards.tsx).
export const INBOX_PROFESSIONALS_VIEW_HTML = `
<main id="viewProfessionals" class="hidden flex-1 overflow-y-auto" aria-labelledby="dashboardPageHeader">
  <div class="pazo-view-content pz-root font-pz text-pz-ink mx-auto flex max-w-5xl flex-col gap-4">
    <a href="#agenda" class="inline-flex w-fit items-center gap-1.5 rounded-lg text-sm font-medium text-pz-muted hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent">${icon('chevron', 'h-4 w-4 rotate-90')}Voltar à Agenda</a>
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="flex flex-col gap-1">
        <h2 id="professionalsListHeading" class="m-0 text-xl font-semibold text-pz-ink">Profissionais cadastrados</h2>
        <p class="${pz.hint}">Dias, horários e serviços de cada pessoa que atende pela Agenda.</p>
      </div>
      <button id="createProfessional" type="button" class="${pz.primary}" disabled>${icon('plus', 'h-4 w-4')}Cadastrar profissional</button>
    </div>
    <p id="professionalsStatus" class="m-0 text-sm text-pz-muted" role="status"></p>
    <div id="retryProfessionals" hidden><button id="btnRetryProfessionals" type="button" class="${pz.secondary}">Tentar novamente</button></div>
    <section id="professionalsList" class="grid grid-cols-1 gap-4 sm:grid-cols-2" aria-labelledby="professionalsListHeading"></section>
  </div>
</main>
`;
