import { INBOX_BLOCKS_VIEW_HTML } from './blocks-view';
export const INBOX_AGENDA_VIEW_HTML = `
<main id="viewAgenda" class="hidden flex-1 overflow-y-auto relative">
  <div class="pazo-view-content max-w-7xl mx-auto space-y-6">
  <div class="flex items-center justify-between gap-2">
    <button id="btnNewAppointmentAgenda" type="button" onclick="openAppointmentModal()" class="pazo-primary"><i class="fa-solid fa-plus" aria-hidden="true"></i>Novo agendamento</button>
    <a id="agendaProfessionalsLink" data-manage-workspace data-team-only href="#agenda/profissionais" class="pazo-secondary">Profissionais <span id="profCountBadge" class="pazo-count">0</span></a>
  </div>
  <div id="agendaCrucialLockBanner" class="hidden pazo-note flex flex-wrap items-center justify-between gap-3"><div><b id="agendaCrucialLockTitle" class="text-xs">Complete as informações em Configurações</b><p id="agendaCrucialLockDetails" class="pazo-field-hint"></p></div><button type="button" onclick="goToTrainingAndHighlightMissing()" class="pazo-text-button">Preencher informações</button></div>
      <!-- SEÇÃO CALENDÁRIO INTERATIVO & GRADE DIÁRIA (ORGANIZADO POR DIA, MÊS E ANO) -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">

        <!-- CALENDÁRIO VISUAL MENSAL (LADO ESQUERDO / 7 COLUNAS) -->
        <div class="lg:col-span-7 pazo-card p-5 space-y-4">
          <!-- CABEÇALHO DO MÊS / ANO & NAVEGAÇÃO -->
          <div class="flex items-center justify-between pb-3 border-b border-pazo-line">
            <div class="flex items-center gap-2.5">
              <div class="w-8 h-8 rounded-lg bg-pazo-soft border border-pazo-line text-pazo-text flex items-center justify-center text-sm">
                <i class="fa-regular fa-calendar-days" aria-hidden="true"></i>
              </div>
              <div>
                <h3 class="text-sm font-semibold text-pazo-text m-0" id="calendarMonthTitle">Carregando mês…</h3>
                <p class="text-[11px] text-pazo-muted">Selecione um dia para ver os agendamentos</p>
              </div>
            </div>
            <div class="flex items-center gap-1.5">
              <button type="button" onclick="calNavigateMonth(-1)" class="pazo-icon-button !w-8 !h-8 !border-pazo-line text-xs" title="Mês anterior" aria-label="Mês anterior">
                <i class="fa-solid fa-chevron-left" aria-hidden="true"></i>
              </button>
              <button type="button" onclick="calGoToToday()" class="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-pazo-line bg-pazo-panel hover:bg-pazo-soft text-pazo-text transition">
                Hoje
              </button>
              <button type="button" onclick="calNavigateMonth(1)" class="pazo-icon-button !w-8 !h-8 !border-pazo-line text-xs" title="Próximo mês" aria-label="Próximo mês">
                <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <!-- DIAS DA SEMANA -->
          <div class="grid grid-cols-7 gap-1 text-center font-semibold text-[11px] text-pazo-muted py-1">
            <div>Dom</div>
            <div>Seg</div>
            <div>Ter</div>
            <div>Qua</div>
            <div>Qui</div>
            <div>Sex</div>
            <div>Sáb</div>
          </div>

          <!-- GRADE DE DIAS DO MÊS -->
          <div id="calendarGrid" class="grid grid-cols-7 gap-1.5 text-xs tabular-nums">
            <!-- Células geradas via JS -->
          </div>
        </div>

        <!-- GRADE DO DIA SELECIONADO (LADO DIREITO / 5 COLUNAS) -->
        <div class="lg:col-span-5 pazo-card p-5 space-y-4 flex flex-col">
          <div class="flex items-center justify-between gap-2 pb-3 border-b border-pazo-line">
            <h3 class="text-sm font-semibold text-pazo-text m-0" id="dailyScheduleTitle">Selecione uma data</h3>
            <div id="dailyProfessionalFilterWrap" data-team-only class="w-1/2 max-w-xs shrink-0">
              <select id="dailyProfessionalFilter" aria-label="Filtrar os atendimentos do dia por profissional" onchange="renderDailySchedule()">
                <option value="">Todos os atendimentos</option>
                <option value="none" data-divider-before disabled>Sem profissionais cadastrados</option>
              </select>
            </div>
          </div>

          <!-- LISTA DE HORÁRIOS & ATENDIMENTOS DO DIA -->
          <div id="dailyScheduleList" class="flex-1 overflow-y-auto custom-scroll space-y-2.5 max-h-[460px] pr-1">
            <div class="p-8 text-center text-pazo-muted text-xs">Carregando horários…</div>
          </div>
        </div>

      </div>


${INBOX_BLOCKS_VIEW_HTML}
      <!-- TABELA DETALHADA DE AGENDAMENTOS COM FILTROS -->
      <div class="bg-pazo-panel rounded-2xl border border-pazo-line overflow-hidden">

        <!-- CABEÇALHO DA TABELA & FILTROS -->
        <div class="p-4 border-b border-pazo-line flex flex-col sm:flex-row items-center justify-between gap-3 bg-pazo-soft/70">
          <div>
            <h3 class="text-sm font-semibold text-pazo-text m-0">Todas as consultas</h3>
            <p class="text-[11px] text-pazo-muted">Busque por contato ou serviço.</p>
          </div>
          <div class="flex items-center gap-2 w-full sm:w-auto">
            <div class="relative w-full sm:w-64">
              <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-pazo-muted text-xs" aria-hidden="true"></i>
              <input type="text" id="appointmentSearchInput" oninput="filterAppointments()" placeholder="Buscar por contato ou serviço..."
                class="w-full pl-8 pr-3 py-2 text-xs rounded-xl bg-pazo-panel border border-pazo-control-line text-pazo-text placeholder:text-pazo-muted focus:outline-none">
            </div>
            <select id="appointmentStatusFilter" onchange="filterAppointments()"
              class="px-3 py-1.5 text-xs rounded-xl bg-pazo-panel border border-pazo-control-line text-pazo-text font-medium focus:outline-none">
              <option value="todos">Todas as situações</option>
              <option value="agendado">Agendadas</option>
              <option value="confirmado">Confirmados</option>
              <option value="concluido">Concluídos</option>
              <option value="cancelado">Cancelados</option>
            </select>
          </div>
        </div>

        <!-- TABELA -->
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs tabular-nums">
            <thead class="bg-pazo-soft text-pazo-muted font-semibold text-[11px] border-b border-pazo-line">
              <tr>
                <th class="py-3 px-4">Contato</th>
                <th class="py-3 px-4">Serviço</th>
                <th class="py-3 px-4">Data / Horário</th>
                <th class="py-3 px-4">Situação</th>
                <th class="py-3 px-4">Agendado por</th>
                <th class="py-3 px-4 text-center">Informações</th>
              </tr>
            </thead>
            <tbody id="appointmentTableBody" class="divide-y divide-pazo-line/60 text-pazo-text">
              <tr>
                <td colspan="6" class="p-8 text-center text-pazo-muted">Carregando agendamentos…</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>


</div></main>`;
