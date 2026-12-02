import { INBOX_BLOCKS_VIEW_HTML } from './blocks-view';
import { icon } from '../../shared/icons';

const secondary =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-pz-control bg-pz-panel px-4 text-sm font-medium text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const primary =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary hover:bg-pz-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const iconButton =
  'inline-flex h-9 w-9 items-center justify-center rounded-lg border border-pz-control bg-pz-panel text-pz-ink hover:bg-pz-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const panel = 'rounded-xl border border-pz-line bg-pz-panel';

// O calendário, a lista do dia e as linhas da tabela são desenhados pelo Preact
// (src/client/agenda/agenda-views.tsx). Bloqueios e profissionais ainda usam o visual antigo.
export const INBOX_AGENDA_VIEW_HTML = `
<main id="viewAgenda" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content mx-auto flex max-w-7xl flex-col gap-4">
  <div class="pz-root font-pz text-pz-ink flex flex-col gap-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button id="btnNewAppointmentAgenda" type="button" class="${primary}">${icon('plus', 'h-4 w-4')}Novo agendamento</button>
      <a id="agendaProfessionalsLink" data-manage-workspace data-team-only href="#agenda/profissionais" class="${secondary}">Profissionais <span id="profCountBadge" class="rounded bg-pz-soft px-1.5 text-xs font-semibold tabular-nums text-pz-muted">0</span></a>
    </div>
    <div id="agendaCrucialLockBanner" class="hidden ${panel} flex flex-wrap items-center justify-between gap-3 p-3.5">
      <div class="flex items-start gap-2.5">
        <span class="mt-0.5 text-pz-attention-mark">${icon('alert', 'h-4 w-4')}</span>
        <div class="text-[13px]"><b id="agendaCrucialLockTitle" class="block font-semibold text-pz-ink">Complete as informações em Configurações</b><p id="agendaCrucialLockDetails" class="m-0 text-pz-muted"></p></div>
      </div>
      <button id="agendaCrucialLockBtn" type="button" class="${secondary} min-h-9 text-[13px]">Preencher informações</button>
    </div>

    <div class="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <section class="${panel} flex flex-col gap-3 p-4 sm:p-5 lg:col-span-7" aria-labelledby="calendarMonthTitle">
        <div class="flex items-center justify-between gap-3 border-b border-pz-line pb-3">
          <div>
            <h3 class="m-0 text-base font-semibold text-pz-ink" id="calendarMonthTitle">Carregando mês…</h3>
            <p class="m-0 text-[12px] text-pz-muted">Selecione um dia para ver os agendamentos</p>
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" data-cal-nav="prev" class="${iconButton}" title="Mês anterior" aria-label="Mês anterior">${icon('chevron', 'h-4 w-4 rotate-90')}</button>
            <button type="button" data-cal-nav="today" class="${secondary} min-h-9 px-3 text-[13px]">Hoje</button>
            <button type="button" data-cal-nav="next" class="${iconButton}" title="Próximo mês" aria-label="Próximo mês">${icon('chevron', 'h-4 w-4 -rotate-90')}</button>
          </div>
        </div>
        <div class="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-pz-muted" aria-hidden="true">
          <div>Dom</div><div>Seg</div><div>Ter</div><div>Qua</div><div>Qui</div><div>Sex</div><div>Sáb</div>
        </div>
        <div id="calendarGrid" class="grid grid-cols-7 gap-1.5"></div>
      </section>

      <section class="${panel} flex flex-col gap-3 p-4 sm:p-5 lg:col-span-5" aria-labelledby="dailyScheduleTitle">
        <div class="flex items-center justify-between gap-2 border-b border-pz-line pb-3">
          <h3 class="m-0 text-base font-semibold text-pz-ink" id="dailyScheduleTitle">Selecione uma data</h3>
          <div id="dailyProfessionalFilterWrap" data-team-only class="w-1/2 max-w-xs shrink-0">
            <select id="dailyProfessionalFilter" aria-label="Filtrar os atendimentos do dia por profissional">
              <option value="">Todos os atendimentos</option>
              <option value="none" data-divider-before disabled>Sem profissionais cadastrados</option>
            </select>
          </div>
        </div>
        <div id="dailyScheduleList" class="custom-scroll flex max-h-[460px] flex-1 flex-col gap-2.5 overflow-y-auto pr-1">
          <p class="m-0 p-8 text-center text-[13px] text-pz-muted">Carregando horários…</p>
        </div>
      </section>
    </div>
  </div>

${INBOX_BLOCKS_VIEW_HTML}

  <section class="pz-root font-pz text-pz-ink ${panel} overflow-hidden" aria-labelledby="appointmentTableHeading">
    <div class="flex flex-col justify-between gap-3 border-b border-pz-line p-4 sm:flex-row sm:items-end">
      <div>
        <h3 id="appointmentTableHeading" class="m-0 text-base font-semibold text-pz-ink">Todos os agendamentos</h3>
        <p class="m-0 text-[12px] text-pz-muted">Busque por contato ou serviço.</p>
      </div>
      <div id="appointmentFiltersRoot" class="w-full sm:w-auto"></div>
    </div>
    <div class="overflow-x-auto">
      <table class="w-full text-left text-[13px]">
        <thead class="border-b border-pz-line bg-pz-soft text-[12px] font-medium text-pz-muted">
          <tr>
            <th class="px-4 py-2.5 font-medium">Contato</th>
            <th class="px-4 py-2.5 font-medium">Serviço</th>
            <th class="px-4 py-2.5 font-medium">Data / Horário</th>
            <th class="px-4 py-2.5 font-medium">Situação</th>
            <th class="px-4 py-2.5 font-medium">Agendado por</th>
            <th class="px-4 py-2.5 text-center font-medium">Informações</th>
          </tr>
        </thead>
        <tbody id="appointmentTableBody" class="divide-y divide-pz-line text-pz-ink">
          <tr><td colspan="6" class="p-8 text-center text-pz-muted">Carregando agendamentos…</td></tr>
        </tbody>
      </table>
    </div>
  </section>
</div></main>`;
