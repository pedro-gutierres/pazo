import { cx } from '../components';
import { iconBtn, panel, secondary } from './agenda-styles';
import {
  type AgendaItem,
  type AgendaRowActions,
  AppointmentFilters,
  AppointmentRows,
  type CalendarDay,
  CalendarGrid,
  DailySchedule,
  ProfessionalFilter,
} from './agenda-views';

export {
  type AppointmentDetailsActions,
  AppointmentDetailsModal,
  type AppointmentDetailsState,
} from './appointment-details-modal';
export {
  AppointmentModal,
  type NewAppointmentModalActions,
  type NewAppointmentModalState,
  type NewAppointmentSubmitPayload,
  type SlotCheckState,
} from './appointment-modal';

export type AgendaCalendarState = {
  monthTitle: string;
  leading: number;
  days: CalendarDay[];
  dailyTitle: string;
  dailyItems: AgendaItem[];
  dailyProfessional: string;
  professionals: { id: number; name: string }[];
  solo: boolean;
};

export type AgendaCalendarActions = AgendaRowActions & {
  onPrevMonth: () => void;
  onToday: () => void;
  onNextMonth: () => void;
  onSelectDay: (dateKey: string) => void;
  onDailyProfessional: (professionalId: string) => void;
};

export function AgendaCalendarSection({
  state,
  actions,
}: {
  state: AgendaCalendarState;
  actions: AgendaCalendarActions;
}) {
  return (
    <div class="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <section
        class={`${panel} flex flex-col gap-3 p-4 sm:p-5 lg:col-span-7`}
        aria-labelledby="calendarMonthTitle"
      >
        <div class="flex items-center justify-between gap-3 border-b border-pz-line pb-3">
          <div>
            <h3 class="m-0 text-base font-semibold text-pz-ink" id="calendarMonthTitle">
              {state.monthTitle}
            </h3>
            <p class="m-0 text-[12px] text-pz-muted">Selecione um dia para ver os agendamentos</p>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              data-cal-nav="prev"
              class={iconBtn}
              title="Mês anterior"
              aria-label="Mês anterior"
              onClick={actions.onPrevMonth}
            >
              <svg
                class="h-4 w-4 rotate-90"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />
              </svg>
            </button>
            <button
              type="button"
              data-cal-nav="today"
              class={`${secondary} min-h-9 px-3 text-[13px]`}
              onClick={actions.onToday}
            >
              Hoje
            </button>
            <button
              type="button"
              data-cal-nav="next"
              class={iconBtn}
              title="Próximo mês"
              aria-label="Próximo mês"
              onClick={actions.onNextMonth}
            >
              <svg
                class="h-4 w-4 -rotate-90"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />
              </svg>
            </button>
          </div>
        </div>
        <div
          class="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-pz-muted"
          aria-hidden="true"
        >
          <div>Dom</div>
          <div>Seg</div>
          <div>Ter</div>
          <div>Qua</div>
          <div>Qui</div>
          <div>Sex</div>
          <div>Sáb</div>
        </div>
        <div id="calendarGrid" class="grid grid-cols-7 gap-1.5">
          <CalendarGrid
            leading={state.leading}
            days={state.days}
            onSelectDay={actions.onSelectDay}
          />
        </div>
      </section>

      <section
        class={`${panel} flex flex-col gap-3 p-4 sm:p-5 lg:col-span-5`}
        aria-labelledby="dailyScheduleTitle"
      >
        <div class="flex items-center justify-between gap-2 border-b border-pz-line pb-3">
          <h3 class="m-0 text-base font-semibold text-pz-ink" id="dailyScheduleTitle">
            {state.dailyTitle}
          </h3>
          <div
            id="dailyProfessionalFilterWrap"
            data-team-only
            hidden={state.solo}
            class={cx('w-1/2 max-w-xs shrink-0', state.solo && 'hidden')}
          >
            <ProfessionalFilter
              professionals={state.professionals}
              value={state.dailyProfessional}
              onChange={actions.onDailyProfessional}
            />
          </div>
        </div>
        <div
          id="dailyScheduleList"
          class="custom-scroll flex max-h-[460px] flex-1 flex-col gap-2.5 overflow-y-auto pr-1"
        >
          <DailySchedule items={state.dailyItems} actions={actions} />
        </div>
      </section>
    </div>
  );
}

export type AgendaTableState = {
  search: string;
  status: string;
  items: AgendaItem[];
};

export type AgendaTableActions = {
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onDetails: (id: number) => void;
};

export function AgendaTableSection({
  state,
  actions,
}: {
  state: AgendaTableState;
  actions: AgendaTableActions;
}) {
  return (
    <section
      class={`pz-root font-pz text-pz-ink ${panel} overflow-hidden`}
      aria-labelledby="appointmentTableHeading"
    >
      <div class="flex flex-col justify-between gap-3 border-b border-pz-line p-4 sm:flex-row sm:items-end">
        <div>
          <h3 id="appointmentTableHeading" class="m-0 text-base font-semibold text-pz-ink">
            Agendamentos do período
          </h3>
          <p class="m-0 text-[12px] text-pz-muted">
            Os agendamentos do mês aberto no calendário. Busque por contato ou serviço.
          </p>
        </div>
        <div id="appointmentFiltersRoot" class="w-full sm:w-auto">
          <AppointmentFilters
            search={state.search}
            status={state.status}
            onSearch={actions.onSearch}
            onStatus={actions.onStatus}
          />
        </div>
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
            <AppointmentRows items={state.items} onDetails={actions.onDetails} />
          </tbody>
        </table>
      </div>
    </section>
  );
}
