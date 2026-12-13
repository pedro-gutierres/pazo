import type { JSX } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ProfessionalRecord } from '../../shared/types';
import { cx } from '../components';
import { formError } from '../ui/form-ui';
import {
  type AgendaService,
  eligibleProfessionalsForService,
  getServiceDuration,
  parseDurationMinutes,
} from './agenda-state';
import {
  control,
  dialogBody,
  dialogCard,
  dialogFoot,
  dialogHead,
  fieldCls,
  iconBtn,
  primary,
  secondary,
  textarea,
} from './agenda-styles';

export type SlotCheckState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available' }
  | {
      state: 'conflict';
      reason?: string;
      contactName?: string;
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
  contactName: string;
  contactPhone: string;
  senders?: { id: number; label: string }[];
  channelAccountId?: number;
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
                Já existe agendamento para <strong>{check.contactName}</strong> das{' '}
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
            <label for="appContactName">Nome do contato</label>
            <input
              ref={nameRef}
              type="text"
              id="appContactName"
              required
              value={state.contactName}
              onInput={(event) => actions.onChange({ contactName: event.currentTarget.value })}
              placeholder="Ex: Mariana Silveira"
              class={control}
            />
          </div>
          <div class={fieldCls} hidden={state.fromInstagram}>
            <label for="appContactPhone">WhatsApp</label>
            <input
              ref={phoneRef}
              type="text"
              id="appContactPhone"
              required={!state.fromInstagram}
              value={state.contactPhone}
              onInput={(event) => actions.onChange({ contactPhone: event.currentTarget.value })}
              placeholder="Ex: 5511988881234"
              inputMode="tel"
              class={`${control} max-w-[16rem]`}
            />
          </div>
          {state.senders && state.senders.length > 1 && (
            <div class={fieldCls}>
              <label for="appSender">Qual WhatsApp vai enviar os lembretes?</label>
              <select
                id="appSender"
                class={control}
                required
                value={String(state.channelAccountId ?? '')}
                onChange={(e) =>
                  actions.onChange({ channelAccountId: Number(e.currentTarget.value) || undefined })
                }
              >
                <option value="">Escolha um número</option>
                {state.senders.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div class={fieldCls}>
            <label for="appService">Serviço</label>
            <select
              ref={serviceRef}
              id="appService"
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
                  href="#servicos"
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
              <option value="scheduled">Agendado</option>
              <option value="confirmed">Confirmado</option>
            </select>
          </div>
          <div class={fieldCls}>
            <label for="appNotes">Observações e preferências</label>
            <textarea
              id="appNotes"
              rows={4}
              value={state.notes}
              onInput={(event) => actions.onChange({ notes: event.currentTarget.value })}
              placeholder="Ex: preferência por horário matutino, observações ou detalhes importantes..."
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
