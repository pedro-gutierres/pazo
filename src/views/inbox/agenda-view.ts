import { INBOX_BLOCKS_VIEW_HTML } from './blocks-view';
import { icon } from '../../shared/icons';
import { pz } from './pz-classes';

const { primary, secondary, panel } = pz;

// O calendário, a lista do dia, a tabela e as janelas da Agenda são desenhados pelo Preact
// (src/client/agenda/agenda-screen.tsx).
export const INBOX_AGENDA_VIEW_HTML = `
<main id="viewAgenda" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content mx-auto flex max-w-7xl flex-col gap-4">
  <div class="pz-root font-pz text-pz-ink flex flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button id="btnNewAppointmentAgenda" type="button" class="${primary}">${icon('plus', 'h-4 w-4')}Novo agendamento</button>
      <a id="agendaProfessionalsLink" data-manage-workspace data-team-only href="#agenda/profissionais" class="${secondary}">Profissionais <span id="profCountBadge" class="rounded bg-pz-soft px-1.5 text-xs font-semibold tabular-nums text-pz-muted">0</span></a>
    </div>
    <div id="attendancePendingRoot"></div>
    <div id="agendaCrucialLockBanner" class="hidden ${panel} flex flex-wrap items-center justify-between gap-3 p-3.5">
      <div class="flex items-start gap-2.5">
        <span class="mt-0.5 text-pz-attention-mark">${icon('alert', 'h-4 w-4')}</span>
        <div class="text-[13px]"><b id="agendaCrucialLockTitle" class="block font-semibold text-pz-ink">Complete as informações em Configurações</b><p id="agendaCrucialLockDetails" class="m-0 text-pz-muted"></p></div>
      </div>
      <button id="agendaCrucialLockBtn" type="button" class="${secondary} min-h-9 text-[13px]">Preencher informações</button>
    </div>

    <div id="agendaCalendarRoot"></div>
  </div>

${INBOX_BLOCKS_VIEW_HTML}

  <div id="agendaTableRoot"></div>
</div></main>`;
