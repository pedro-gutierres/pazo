import { INBOX_BLOCKS_VIEW_HTML } from './blocks-view';
import { pz } from '../../shared/pz-classes';

const { secondary } = pz;

// O calendário, a lista do dia, a tabela e as janelas da Agenda são desenhados pelo Preact
// (src/client/agenda/agenda-screen.tsx).
export const INBOX_AGENDA_VIEW_HTML = `
<main id="viewAgenda" class="hidden flex-1 overflow-y-auto relative">
  <div class="pz-view-content mx-auto flex max-w-7xl flex-col gap-4">
  <div class="pz-root font-pz text-pz-ink flex flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div id="newAppointmentButtonRoot"></div>
      <a id="agendaProfessionalsLink" data-manage-workspace data-team-only href="#agenda/profissionais" class="${secondary}">Profissionais <span id="profCountBadge" class="rounded bg-pz-soft px-1.5 text-xs font-semibold tabular-nums text-pz-muted">0</span></a>
    </div>
    <div id="attendancePendingRoot"></div>
    <div id="agendaReadinessRoot"></div>
    <div id="agendaCalendarRoot"></div>
  </div>

${INBOX_BLOCKS_VIEW_HTML}

  <div id="agendaTableRoot"></div>
</div></main>`;
