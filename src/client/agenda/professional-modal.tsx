import { useLayoutEffect, useRef } from 'preact/hooks';
import { cx } from '../components';
import { formError } from '../ui/form-ui';
import { refresh as refreshControls } from '../ui/ui';
import { iconBtn } from './agenda-styles';
import {
  defaultProfessionalInitial,
  type PersonRole,
  ProfessionalFields,
  type ProfessionalModalInitial,
  type ProfessionalServiceOption,
} from './professional-modal-fields';

export {
  defaultProfessionalInitial,
  type PersonRole,
  type ProfessionalModalInitial,
  type ProfessionalServiceOption,
};

export type ProfessionalModalState = {
  open: boolean;
  seq: number;
  saving: boolean;
  disabled: boolean;
  healthModule: boolean;
  showSchedule?: boolean;
  color: string;
  hasBreak: boolean;
  initial: ProfessionalModalInitial;
};

export type ProfessionalFormValues = {
  form: HTMLFormElement;
  nameInput: HTMLInputElement;
  firstWorkDayInput?: HTMLInputElement | null;
  startHourInput?: HTMLInputElement | null;
  endHourInput?: HTMLInputElement | null;
  breakStartInput?: HTMLInputElement | null;
  breakEndInput?: HTMLInputElement | null;
  name: string;
  croCrm: string;
  roles: PersonRole[];
  color: string;
  workingDays: number[];
  startHour: string;
  endHour: string;
  hasBreak: boolean;
  breakStart: string | null;
  breakEnd: string | null;
  serviceIds: string[];
  servicesChanged: boolean;
};

export type ProfessionalModalActions = {
  onClose: () => void;
  onColor: (color: string) => void;
  onHasBreak: (checked: boolean) => void;
  onSubmit: (values: ProfessionalFormValues) => void;
};

/** Janela modal de cadastro e edição de profissional, usada em Profissionais e Catálogo. */
export function ProfessionalModal({
  state,
  actions,
}: {
  state: ProfessionalModalState;
  actions: ProfessionalModalActions;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const croRef = useRef<HTMLInputElement | null>(null);
  const startHourRef = useRef<HTMLInputElement | null>(null);
  const endHourRef = useRef<HTMLInputElement | null>(null);
  const breakStartRef = useRef<HTMLInputElement | null>(null);
  const breakEndRef = useRef<HTMLInputElement | null>(null);
  const helpBtnRef = useRef<HTMLButtonElement | null>(null);
  const roleInputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const workDaysRef = useRef<(HTMLInputElement | null)[]>([]);
  const serviceInputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const showSchedule = state.showSchedule !== false;

  useLayoutEffect(() => {
    if (!state.open) return;
    if (formRef.current) formError(formRef.current);
    refreshControls();
    nameRef.current?.focus();
  }, [state.open, state.seq]);

  useLayoutEffect(() => {
    if (state.open) refreshControls();
  }, [state.hasBreak]);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!state.open) return;
    if (event.key === 'Escape') {
      if (helpBtnRef.current?.getAttribute('aria-expanded') === 'true') return;
      event.preventDefault();
      actions.onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls: HTMLElement[] = [];
    if (closeBtnRef.current) controls.push(closeBtnRef.current);
    for (const el of Array.from(formRef.current?.elements ?? [])) {
      if (el instanceof HTMLElement) controls.push(el);
    }
    const focusable = controls.filter(
      (controlEl) =>
        !(controlEl as HTMLButtonElement).disabled &&
        controlEl.getClientRects().length > 0 &&
        controlEl.tabIndex >= 0,
    );
    const first = focusable.at(0);
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  return (
    <div
      id="professionalsModal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="professionalsModalHeading"
      onKeyDown={handleKeyDown}
      class={cx(
        'fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs',
        !state.open && 'hidden',
      )}
    >
      <div class="pz-root font-pz text-pz-ink flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-pz-line bg-pz-panel shadow-xl">
        <div class="flex items-center justify-between gap-3 border-b border-pz-line px-5 py-4">
          <h3 id="professionalsModalHeading" class="m-0 text-base font-semibold text-pz-ink">
            {state.initial.editing ? 'Editar pessoa' : 'Adicionar pessoa'}
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Fechar cadastro de pessoa"
            data-dismiss-professional
            disabled={state.saving}
            onClick={actions.onClose}
            class={iconBtn}
          >
            <svg
              class="h-4 w-4"
              data-icon="close"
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
          id="professionalForm"
          class="custom-scroll flex flex-col gap-4 overflow-y-auto p-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!formRef.current || !nameRef.current) return;
            if (showSchedule && (!startHourRef.current || !endHourRef.current)) return;
            const roles = roleInputsRef.current
              .filter((cb): cb is HTMLInputElement => Boolean(cb?.checked))
              .map((cb) => cb.value)
              .filter((val): val is PersonRole => val === 'resource' || val === 'handoff');
            const workingDays = showSchedule
              ? workDaysRef.current
                  .filter((cb): cb is HTMLInputElement => Boolean(cb?.checked))
                  .map((cb) => Number.parseInt(cb.value, 10))
              : [];
            const serviceInputs = showSchedule
              ? serviceInputsRef.current.filter((cb): cb is HTMLInputElement => Boolean(cb))
              : [];
            const selectedIds = serviceInputs
              .filter((cb) => cb.checked)
              .map((cb) => cb.dataset.serviceId ?? '')
              .filter(Boolean);
            const servicesChanged = serviceInputs.some((cb, idx) => {
              const initialSelected = state.initial.services[idx]?.selected ?? false;
              return cb.checked !== initialSelected;
            });
            actions.onSubmit({
              form: formRef.current,
              nameInput: nameRef.current,
              firstWorkDayInput: workDaysRef.current[0],
              startHourInput: startHourRef.current,
              endHourInput: endHourRef.current,
              breakStartInput: breakStartRef.current,
              breakEndInput: breakEndRef.current,
              name: nameRef.current.value.trim(),
              croCrm: (croRef.current?.value ?? '').trim(),
              roles: roles.length ? roles : [showSchedule ? 'resource' : 'handoff'],
              color: state.color,
              workingDays,
              startHour: startHourRef.current?.value || '08:00',
              endHour: endHourRef.current?.value || '18:00',
              hasBreak: showSchedule && state.hasBreak,
              breakStart:
                showSchedule && state.hasBreak ? breakStartRef.current?.value || null : null,
              breakEnd: showSchedule && state.hasBreak ? breakEndRef.current?.value || null : null,
              serviceIds: selectedIds,
              servicesChanged,
            });
          }}
        >
          <div key={state.seq} class="contents">
            <ProfessionalFields
              initial={state.initial}
              disabled={state.disabled}
              saving={state.saving}
              healthModule={state.healthModule}
              showSchedule={showSchedule}
              refs={{
                name: nameRef,
                cro: croRef,
                startHour: startHourRef,
                endHour: endHourRef,
                breakStart: breakStartRef,
                breakEnd: breakEndRef,
                helpBtn: helpBtnRef,
                roleInputs: roleInputsRef,
                workDays: workDaysRef,
                serviceInputs: serviceInputsRef,
              }}
              color={state.color}
              onColor={actions.onColor}
              hasBreak={state.hasBreak}
              onHasBreak={actions.onHasBreak}
              onClose={actions.onClose}
            />
          </div>
        </form>
      </div>
    </div>
  );
}
