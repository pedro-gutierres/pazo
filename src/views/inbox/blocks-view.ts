import { icon } from '../../shared/icons';
import { pz } from './pz-classes';

// A lista de bloqueios é desenhada pelo Preact (src/client/agenda/blocks-list.tsx);
// o formulário fica no servidor porque a prontidão e as permissões mexem nele direto.
export const INBOX_BLOCKS_VIEW_HTML = `
<section id="agendaBlocksSection" data-manage-workspace class="pz-root font-pz text-pz-ink ${pz.panel} flex flex-col gap-4 p-4 sm:p-5" aria-labelledby="agendaBlocksHeading">
  <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
    <div class="flex flex-col gap-1">
      <h3 id="agendaBlocksHeading" class="m-0 text-base font-semibold text-pz-ink">Horários bloqueados</h3>
      <p id="agendaBlocksHint" class="${pz.hint}">Períodos em que a IA não oferece horários (ex.: almoço, compromissos pessoais ou folgas). Horário de Brasília.</p>
    </div>
    <button id="btnOpenBlockEditor" type="button" class="${pz.secondary} shrink-0">${icon('plus', 'h-4 w-4')}Bloquear horário</button>
  </div>
  <details id="blockEditor" class="group rounded-lg border border-pz-line" open>
    <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-pz-ink [&::-webkit-details-marker]:hidden">
      Adicionar um bloqueio
      ${icon('chevron', 'h-4 w-4 text-pz-muted transition-transform group-open:rotate-180')}
    </summary>
    <form id="agendaBlockForm" class="flex flex-col gap-3 border-t border-pz-line p-4">
      <input type="hidden" id="blockStart"><input type="hidden" id="blockEnd">
      <div class="grid grid-cols-2 items-end gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.8fr)_auto]">
        <label id="blockProfessionalField" data-team-only class="${pz.field} col-span-2 lg:col-span-1" for="blockProfessional">Profissional<select id="blockProfessional" required></select></label>
        <label class="${pz.field} col-span-2 lg:col-span-1" for="blockDate">Dia<input id="blockDate" type="date" required></label>
        <label class="${pz.field}" for="blockStartTime">Das<input id="blockStartTime" type="time" required></label>
        <label id="blockEndTimeLabel" class="${pz.field}" for="blockEndTime">Até<input id="blockEndTime" type="time" required></label>
        <button class="${pz.primary} col-span-2 min-h-11 lg:col-span-1">Salvar bloqueio</button>
      </div>
      <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink"><input id="blockMultipleDays" type="checkbox" class="${pz.checkbox}">Termina em outro dia</label>
      <div id="blockEndPeriod" hidden class="grid max-w-md grid-cols-2 gap-3">
        <label class="${pz.field}" for="blockEndDate">Dia de término<input id="blockEndDate" type="date" disabled></label>
        <label class="${pz.field}" for="blockEndDayTime">Até<input id="blockEndDayTime" type="time" disabled></label>
      </div>
      <p id="blockPeriodError" class="m-0 text-[13px] text-pz-danger empty:hidden" aria-live="polite"></p>
    </form>
  </details>
  <div id="agendaBlocksList" class="flex flex-col" aria-live="polite"></div>
</section>`;
