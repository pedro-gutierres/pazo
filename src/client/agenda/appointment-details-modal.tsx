import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ProfessionalRecord } from '../../shared/types';
import { cx } from '../components';
import { formError } from '../ui/form-ui';
import { type AgendaService, eligibleProfessionalsForService } from './agenda-state';
import {
  danger,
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

/** Resultados que só o "Para confirmar" registra; a janela de detalhes só os mostra. */
const settledStatusLabels: Record<string, string> = {
  completed: 'Concluído',
  no_show: 'Não compareceu',
};

export type AppointmentDetailsState = {
  /** Só acompanha: os campos ficam travados e os botões de mudar somem. */
  viewOnly?: boolean;
  open: boolean;
  saving: boolean;
  solo: boolean;
  appointmentId: number | null;
  contactName: string;
  contactPhone: string;
  serviceName: string;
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
              <div class="truncate text-sm font-semibold text-pz-ink" id="detContactName">
                {state.contactName}
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="truncate text-[12px] tabular-nums text-pz-muted" id="detContactPhone">
                  {state.contactPhone}
                </span>
                <button
                  id="detBtnOpenChat"
                  type="button"
                  hidden={state.viewOnly}
                  onClick={actions.onOpenChat}
                  class={cx(
                    state.viewOnly && 'hidden',
                    'inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-[12px] font-semibold text-pz-ink hover:bg-pz-panel focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent',
                  )}
                >
                  Conversar
                </button>
              </div>
            </div>

            <div class="flex min-w-0 flex-col gap-1 rounded-lg border border-pz-line bg-pz-soft p-3">
              <span class="text-[12px] font-medium text-pz-muted">Serviço e duração</span>
              <div class="truncate text-sm font-semibold text-pz-ink" id="detService">
                {state.serviceName}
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
                  disabled={state.viewOnly}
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
                  disabled={state.viewOnly || Boolean(settled)}
                  aria-describedby={settled ? 'detStatusSettled' : undefined}
                  onChange={(event) => actions.onChange({ status: event.currentTarget.value })}
                >
                  {settled ? (
                    <option value={state.status}>{settled}</option>
                  ) : (
                    <>
                      <option value="scheduled">Agendado</option>
                      <option value="confirmed">Confirmado</option>
                      <option value="canceled">Cancelado</option>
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
                readOnly={state.viewOnly}
                rows={5}
                value={state.notes}
                onInput={(event) => actions.onChange({ notes: event.currentTarget.value })}
                placeholder={
                  state.viewOnly
                    ? 'Sem anotações.'
                    : 'Registre aqui observações do atendimento, preferências de horário ou materiais necessários...'
                }
                class={`${textarea} resize-y`}
              />
            </div>
          </div>

          <div class={`${dialogFoot} justify-between`}>
            <button
              id="btnDeleteAppointmentDetails"
              type="button"
              hidden={state.viewOnly}
              class={cx(danger, state.viewOnly && 'hidden')}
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
                hidden={state.viewOnly}
                disabled={state.saving}
                class={cx(primary, state.viewOnly && 'hidden')}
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
