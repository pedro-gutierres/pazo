import { cx } from '../components';
import { PROF_WEEKDAY_SHORT } from './agenda-state';
import { control, fieldCls, primary, secondary } from './agenda-styles';

export type ProfessionalServiceOption = {
  id: string;
  name: string;
  selected: boolean;
};

export type PersonRole = 'resource' | 'handoff';

export type ProfessionalModalInitial = {
  editing: boolean;
  name: string;
  croCrm: string;
  roles: PersonRole[];
  color: string;
  workingDays: number[];
  startHour: string;
  endHour: string;
  hasBreak: boolean;
  breakStart: string;
  breakEnd: string;
  services: ProfessionalServiceOption[];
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
  roles: ['resource', 'handoff'],
  color: '#10b981',
  workingDays: [1, 2, 3, 4, 5],
  startHour: '08:00',
  endHour: '18:00',
  hasBreak: false,
  breakStart: '',
  breakEnd: '',
  services: [],
};

export type ProfessionalFieldRefs = {
  name: { current: HTMLInputElement | null };
  cro: { current: HTMLInputElement | null };
  startHour: { current: HTMLInputElement | null };
  endHour: { current: HTMLInputElement | null };
  breakStart: { current: HTMLInputElement | null };
  breakEnd: { current: HTMLInputElement | null };
  helpBtn: { current: HTMLButtonElement | null };
  roleInputs: { current: (HTMLInputElement | null)[] };
  workDays: { current: (HTMLInputElement | null)[] };
  serviceInputs: { current: (HTMLInputElement | null)[] };
};

export function ProfessionalFields({
  initial,
  disabled,
  saving,
  healthModule,
  showSchedule = true,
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
  showSchedule?: boolean;
  refs: ProfessionalFieldRefs;
  color: string;
  onColor: (color: string) => void;
  hasBreak: boolean;
  onHasBreak: (checked: boolean) => void;
  onClose: () => void;
}) {
  const daysSet = new Set(initial.workingDays);
  const rolesSet = new Set(initial.roles);
  refs.roleInputs.current = [];
  refs.workDays.current = [];
  refs.serviceInputs.current = [];
  const roleOptions: readonly { id: PersonRole; label: string }[] = showSchedule
    ? [
        { id: 'resource', label: 'Atende clientes (tem agenda)' },
        { id: 'handoff', label: 'Recebe conversas da IA' },
      ]
    : [{ id: 'handoff', label: 'Recebe conversas da IA' }];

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
            data-required-message="Informe o nome da pessoa."
            placeholder={showSchedule ? 'Ex: Dra. Ana' : 'Ex: Carla Souza'}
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

      <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
        <legend class="mb-1 p-0 text-sm font-medium text-pz-ink">Papéis na equipe</legend>
        <div class="flex flex-wrap gap-3">
          {roleOptions.map((role, index) => (
            <label
              key={role.id}
              class="inline-flex cursor-pointer items-center gap-2 text-sm text-pz-ink"
            >
              <input
                ref={(el) => {
                  refs.roleInputs.current[index] = el;
                }}
                type="checkbox"
                name="profRole"
                value={role.id}
                disabled={disabled}
                defaultChecked={rolesSet.has(role.id) || roleOptions.length === 1}
                class="h-4 w-4 rounded border-pz-control accent-pz-primary"
              />
              <span>{role.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {showSchedule && (
        <>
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
              id="profServicesCheckboxes"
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
                      name="profServiceItem"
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
        </>
      )}

      <div class="flex items-center justify-end gap-2 border-t border-pz-line pt-4">
        <button
          type="button"
          data-dismiss-professional
          disabled={saving}
          onClick={onClose}
          class={secondary}
        >
          Cancelar
        </button>
        <button
          type="submit"
          id="btnSaveProfessional"
          disabled={saving || disabled}
          class={primary}
        >
          {saving ? 'Salvando…' : 'Salvar pessoa'}
        </button>
      </div>
    </>
  );
}
