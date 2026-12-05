import { formError } from '../form-ui';
import { refresh as refreshControls } from '../ui';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { Button, cx } from '../components';
import {
  type ProfessionalCard,
  ProfessionalCards,
  type ProfessionalCardsActions,
} from './professional-cards';
import { PROF_WEEKDAY_SHORT } from './agenda-state';

export type ProfessionalsScreenState = {
  loading: boolean;
  failed: boolean;
  status: string;
  items: ProfessionalCard[];
};

export type ProfessionalsScreenActions = ProfessionalCardsActions & {
  onCreate: (opener: HTMLButtonElement) => void;
  onRetry: () => void;
};

const primaryBtn =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-primary bg-pz-primary px-4 text-sm font-semibold text-pz-on-primary transition-colors hover:bg-pz-primary-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const secondaryBtn =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-4 text-sm font-medium text-pz-ink transition-colors hover:bg-pz-soft disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const iconBtn =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent text-pz-muted transition-colors hover:bg-pz-soft hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent';
const control =
  'h-11 w-full rounded-lg border border-pz-control bg-pz-panel px-3 text-[15px] text-pz-ink placeholder:text-pz-muted focus:border-pz-accent focus:outline-none focus:ring-[3px] focus:ring-pz-accent-soft disabled:cursor-not-allowed disabled:opacity-60';
const fieldCls = 'flex flex-col gap-1.5 text-sm font-medium text-pz-ink';

/** Tela de gestão dos profissionais cadastrados na Agenda. */
export function ProfessionalsScreen({
  state,
  actions,
}: {
  state: ProfessionalsScreenState;
  actions: ProfessionalsScreenActions;
}) {
  return (
    <>
      <a
        href="#agenda"
        class="inline-flex w-fit items-center gap-1.5 rounded-lg text-sm font-medium text-pz-muted hover:text-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
      >
        <svg
          class="h-4 w-4 rotate-90"
          data-icon="chevron"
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
        Voltar à Agenda
      </a>
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h2 id="professionalsListHeading" class="m-0 text-xl font-semibold text-pz-ink">
            Profissionais cadastrados
          </h2>
          <p class="m-0 text-[13px] text-pz-muted">
            Dias, horários e serviços de cada pessoa que atende pela Agenda.
          </p>
        </div>
        <button
          id="createProfessional"
          type="button"
          class={primaryBtn}
          disabled={state.loading}
          onClick={(event) => actions.onCreate(event.currentTarget)}
        >
          <svg
            class="h-4 w-4"
            data-icon="plus"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 5.5v13M5.5 12h13" />
          </svg>
          Cadastrar profissional
        </button>
      </div>
      <p
        id="professionalsStatus"
        class="m-0 text-sm text-pz-muted"
        role="status"
        hidden={!state.status}
      >
        {state.status}
      </p>
      <div id="retryProfessionals" hidden={!state.failed}>
        <Button id="btnRetryProfessionals" onClick={actions.onRetry}>
          Tentar novamente
        </Button>
      </div>
      <section
        id="professionalsList"
        class="grid grid-cols-1 gap-4 sm:grid-cols-2"
        aria-labelledby="professionalsListHeading"
      >
        <ProfessionalCards items={state.items} actions={actions} />
      </section>
    </>
  );
}

export type ProfessionalServiceOption = {
  id: string;
  name: string;
  selected: boolean;
};

export type ProfessionalModalInitial = {
  editing: boolean;
  name: string;
  croCrm: string;
  color: string;
  workingDays: number[];
  startHour: string;
  endHour: string;
  hasBreak: boolean;
  breakStart: string;
  breakEnd: string;
  services: ProfessionalServiceOption[];
};

export type ProfessionalModalState = {
  open: boolean;
  seq: number;
  saving: boolean;
  disabled: boolean;
  healthModule: boolean;
  color: string;
  hasBreak: boolean;
  initial: ProfessionalModalInitial;
};

export type ProfessionalFormValues = {
  form: HTMLFormElement;
  nameInput: HTMLInputElement;
  firstWorkDayInput: HTMLInputElement;
  startHourInput: HTMLInputElement;
  endHourInput: HTMLInputElement;
  breakStartInput: HTMLInputElement;
  breakEndInput: HTMLInputElement;
  name: string;
  croCrm: string;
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

const COLOR_SWATCHES = [
  { color: '#10b981', label: 'Verde' },
  { color: '#0ea5e9', label: 'Azul' },
  { color: '#8b5cf6', label: 'Roxo' },
  { color: '#f59e0b', label: 'Âmbar' },
  { color: '#ec4899', label: 'Rosa' },
  { color: '#14b8a6', label: 'Turquesa' },
] as const;

export const defaultProfessionalInitial: ProfessionalModalInitial = {
  editing: false,
  name: '',
  croCrm: '',
  color: '#10b981',
  workingDays: [1, 2, 3, 4, 5],
  startHour: '08:00',
  endHour: '18:00',
  hasBreak: false,
  breakStart: '',
  breakEnd: '',
  services: [],
};

function ProfessionalFields({
  initial,
  disabled,
  saving,
  healthModule,
  refs,
  color,
  onColor,
  hasBreak,
  onHasBreak,
  onClose,
}: {
  initial: ProfessionalModalInitial;
  disabled: boolean;
  saving: boolean;
  healthModule: boolean;
  refs: {
    name: { current: HTMLInputElement | null };
    cro: { current: HTMLInputElement | null };
    startHour: { current: HTMLInputElement | null };
    endHour: { current: HTMLInputElement | null };
    breakStart: { current: HTMLInputElement | null };
    breakEnd: { current: HTMLInputElement | null };
    helpBtn: { current: HTMLButtonElement | null };
    workDays: { current: (HTMLInputElement | null)[] };
    serviceInputs: { current: (HTMLInputElement | null)[] };
  };
  color: string;
  onColor: (color: string) => void;
  hasBreak: boolean;
  onHasBreak: (checked: boolean) => void;
  onClose: () => void;
}) {
  const daysSet = new Set(initial.workingDays);
  refs.workDays.current = [];
  refs.serviceInputs.current = [];

  return (
    <>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class={`${fieldCls} sm:col-span-2`}>
          <label for="profName">Nome *</label>
          <input
            ref={(el) => {
              refs.name.current = el;
            }}
            type="text"
            id="profName"
            required
            disabled={disabled}
            defaultValue={initial.name}
            data-required-message="Informe o nome do profissional."
            placeholder="Ex: Dra. Ana"
            class={`${control} max-w-md`}
          />
        </div>
        <div data-module="health" class={cx(fieldCls, !healthModule && 'hidden')}>
          <label for="profCro">CRO / CRM</label>
          <input
            ref={(el) => {
              refs.cro.current = el;
            }}
            type="text"
            id="profCro"
            disabled={disabled}
            defaultValue={initial.croCrm}
            placeholder="Ex: CRO-SP 123456"
            class={control}
          />
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 border-y border-pz-line py-3">
        <span id="profColorLabel" class="text-sm font-medium text-pz-ink">
          Cor na agenda
        </span>
        <fieldset
          class="m-0 flex items-center gap-3 border-0 px-1"
          id="profColorSwatches"
          aria-labelledby="profColorLabel"
        >
          {COLOR_SWATCHES.map((swatch) => (
            <button
              key={swatch.color}
              type="button"
              data-color={swatch.color}
              aria-label={swatch.label}
              title={swatch.label}
              aria-pressed={color === swatch.color ? 'true' : 'false'}
              onClick={() => onColor(swatch.color)}
              class="prof-color-btn h-6 w-6 rotate-45 rounded-[5px] border-2 border-pz-panel ring-1 ring-pz-control aria-pressed:ring-2 aria-pressed:ring-pz-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
              style={{ backgroundColor: swatch.color }}
            />
          ))}
        </fieldset>
        <input type="hidden" id="profColor" value={color} />
      </div>

      <div class="flex flex-col gap-2">
        <span id="profWorkingDaysLabel" class="text-sm font-medium text-pz-ink">
          Dias de atendimento *
        </span>
        <fieldset
          class="m-0 flex flex-wrap gap-1.5 border-0 p-0"
          aria-labelledby="profWorkingDaysLabel"
          data-pazo-field-group
        >
          {PROF_WEEKDAY_SHORT.map((label, day) => (
            <label
              key={day}
              class="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-pz-control bg-pz-panel px-2.5 text-[13px] font-medium text-pz-ink has-[:checked]:border-pz-primary has-[:checked]:bg-pz-primary has-[:checked]:text-pz-on-primary has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent"
            >
              <input
                ref={(el) => {
                  refs.workDays.current[day] = el;
                }}
                type="checkbox"
                id={day === 0 ? 'profFirstWorkDay' : undefined}
                name="profWorkDay"
                value={String(day)}
                disabled={disabled}
                defaultChecked={daysSet.has(day)}
                class="sr-only"
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
        <legend class="mb-2 p-0 text-sm font-medium text-pz-ink">Horário de atendimento</legend>
        <div class="grid max-w-xs grid-cols-2 gap-3">
          <div class={fieldCls}>
            <label for="profStartHour">Início *</label>
            <input
              ref={(el) => {
                refs.startHour.current = el;
              }}
              type="time"
              id="profStartHour"
              disabled={disabled}
              defaultValue={initial.startHour}
              required
            />
          </div>
          <div class={fieldCls}>
            <label for="profEndHour">Fim *</label>
            <input
              ref={(el) => {
                refs.endHour.current = el;
              }}
              type="time"
              id="profEndHour"
              disabled={disabled}
              defaultValue={initial.endHour}
              required
            />
          </div>
        </div>
        <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
          <input
            type="checkbox"
            id="profHasBreak"
            aria-controls="profBreakFields"
            disabled={disabled}
            checked={hasBreak}
            onChange={(event) => onHasBreak(event.currentTarget.checked)}
            class="h-4 w-4 rounded border-pz-control accent-pz-primary"
          />
          O profissional faz pausa para almoço?
        </label>
        <fieldset
          id="profBreakFields"
          class="m-0 border-0 p-0"
          hidden={!hasBreak}
          disabled={!hasBreak || disabled}
        >
          <div class="grid max-w-xs grid-cols-2 gap-3">
            <div class={fieldCls}>
              <label for="profBreakStart">Início do almoço *</label>
              <input
                ref={(el) => {
                  refs.breakStart.current = el;
                }}
                type="time"
                id="profBreakStart"
                defaultValue={initial.breakStart}
                required
                data-required-message="Informe o início do almoço."
              />
            </div>
            <div class={fieldCls}>
              <label for="profBreakEnd">Fim do almoço *</label>
              <input
                ref={(el) => {
                  refs.breakEnd.current = el;
                }}
                type="time"
                id="profBreakEnd"
                defaultValue={initial.breakEnd}
                required
                data-required-message="Informe o fim do almoço."
              />
            </div>
          </div>
        </fieldset>
      </fieldset>

      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-1.5">
          <p id="profServicesLabel" class="m-0 text-sm font-medium text-pz-ink">
            Serviços
          </p>
          <button
            ref={(el) => {
              refs.helpBtn.current = el;
            }}
            type="button"
            class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-pz-control text-[11px] font-semibold leading-none text-pz-muted hover:border-pz-accent hover:text-pz-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pz-accent"
            aria-label="Ajuda sobre serviços do profissional"
            data-pazo-help="Marque apenas os serviços que este profissional realiza. Deixe todos marcados se ele atende qualquer serviço do catálogo."
            data-pazo-help-hover
          >
            ?
          </button>
        </div>
        <fieldset
          id="profProceduresCheckboxes"
          aria-labelledby="profServicesLabel"
          class="custom-scroll m-0 grid max-h-40 grid-cols-1 gap-1 overflow-y-auto rounded-lg border border-pz-line p-2 sm:grid-cols-2"
        >
          {initial.services.length ? (
            initial.services.map((service, index) => (
              <label
                key={service.id}
                class="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-[13px] text-pz-ink hover:bg-pz-soft"
              >
                <input
                  ref={(el) => {
                    refs.serviceInputs.current[index] = el;
                  }}
                  type="checkbox"
                  name="profProcedureItem"
                  value={service.name}
                  data-service-id={service.id}
                  disabled={disabled}
                  defaultChecked={service.selected}
                  class="h-4 w-4 shrink-0 accent-pz-primary"
                />
                <span class="truncate">{service.name}</span>
              </label>
            ))
          ) : (
            <p class="col-span-full m-0 grid min-h-20 place-content-center p-3 text-center text-[13px] text-pz-muted">
              Não há serviços cadastrados. Cadastre um serviço para poder selecioná-lo.
            </p>
          )}
        </fieldset>
      </div>

      <div class="flex items-center justify-end gap-2 border-t border-pz-line pt-4">
        <button
          type="button"
          data-dismiss-professional
          disabled={saving}
          onClick={onClose}
          class={secondaryBtn}
        >
          Cancelar
        </button>
        <button
          type="submit"
          id="btnSaveProfessional"
          disabled={saving || disabled}
          class={primaryBtn}
        >
          {saving ? 'Salvando…' : 'Salvar profissional'}
        </button>
      </div>
    </>
  );
}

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
  const workDaysRef = useRef<(HTMLInputElement | null)[]>([]);
  const serviceInputsRef = useRef<(HTMLInputElement | null)[]>([]);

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
            {state.initial.editing ? 'Editar profissional' : 'Cadastrar profissional'}
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Fechar cadastro de profissional"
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
            if (
              !formRef.current ||
              !nameRef.current ||
              !startHourRef.current ||
              !endHourRef.current
            )
              return;
            const workingDays = workDaysRef.current
              .filter((cb): cb is HTMLInputElement => Boolean(cb?.checked))
              .map((cb) => Number.parseInt(cb.value, 10));
            const serviceInputs = serviceInputsRef.current.filter((cb): cb is HTMLInputElement =>
              Boolean(cb),
            );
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
              firstWorkDayInput: workDaysRef.current[0]!,
              startHourInput: startHourRef.current,
              endHourInput: endHourRef.current,
              breakStartInput: breakStartRef.current!,
              breakEndInput: breakEndRef.current!,
              name: nameRef.current.value.trim(),
              croCrm: (croRef.current?.value ?? '').trim(),
              color: state.color,
              workingDays,
              startHour: startHourRef.current.value,
              endHour: endHourRef.current.value,
              hasBreak: state.hasBreak,
              breakStart: state.hasBreak ? breakStartRef.current?.value || null : null,
              breakEnd: state.hasBreak ? breakEndRef.current?.value || null : null,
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
              refs={{
                name: nameRef,
                cro: croRef,
                startHour: startHourRef,
                endHour: endHourRef,
                breakStart: breakStartRef,
                breakEnd: breakEndRef,
                helpBtn: helpBtnRef,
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
