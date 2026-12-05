import { formError } from '../form-ui';
import type { JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ProfessionalRecord } from '../../shared/types';
import { cx } from '../components';
import {
  type AgendaService,
  eligibleProfessionalsForService,
  getServiceDuration,
  parseDurationMinutes,
} from './agenda-state';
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

const panel = 'rounded-xl border border-pz-line bg-pz-panel';
const secondary =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-4 text-sm font-medium text-pz-ink transition-colors hover:bg-pz-soft disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const primary =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary transition-colors hover:bg-pz-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const danger =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-3 text-sm font-medium text-pz-danger transition-colors hover:bg-pz-danger-soft disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const iconBtn =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-pz-muted transition-colors hover:bg-pz-soft hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const fieldCls = 'flex flex-col gap-1.5 text-sm font-medium text-pz-ink';
const control =
  'h-11 w-full rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:cursor-not-allowed disabled:opacity-60';
const textarea =
  'w-full rounded-lg border border-pz-control bg-pz-panel px-3 py-2.5 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:cursor-not-allowed disabled:opacity-60';
const dialogCard =
  'pz-root font-pz text-pz-ink flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-pz-line bg-pz-panel shadow-xl';
const dialogHead = 'flex items-center justify-between gap-3 border-b border-pz-line px-5 py-4';
const dialogBody = 'custom-scroll flex flex-col gap-4 overflow-y-auto p-5';
const dialogFoot = 'flex items-center justify-end gap-2 border-t border-pz-line pt-4';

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

export type SlotCheckState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available' }
  | {
      state: 'conflict';
      reason?: string;
      patientName?: string;
      startStr?: string;
      endStr?: string;
    }
  | { state: 'error'; message: string };

export type NewAppointmentModalState = {
  open: boolean;
  seq: number;
  saving: boolean;
  fromInstagram: boolean;
  canManage: boolean;
  solo: boolean;
  patientName: string;
  patientPhone: string;
  serviceId: string;
  professionalId: string;
  date: string;
  hour: string;
  minute: string;
  status: string;
  notes: string;
  services: AgendaService[];
  professionals: ProfessionalRecord[];
  slotCheck: SlotCheckState;
};

export type NewAppointmentSubmitPayload = {
  form: HTMLFormElement;
  nameInput: HTMLInputElement;
  phoneInput: HTMLInputElement;
  serviceSelect: HTMLSelectElement;
  professionalSelect: HTMLSelectElement;
  dateInput: HTMLInputElement;
};

export type NewAppointmentModalActions = {
  onClose: () => void;
  onChange: (patch: Partial<NewAppointmentModalState>) => void;
  onServiceChange: (serviceId: string) => void;
  onSubmit: (payload: NewAppointmentSubmitPayload) => void;
};

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
const MINUTES = ['00', '10', '20', '30', '40', '50'];

const slotFeedbackCls = {
  neutral: 'rounded-lg border border-pz-line bg-pz-soft p-3 text-[13px] text-pz-muted',
  conflict: 'rounded-lg border border-pz-danger bg-pz-danger-soft p-3 text-[13px] text-pz-danger',
};

export function AppointmentModal({
  state,
  actions,
}: {
  state: NewAppointmentModalState;
  actions: NewAppointmentModalActions;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const serviceRef = useRef<HTMLSelectElement>(null);
  const profRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (state.open && !dialog.open) {
      if (formRef.current) formError(formRef.current);
      dialog.showModal();
    } else if (!state.open && dialog.open) {
      dialog.close();
    }
  }, [state.open, state.seq]);

  const eligible = eligibleProfessionalsForService(
    state.serviceId,
    '',
    state.professionals,
    state.services,
  );
  const durStr = getServiceDuration(state.serviceId, state.services);
  const profId = state.professionalId ? Number(state.professionalId) : null;
  let slotTone: keyof typeof slotFeedbackCls = 'neutral';
  let slotBlocked = false;
  let slotContent: JSX.Element | string = '';

  if (!durStr || !profId) {
    slotBlocked = true;
    slotContent = !durStr ? 'Selecione um serviço.' : 'Selecione um profissional habilitado.';
  } else {
    const durMin = parseDurationMinutes(durStr);
    const startMin = Number.parseInt(state.hour, 10) * 60 + Number.parseInt(state.minute, 10);
    const endMin = startMin + durMin;
    const fmt = (total: number) =>
      `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    const timeSlotText = `${fmt(startMin)} às ${fmt(endMin)} (${durMin} min)`;
    if (!state.date) {
      slotContent = (
        <span>
          Duração prevista: <strong class="font-semibold text-pz-ink">{timeSlotText}</strong>.
          Selecione uma data para verificar conflitos.
        </span>
      );
    } else if (state.slotCheck.state === 'conflict') {
      const check = state.slotCheck;
      slotTone = 'conflict';
      slotBlocked = true;
      slotContent = (
        <div class="flex items-start gap-2">
          <span
            aria-hidden="true"
            class="mt-1.5 h-1.5 w-1.5 shrink-0 rotate-45 rounded-[1px] bg-current"
          />
          <div>
            <span class="block font-semibold">Horário indisponível</span>
            {check.reason ? (
              <span>{check.reason}</span>
            ) : (
              <span>
                Já existe consulta para <strong>{check.patientName}</strong> agendada das{' '}
                <strong>
                  {check.startStr} às {check.endStr}
                </strong>
                . Escolha outro horário, profissional ou data.
              </span>
            )}
          </div>
        </div>
      );
    } else if (state.slotCheck.state === 'available') {
      slotContent = (
        <div class="flex items-center justify-between gap-2">
          <span>
            Duração prevista: <strong class="font-semibold text-pz-ink">{timeSlotText}</strong>
          </span>
          <span class="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded bg-pz-success-soft px-2 text-xs font-medium text-pz-success">
            <span aria-hidden="true" class="h-1.5 w-1.5 rotate-45 rounded-[1px] bg-current" />
            Disponível
          </span>
        </div>
      );
    } else if (state.slotCheck.state === 'checking') {
      slotBlocked = true;
      slotContent = (
        <div class="flex items-center justify-between gap-2">
          <span>
            Duração prevista: <strong class="font-semibold text-pz-ink">{timeSlotText}</strong>
          </span>
          <span class="shrink-0 text-xs text-pz-muted">Verificando...</span>
        </div>
      );
    } else if (state.slotCheck.state === 'error') {
      slotContent = (
        <span>
          Duração prevista: <strong class="font-semibold text-pz-ink">{timeSlotText}</strong>.{' '}
          {state.slotCheck.message}
        </span>
      );
    } else {
      slotContent = (
        <span>
          Duração prevista: <strong class="font-semibold text-pz-ink">{timeSlotText}</strong>.
        </span>
      );
    }
  }

  return (
    <dialog
      ref={dialogRef}
      id="appointmentModal"
      aria-labelledby="appointmentModalTitle"
      class="pz-native-modal"
      onCancel={(event) => {
        event.preventDefault();
        actions.onClose();
      }}
    >
      <div class={`${dialogCard} max-w-md`}>
        <div class={dialogHead}>
          <h3 id="appointmentModalTitle" class="m-0 text-base font-semibold text-pz-ink">
            Registrar agendamento
          </h3>
          <button
            type="button"
            data-close-appointment-modal
            aria-label="Fechar modal de agendamento"
            class={iconBtn}
            onClick={actions.onClose}
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </button>
        </div>

        <form
          ref={formRef}
          id="appointmentForm"
          class={dialogBody}
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !formRef.current ||
              !nameRef.current ||
              !phoneRef.current ||
              !serviceRef.current ||
              !profRef.current ||
              !dateRef.current
            )
              return;
            actions.onSubmit({
              form: formRef.current,
              nameInput: nameRef.current,
              phoneInput: phoneRef.current,
              serviceSelect: serviceRef.current,
              professionalSelect: profRef.current,
              dateInput: dateRef.current,
            });
          }}
        >
          <div class={fieldCls}>
            <label for="appPatientName">Nome do contato</label>
            <input
              ref={nameRef}
              type="text"
              id="appPatientName"
              required
              value={state.patientName}
              onInput={(event) => actions.onChange({ patientName: event.currentTarget.value })}
              placeholder="Ex: Mariana Silveira"
              class={control}
            />
          </div>
          <div class={fieldCls} hidden={state.fromInstagram}>
            <label for="appPatientPhone">WhatsApp</label>
            <input
              ref={phoneRef}
              type="text"
              id="appPatientPhone"
              required={!state.fromInstagram}
              value={state.patientPhone}
              onInput={(event) => actions.onChange({ patientPhone: event.currentTarget.value })}
              placeholder="Ex: 5511988881234"
              inputMode="tel"
              class={`${control} max-w-[16rem]`}
            />
          </div>
          <div class={fieldCls}>
            <label for="appProcedure">Serviço</label>
            <select
              ref={serviceRef}
              id="appProcedure"
              required
              value={state.serviceId}
              onChange={(event) => actions.onServiceChange(event.currentTarget.value)}
            >
              <option value="">Selecione o serviço</option>
              {state.services.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <p
              id="appointmentServicesEmpty"
              class="m-0 text-[13px] text-pz-muted"
              hidden={state.services.length > 0}
            >
              <span id="appointmentServicesManager" hidden={!state.canManage}>
                Cadastre um serviço com duração em{' '}
                <a
                  href="#catalogo/servicos"
                  data-close-appointment-modal
                  class="font-medium text-pz-ink underline underline-offset-2"
                >
                  Serviços
                </a>
                .
              </span>
              <span id="appointmentServicesMember" hidden={state.canManage}>
                Peça à administração do negócio para cadastrar um serviço com duração.
              </span>
            </p>
          </div>

          <div
            id="appProfessionalField"
            data-team-only
            hidden={state.solo}
            class={cx(fieldCls, state.solo && 'hidden')}
          >
            <label for="appProfessional">Profissional</label>
            <select
              ref={profRef}
              id="appProfessional"
              required
              value={state.professionalId}
              onChange={(event) => actions.onChange({ professionalId: event.currentTarget.value })}
            >
              <option value="">
                {state.serviceId && !eligible.length
                  ? 'Nenhum profissional habilitado'
                  : 'Selecione o profissional'}
              </option>
              {eligible.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name}
                  {Number(p.active) === 1 ? '' : ' (Pausado)'}
                </option>
              ))}
            </select>
          </div>

          <div class="flex flex-col gap-2">
            <div class="grid grid-cols-2 gap-3">
              <label class={`${fieldCls} col-span-2`} for="appDate">
                Dia do atendimento
                <input
                  ref={dateRef}
                  type="date"
                  id="appDate"
                  required
                  value={state.date}
                  onChange={(event) => actions.onChange({ date: event.currentTarget.value })}
                />
              </label>
              <label class={fieldCls} for="appHourSelect">
                Hora
                <select
                  id="appHourSelect"
                  value={state.hour}
                  onChange={(event) => actions.onChange({ hour: event.currentTarget.value })}
                >
                  {HOURS.map((hh) => (
                    <option key={hh} value={hh}>
                      {hh}:00h
                    </option>
                  ))}
                </select>
              </label>
              <label class={fieldCls} for="appMinuteSelect">
                Minutos
                <select
                  id="appMinuteSelect"
                  value={state.minute}
                  onChange={(event) => actions.onChange({ minute: event.currentTarget.value })}
                >
                  {MINUTES.map((mm) => (
                    <option key={mm} value={mm}>
                      {mm}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div id="appTimeSlotFeedback" class={slotFeedbackCls[slotTone]}>
              {slotContent}
            </div>
          </div>

          <div class={fieldCls}>
            <label for="appStatus">Situação</label>
            <select
              id="appStatus"
              value={state.status}
              onChange={(event) => actions.onChange({ status: event.currentTarget.value })}
            >
              <option value="agendado">Agendado</option>
              <option value="confirmado">Confirmado</option>
              <option value="concluido">Concluído</option>
              <option value="cancelado">Cancelado</option>
            </select>
          </div>
          <div class={fieldCls}>
            <label for="appNotes">Observações e preferências</label>
            <textarea
              id="appNotes"
              rows={4}
              value={state.notes}
              onInput={(event) => actions.onChange({ notes: event.currentTarget.value })}
              placeholder="Ex: preferência por horário matutino, observações ou regras específicas..."
              class={`${textarea} resize-none`}
            />
          </div>

          <div class={dialogFoot}>
            <button
              type="button"
              data-close-appointment-modal
              class={secondary}
              onClick={actions.onClose}
            >
              Cancelar
            </button>
            <button
              type="submit"
              id="btnSaveAppointmentModal"
              disabled={state.saving || slotBlocked}
              class={primary}
            >
              {state.saving ? 'Salvando...' : 'Salvar agendamento'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

/** Resultados que só o "Para confirmar" registra; a janela de detalhes só os mostra. */
const settledStatusLabels: Record<string, string> = {
  concluido: 'Concluído',
  nao_compareceu: 'Não compareceu',
};

export type AppointmentDetailsState = {
  open: boolean;
  saving: boolean;
  solo: boolean;
  appointmentId: number | null;
  patientName: string;
  patientPhone: string;
  procedure: string;
  duration: string;
  scheduledAt: string;
  confirmed: boolean;
  confirmedByAi: boolean;
  serviceId: string;
  professionalId: string;
  status: string;
  notes: string;
  professionals: ProfessionalRecord[];
  services: AgendaService[];
};

export type AppointmentDetailsActions = {
  onClose: () => void;
  onChange: (patch: Partial<AppointmentDetailsState>) => void;
  onOpenChat: () => void;
  onSave: (container: HTMLElement | null) => void;
  onDelete: (container: HTMLElement | null) => void;
};

export function AppointmentDetailsModal({
  state,
  actions,
}: {
  state: AppointmentDetailsState;
  actions: AppointmentDetailsActions;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (state.open && !dialog.open) {
      if (contentRef.current) formError(contentRef.current);
      dialog.showModal();
    } else if (!state.open && dialog.open) {
      dialog.close();
    }
  }, [state.open, state.appointmentId]);

  const eligible = eligibleProfessionalsForService(
    state.serviceId,
    state.professionalId,
    state.professionals,
    state.services,
  );
  const settled = settledStatusLabels[state.status];

  return (
    <dialog
      ref={dialogRef}
      id="appointmentDetailsModal"
      aria-labelledby="appointmentDetailsTitle"
      class="pz-native-modal"
      onCancel={(event) => {
        event.preventDefault();
        actions.onClose();
      }}
    >
      <div ref={contentRef} id="appointmentDetailsModalContent" class={`${dialogCard} max-w-lg`}>
        <div class={dialogHead}>
          <h3 id="appointmentDetailsTitle" class="m-0 text-base font-semibold text-pz-ink">
            Informações do atendimento
          </h3>
          <button
            type="button"
            data-close-appointment-details
            aria-label="Fechar detalhes do atendimento"
            class={iconBtn}
            onClick={actions.onClose}
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </button>
        </div>

        <div class={dialogBody}>
          <input type="hidden" id="detAppId" value={state.appointmentId ?? ''} />

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="flex min-w-0 flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3">
              <span class="text-[12px] font-medium text-pz-muted">Contato</span>
              <div class="truncate text-sm font-semibold text-pz-ink" id="detPatientName">
                {state.patientName}
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-[12px] tabular-nums text-pz-muted" id="detPatientPhone">
                  {state.patientPhone}
                </span>
                <button
                  id="detBtnOpenChat"
                  type="button"
                  onClick={actions.onOpenChat}
                  class="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] font-semibold text-pz-ink hover:bg-pz-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
                >
                  Conversar
                </button>
              </div>
            </div>

            <div class="flex min-w-0 flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3">
              <span class="text-[12px] font-medium text-pz-muted">Serviço e duração</span>
              <div class="truncate text-sm font-semibold text-pz-ink" id="detProcedure">
                {state.procedure}
              </div>
              <span id="detDuration" class="text-[12px] text-pz-muted">
                {state.duration}
              </span>
            </div>

            <div class="flex flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3 sm:col-span-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[12px] font-medium text-pz-muted">Data e horário agendado</span>
                <span id="detConfirmationBadge">
                  {state.confirmed && (
                    <span class="inline-flex h-[22px] items-center gap-1.5 rounded bg-pz-success-soft px-2 text-xs font-medium text-pz-success">
                      <span
                        aria-hidden="true"
                        class="h-1.5 w-1.5 rotate-45 rounded-[1px] bg-current"
                      />
                      Confirmado {state.confirmedByAi ? 'pela IA' : ''}
                    </span>
                  )}
                </span>
              </div>
              <div class="flex items-center gap-2 text-sm font-semibold text-pz-ink">
                <span id="detScheduledAt" class="tabular-nums">
                  {state.scheduledAt}
                </span>
              </div>
            </div>
          </div>

          <div class="flex flex-col gap-3">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div
                id="detProfessionalField"
                data-team-only
                hidden={state.solo}
                class={cx(fieldCls, state.solo && 'hidden')}
              >
                <label for="detProfessional">Profissional responsável</label>
                <select
                  id="detProfessional"
                  value={state.professionalId}
                  onChange={(event) =>
                    actions.onChange({ professionalId: event.currentTarget.value })
                  }
                >
                  <option value="">Selecione o profissional</option>
                  {eligible.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                      {Number(p.active) === 1 ? '' : ' (Pausado)'}
                    </option>
                  ))}
                </select>
              </div>
              <div class={fieldCls}>
                <label for="detStatus">Situação do agendamento</label>
                <select
                  id="detStatus"
                  value={state.status}
                  disabled={Boolean(settled)}
                  aria-describedby={settled ? 'detStatusSettled' : undefined}
                  onChange={(event) => actions.onChange({ status: event.currentTarget.value })}
                >
                  {settled ? (
                    <option value={state.status}>{settled}</option>
                  ) : (
                    <>
                      <option value="agendado">Agendado</option>
                      <option value="confirmado">Confirmado</option>
                      <option value="cancelado">Cancelado</option>
                    </>
                  )}
                </select>
                {settled ? (
                  <p id="detStatusSettled" class="m-0 text-[12px] font-normal text-pz-muted">
                    Resultado registrado em Para confirmar. A situação não muda mais por aqui.
                  </p>
                ) : null}
              </div>
            </div>

            <div class={fieldCls}>
              <label for="detNotes">Observações, histórico e anotações</label>
              <textarea
                id="detNotes"
                rows={5}
                value={state.notes}
                onInput={(event) => actions.onChange({ notes: event.currentTarget.value })}
                placeholder="Registre aqui observações do atendimento, preferências de horário ou materiais necessários..."
                class={`${textarea} resize-y`}
              />
            </div>
          </div>

          <div class={`${dialogFoot} justify-between`}>
            <button
              id="btnDeleteAppointmentDetails"
              type="button"
              class={danger}
              onClick={() => actions.onDelete(contentRef.current)}
            >
              <span>Excluir</span>
            </button>
            <div class="flex items-center gap-2">
              <button
                type="button"
                data-close-appointment-details
                class={secondary}
                onClick={actions.onClose}
              >
                Fechar
              </button>
              <button
                type="button"
                id="btnSaveAppointmentDetails"
                disabled={state.saving}
                class={primary}
                onClick={() => actions.onSave(contentRef.current)}
              >
                <span>{state.saving ? 'Salvando...' : 'Salvar alterações'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
