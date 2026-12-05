import type { ComponentChildren } from 'preact';
import {
  type BusinessOffering,
  type InPersonLocation,
  type ProductDelivery,
  type ScheduleDay,
  businessHasAddress,
  businessOfferingLabels,
  businessOfferings,
  businessTextLimits,
  offers,
  offersShipping,
  scheduleMinutes,
  weekdayNames,
} from '../../account/business-profile-contract';
import {
  Button,
  controlClass,
  cx,
  FieldShell,
  HelpButton,
  PanelSection,
  SelectControl,
  type SelectOption,
} from '../components';
import { BoxIcon, DownloadIcon, MapPinIcon, VideoIcon } from '../components/icons';
import {
  type BusinessDraft,
  type BusinessMeta,
  brazilStates,
  councilTypes,
  delayOptions,
  draftIsHealth,
  draftMissing,
  draftOffersServices,
  draftProfile,
  draftRecommended,
  insuranceOptions,
  joinPt,
  parkingOptions,
  scheduleOrder,
  soloBlocker,
} from './business-draft';

export type BusinessScreenState = {
  draft: BusinessDraft;
  meta: BusinessMeta;
  /** Há alterações na tela que ainda não foram salvas. */
  dirty: boolean;
  saving: boolean;
  error: string;
};

export type BusinessScreenActions = {
  onChange: (patch: Partial<BusinessDraft>) => void;
  onSave: (focusField?: (id: string) => void) => void;
};

const HEALTH_HELP =
  'Consultórios, clínicas, psicologia, odontologia, estética clínica e afins. Com a saúde marcada, a IA evita diagnósticos e prescrições e você informa o registro profissional e os convênios.';
const IDENTITY_HELP =
  'Define como a IA se refere a você nas conversas: por exemplo, "Dra. Ana" (marca pessoal) ou "Estúdio Bela Forma" (marca comercial).';
const PANEL_NAME_HELP =
  'Como este negócio aparece no seletor de negócios e na Visão geral. Só você e sua equipe veem esse nome.';

const offeringIcons: Record<BusinessOffering, typeof MapPinIcon> = {
  in_person_services: MapPinIcon,
  online_services: VideoIcon,
  physical_products: BoxIcon,
  digital_products: DownloadIcon,
};

/** Exemplo da frase sobre o negócio, conforme o primeiro tipo de oferta marcado. */
const descriptionExamples: Record<BusinessOffering, string> = {
  in_person_services: 'Ex.: Estúdio de pilates em Curitiba focado em reabilitação e pós-parto.',
  online_services: 'Ex.: Psicóloga clínica com atendimento online para adultos com ansiedade.',
  physical_products:
    'Ex.: Loja de cosméticos naturais feitos à mão, com entrega em Belo Horizonte.',
  digital_products: 'Ex.: Cursos online de confeitaria para quem quer vender doces em casa.',
};

const choiceClass = cx(
  'inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border border-pz-control bg-pz-panel px-3.5 py-2 text-sm text-pz-ink hover:bg-pz-soft',
  'has-[:checked]:border-pz-primary has-[:checked]:ring-1 has-[:checked]:ring-pz-primary',
  'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent',
);
const markClass = 'h-4 w-4 shrink-0 accent-[var(--pz-primary)]';
const notice =
  'm-0 rounded-lg bg-pz-attention-soft p-3 text-[13px] leading-relaxed text-pz-attention';

/** Pergunta com opções: o `fieldset` leva o `id` usado pelos atalhos que levam até ela. */
function Question({
  id,
  title,
  help,
  hint,
  divided = true,
  children,
}: {
  id: string;
  title: string;
  help?: string;
  hint?: string;
  divided?: boolean;
  children: ComponentChildren;
}) {
  return (
    <fieldset
      id={id}
      class={cx(
        'm-0 flex min-w-0 flex-col gap-3 border-0 p-0',
        divided && 'border-t border-pz-line pt-5',
      )}
      aria-describedby={hint ? `${id}-hint` : undefined}
    >
      <legend class="float-left flex w-full items-center gap-1.5 p-0 text-sm font-semibold text-pz-ink">
        <span>{title}</span>
        {help && <HelpButton title={title} text={help} />}
      </legend>
      {hint && (
        <p id={`${id}-hint`} class="m-0 -mt-1 text-[13px] text-pz-muted">
          {hint}
        </p>
      )}
      {children}
    </fieldset>
  );
}

function Choices<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T | '';
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div class="flex flex-wrap gap-2">
      {options.map((option) => (
        <label key={option.value} class={choiceClass}>
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            class={markClass}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

function Checks<T extends string>({
  name,
  values,
  options,
  onChange,
}: {
  name: string;
  values: T[];
  options: { value: T; label: string }[];
  onChange: (values: T[]) => void;
}) {
  return (
    <div class="flex flex-wrap gap-2">
      {options.map((option) => (
        <label key={option.value} class={choiceClass}>
          <input
            type="checkbox"
            name={name}
            value={option.value}
            checked={values.includes(option.value)}
            onChange={(event) =>
              onChange(
                event.currentTarget.checked
                  ? [...values, option.value]
                  : values.filter((item) => item !== option.value),
              )
            }
            class={markClass}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

function OfferingCards({
  value,
  onChange,
}: {
  value: BusinessOffering[];
  onChange: (value: BusinessOffering[]) => void;
}) {
  return (
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {businessOfferings.map((offering) => {
        const Icon = offeringIcons[offering];
        const { title, hint } = businessOfferingLabels[offering];
        const checked = value.includes(offering);
        return (
          <label
            key={offering}
            data-offering={offering}
            class={cx(
              'flex cursor-pointer items-center gap-3 rounded-xl border bg-pz-panel p-4 transition-colors hover:bg-pz-soft',
              'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-pz-accent',
              checked ? 'border-pz-primary ring-1 ring-pz-primary' : 'border-pz-control',
            )}
          >
            <span
              class={cx(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors',
                checked ? 'bg-pz-primary text-pz-on-primary' : 'bg-pz-soft text-pz-ink',
              )}
            >
              <Icon size={20} />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <strong class="text-sm font-semibold text-pz-ink">{title}</strong>
              <span class="text-[13px] text-pz-muted">{hint}</span>
            </span>
            <input
              type="checkbox"
              name="offerings"
              value={offering}
              checked={checked}
              onChange={(event) =>
                onChange(
                  event.currentTarget.checked
                    ? businessOfferings.filter((item) => item === offering || value.includes(item))
                    : value.filter((item) => item !== offering),
                )
              }
              class={markClass}
            />
          </label>
        );
      })}
    </div>
  );
}

const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const asOptions = (values: readonly string[], current: string): SelectOption[] =>
  [...values, ...(current && !values.includes(current) ? [current] : [])].map((value) => ({
    value,
    label: value,
  }));

/** Hora e minuto em dois seletores compactos. */
function TimeSelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [hour = '08', minute = '00'] = value.split(':');
  return (
    <span class="inline-flex items-center gap-1">
      <span class="w-[4.75rem]">
        <SelectControl
          id={`${id}-hour`}
          aria-label={`${label}: hora`}
          options={asOptions(hours, hour)}
          value={hour}
          onChange={(event) => onChange(`${event.currentTarget.value}:${minute}`)}
        />
      </span>
      <span aria-hidden="true">:</span>
      <span class="w-[4.75rem]">
        <SelectControl
          id={`${id}-minute`}
          aria-label={`${label}: minuto`}
          options={asOptions(scheduleMinutes, minute)}
          value={minute}
          onChange={(event) => onChange(`${hour}:${event.currentTarget.value}`)}
        />
      </span>
    </span>
  );
}

function ScheduleEditor({
  days,
  onChange,
}: {
  days: ScheduleDay[];
  onChange: (days: ScheduleDay[]) => void;
}) {
  const update = (day: number, patch: Partial<ScheduleDay>) =>
    onChange(days.map((item) => (item.day === day ? { ...item, ...patch } : item)));
  return (
    <div id="trainingSchedule" class="flex flex-col divide-y divide-pz-line">
      {scheduleOrder.map((dayNumber) => {
        const day = days.find((item) => item.day === dayNumber)!;
        const name = weekdayNames[dayNumber];
        return (
          <div
            key={dayNumber}
            data-training-day={dayNumber}
            class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
          >
            <label class="flex min-w-[9rem] cursor-pointer items-center gap-2 text-sm font-medium text-pz-ink">
              <input
                type="checkbox"
                id={`trainingDay-${dayNumber}`}
                checked={day.enabled}
                onChange={(event) => update(dayNumber, { enabled: event.currentTarget.checked })}
                class={markClass}
              />
              {name}
            </label>
            {day.enabled ? (
              <div class="flex flex-wrap items-center gap-1.5 text-[13px] text-pz-muted">
                <span>Das</span>
                <TimeSelect
                  id={`schedule-${dayNumber}-start`}
                  label={`${name}, início`}
                  value={`${day.startHour}:${day.startMinute}`}
                  onChange={(value) =>
                    update(dayNumber, { startHour: value.slice(0, 2), startMinute: value.slice(3) })
                  }
                />
                <span>às</span>
                <TimeSelect
                  id={`schedule-${dayNumber}-end`}
                  label={`${name}, término`}
                  value={`${day.endHour}:${day.endMinute}`}
                  onChange={(value) =>
                    update(dayNumber, { endHour: value.slice(0, 2), endMinute: value.slice(3) })
                  }
                />
              </div>
            ) : (
              <span class="text-[13px] text-pz-muted">Fechado</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function TextInput({
  id,
  label,
  value,
  onInput,
  help,
  hint,
  placeholder,
  maxLength,
  class: className,
}: {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  help?: string;
  hint?: string;
  placeholder?: string;
  maxLength: number;
  class?: string;
}) {
  return (
    <FieldShell id={id} label={label} help={help} hint={hint} class={className}>
      <input
        id={id}
        type="text"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onInput={(event) => onInput(event.currentTarget.value)}
        class={cx(controlClass, 'h-11')}
      />
    </FieldShell>
  );
}

function TextArea({
  id,
  label,
  value,
  onInput,
  hint,
  placeholder,
  maxLength,
  counter = false,
}: {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  hint?: string;
  placeholder?: string;
  maxLength: number;
  counter?: boolean;
}) {
  return (
    <FieldShell id={id} label={label} hint={hint}>
      <textarea
        id={id}
        rows={3}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onInput={(event) => onInput(event.currentTarget.value)}
        class={cx(controlClass, 'min-h-[4.5rem] py-2.5 leading-relaxed')}
      />
      {counter && (
        <span class="self-end text-[12px] tabular-nums text-pz-muted" aria-hidden="true">
          {value.length}/{maxLength}
        </span>
      )}
    </FieldShell>
  );
}

function Select({
  id,
  label,
  value,
  options,
  onChange,
  empty = 'Não especificar',
}: {
  id: string;
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  empty?: string;
}) {
  return (
    <FieldShell id={id} label={label}>
      <SelectControl
        id={id}
        labelledBy={`${id}-label`}
        options={[{ value: '', label: empty }, ...asOptions(options, value)]}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </FieldShell>
  );
}

function ProfileCard({
  state,
  actions,
}: {
  state: BusinessScreenState;
  actions: BusinessScreenActions;
}) {
  const { draft, meta } = state;
  const set = actions.onChange;
  const solo = draft.team === 'solo';
  const ready = Boolean(draft.team) && draft.offerings.length > 0;
  const blocker = soloBlocker(draft, meta);
  const example = descriptionExamples[draft.offerings[0] ?? 'in_person_services'];
  return (
    <PanelSection title="Seu negócio" data-business-card="profile">
      <Question id="wsStepTeam" title="Você trabalha sozinho ou tem equipe?" divided={false}>
        <Choices
          name="wsTeamStructure"
          value={draft.team}
          options={[
            { value: 'solo', label: 'Trabalho sozinho' },
            { value: 'team', label: 'Tenho equipe' },
          ]}
          onChange={(team) => set({ team })}
        />
        {blocker && (
          <p id="wsSoloBlockedNotice" role="alert" class={notice}>
            {blocker}
          </p>
        )}
      </Question>

      {draft.team && (
        <Question
          id="wsStepOfferings"
          title={solo ? 'O que você oferece aos seus clientes?' : 'O que o seu negócio oferece?'}
          hint="Marque tudo o que vale. As próximas perguntas se ajustam ao que você marcar."
        >
          <OfferingCards value={draft.offerings} onChange={(offerings) => set({ offerings })} />
        </Question>
      )}

      {ready && draftOffersServices(draft) && (
        <Question
          id="wsStepHealth"
          title={solo ? 'Você atua na área da saúde?' : 'O negócio é da área da saúde?'}
          help={HEALTH_HELP}
        >
          <Choices
            name="wsHealthMode"
            value={draft.health}
            options={[
              { value: 'yes', label: 'Sim, é da área da saúde' },
              { value: 'no', label: 'Não' },
            ]}
            onChange={(health) => set({ health })}
          />
        </Question>
      )}

      {ready && solo && (
        <Question
          id="soloIdentityModeGroup"
          title="Como você se apresenta para os clientes?"
          help={IDENTITY_HELP}
        >
          <Choices
            name="wsSoloIdentityMode"
            value={draft.identity}
            options={[
              { value: 'personal', label: 'Com o meu nome' },
              { value: 'brand', label: 'Com uma marca' },
            ]}
            onChange={(identity) => set({ identity })}
          />
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
            <TextInput
              id="cfgSoloName"
              label="Seu nome"
              value={draft.soloName}
              placeholder="Ex.: Ana Souza"
              maxLength={businessTextLimits.solo_profile_name}
              onInput={(soloName) => set({ soloName })}
            />
            {draft.identity === 'brand' && (
              <TextInput
                id="cfgBusinessName"
                label="Nome da marca"
                value={draft.businessName}
                placeholder="Ex.: Estúdio Bela Forma"
                maxLength={businessTextLimits.business_name}
                onInput={(businessName) => set({ businessName })}
              />
            )}
          </div>
        </Question>
      )}

      {ready && !solo && (
        <div class="border-t border-pz-line pt-5">
          <TextInput
            id="cfgBusinessName"
            label="Nome do negócio"
            hint="É o nome que a IA usa com os clientes."
            value={draft.businessName}
            placeholder="Ex.: Estúdio Sorriso"
            maxLength={businessTextLimits.business_name}
            onInput={(businessName) => set({ businessName })}
            class="max-w-md"
          />
        </div>
      )}

      {ready && (
        <div class="border-t border-pz-line pt-5">
          <TextArea
            id="cfgBusinessDescription"
            label={
              solo && draft.identity === 'personal'
                ? 'Conte em uma frase o que você faz'
                : 'Conte em uma frase o que o negócio faz'
            }
            hint="A IA usa essa frase para se apresentar e entender o que faz sentido oferecer."
            value={draft.description}
            placeholder={example}
            maxLength={businessTextLimits.business_description}
            counter
            onInput={(description) => set({ description })}
          />
        </div>
      )}
    </PanelSection>
  );
}

function OperationCard({
  state,
  actions,
}: {
  state: BusinessScreenState;
  actions: BusinessScreenActions;
}) {
  const { draft } = state;
  const set = actions.onChange;
  const solo = draft.team === 'solo';
  const profile = draftProfile(draft);
  const inPerson = offers(profile, 'in_person_services');
  const online = offers(profile, 'online_services');
  const physical = offers(profile, 'physical_products');
  const parts: ComponentChildren[] = [];
  const divided = () => parts.length > 0;

  if (inPerson)
    parts.push(
      <Question
        key="in-person"
        id="wsStepInPerson"
        title="Onde acontece o atendimento presencial?"
        divided={divided()}
      >
        <Choices<InPersonLocation>
          name="wsInPersonLocation"
          value={draft.inPersonLocation}
          options={[
            { value: 'own_place', label: solo ? 'No meu endereço' : 'No endereço do negócio' },
            { value: 'client_place', label: 'Vou até o cliente' },
            { value: 'both', label: 'Nos dois' },
          ]}
          onChange={(inPersonLocation) => set({ inPersonLocation })}
        />
      </Question>,
    );
  if (physical)
    parts.push(
      <Question
        key="delivery"
        id="wsStepDelivery"
        title="Como o cliente recebe os produtos físicos?"
        divided={divided()}
      >
        <Checks<ProductDelivery>
          name="wsProductDelivery"
          values={draft.delivery}
          options={[
            { value: 'shipping', label: 'Envio ou entrega' },
            { value: 'pickup', label: 'Retirada no local' },
          ]}
          onChange={(delivery) => set({ delivery })}
        />
        {offersShipping(profile) && (
          <TextArea
            id="cfgDeliveryDetails"
            label="Área de entrega, prazo e frete"
            hint="Vale para todos os produtos. Se algum for diferente, diga no cadastro dele no Catálogo."
            value={draft.deliveryDetails}
            placeholder="Ex.: Entregamos em Curitiba e região em até 2 dias; enviamos para todo o Brasil pelos Correios (3 a 7 dias úteis). Frete grátis acima de R$ 200."
            maxLength={businessTextLimits.delivery_details}
            onInput={(deliveryDetails) => set({ deliveryDetails })}
          />
        )}
      </Question>,
    );
  if (businessHasAddress(profile))
    parts.push(
      <div
        key="address"
        class={cx(
          'grid grid-cols-1 gap-4 md:grid-cols-2',
          divided() && 'border-t border-pz-line pt-5',
        )}
      >
        <TextArea
          id="cfgAddress"
          label="Endereço completo"
          value={draft.address}
          placeholder="Rua, número, bairro, cidade e um ponto de referência."
          maxLength={businessTextLimits.address}
          onInput={(address) => set({ address })}
        />
        <Question id="businessParking" title="Como chegar" divided={false}>
          <Checks
            name="cfgParking"
            values={draft.parking}
            options={[
              ...parkingOptions,
              ...draft.parking.filter((item) => !parkingOptions.includes(item)),
            ].map((value) => ({ value, label: value }))}
            onChange={(parking) => set({ parking })}
          />
        </Question>
      </div>,
    );
  if (online)
    parts.push(
      <div key="online" class={cx(divided() && 'border-t border-pz-line pt-5')}>
        <TextArea
          id="cfgOnlineServiceDetails"
          label="Como funciona o atendimento online (opcional)"
          value={draft.onlineDetails}
          placeholder="Ex.: Atendimento para todo o Brasil pelo Google Meet, Zoom ou WhatsApp."
          maxLength={businessTextLimits.online_service_details}
          onInput={(onlineDetails) => set({ onlineDetails })}
        />
      </div>,
    );

  const holiday = (
    <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
      <input
        id="cfgHolidayService"
        type="checkbox"
        checked={draft.holiday}
        onChange={(event) => set({ holiday: event.currentTarget.checked })}
        class={markClass}
      />
      <span>{solo ? 'Atendo em feriados' : 'O negócio atende em feriados'}</span>
    </label>
  );
  if (solo)
    parts.push(
      <Question
        key="hours"
        id="wsStepHours"
        title="Como funcionam os seus horários?"
        divided={divided()}
      >
        <Choices
          name="wsHoursMode"
          value={draft.hoursMode}
          options={[
            { value: 'scheduled', label: 'Horários definidos' },
            { value: 'always', label: 'Todos os dias, 24 horas' },
          ]}
          onChange={(hoursMode) => set({ hoursMode })}
        />
        {draft.hoursMode === 'always' && (
          <p id="wsHoursAlwaysWarning" role="status" class={notice}>
            <strong>Atenção:</strong> com o atendimento 24 horas, a IA pode marcar atendimentos em
            qualquer dia e horário, inclusive de madrugada.
          </p>
        )}
        {draft.hoursMode === 'scheduled' && (
          <div class="flex flex-col gap-3">
            <p class="m-0 text-[13px] text-pz-muted">
              Estes horários valem para a sua Agenda e para a IA marcar ou encaminhar conversas.
            </p>
            <ScheduleEditor days={draft.schedule} onChange={(schedule) => set({ schedule })} />
            <div class="flex flex-col gap-3 border-t border-pz-line pt-4">
              {holiday}
              <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
                <input
                  id="cfgSoloBreakEnabled"
                  type="checkbox"
                  checked={draft.breakEnabled}
                  onChange={(event) => set({ breakEnabled: event.currentTarget.checked })}
                  class={markClass}
                />
                <span>Faço pausa para almoço</span>
              </label>
              {draft.breakEnabled && (
                <div
                  id="soloBreakFields"
                  class="flex flex-wrap items-center gap-1.5 text-[13px] text-pz-muted"
                >
                  <span>Das</span>
                  <TimeSelect
                    id="cfgSoloBreakStart"
                    label="Início do almoço"
                    value={draft.breakStart}
                    onChange={(breakStart) => set({ breakStart })}
                  />
                  <span>às</span>
                  <TimeSelect
                    id="cfgSoloBreakEnd"
                    label="Fim do almoço"
                    value={draft.breakEnd}
                    onChange={(breakEnd) => set({ breakEnd })}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </Question>,
    );
  else
    parts.push(
      <div
        key="hours"
        class={cx('flex flex-col gap-2', divided() && 'border-t border-pz-line pt-5')}
      >
        {holiday}
        <p class="m-0 text-[13px] text-pz-muted">
          Os dias e horários de cada pessoa ficam em Agenda → Profissionais.
        </p>
      </div>,
    );
  if (draftOffersServices(draft))
    parts.push(
      <div key="delay" class="max-w-md border-t border-pz-line pt-5">
        <Select
          id="cfgDelayTolerance"
          label="Tolerância para atrasos (opcional)"
          value={draft.delayTolerance}
          options={delayOptions}
          onChange={(delayTolerance) => set({ delayTolerance })}
        />
      </div>,
    );

  return (
    <PanelSection title="Onde e quando" data-business-card="operation">
      {parts}
    </PanelSection>
  );
}

function HealthCard({
  state,
  actions,
}: {
  state: BusinessScreenState;
  actions: BusinessScreenActions;
}) {
  const { draft } = state;
  const set = actions.onChange;
  const solo = draft.team === 'solo';
  return (
    <PanelSection
      title={solo ? 'Atendimento clínico e convênios' : 'Saúde'}
      data-business-card="health"
    >
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        {!solo && (
          <TextInput
            id="cfgDoctorName"
            label="Responsável técnico"
            value={draft.doctorName}
            placeholder="Ex.: Dr. Roberto Silva"
            maxLength={businessTextLimits.doctor_name}
            onInput={(doctorName) => set({ doctorName })}
          />
        )}
        <fieldset id="councilFieldWrap" class="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
          <legend class="float-left mb-1.5 p-0 text-sm font-medium text-pz-ink">
            {solo ? 'Seu registro profissional' : 'Registro profissional'}
          </legend>
          <div class="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3 sm:grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1.2fr)]">
            <SelectControl
              id="trainingCouncilType"
              aria-label="Conselho"
              options={[
                { value: '', label: 'Não informar' },
                ...councilTypes.map((value) => ({ value, label: value })),
              ]}
              value={draft.councilType}
              onChange={(event) =>
                set({ councilType: event.currentTarget.value as BusinessDraft['councilType'] })
              }
            />
            {draft.councilType && (
              <SelectControl
                id="trainingCouncilState"
                aria-label="UF do conselho"
                options={brazilStates.map((value) => ({ value, label: value }))}
                value={draft.councilState}
                onChange={(event) => set({ councilState: event.currentTarget.value })}
              />
            )}
            {draft.councilType && (
              <input
                id="trainingCouncilNumber"
                aria-label="Número do registro"
                placeholder="Número"
                maxLength={30}
                value={draft.councilNumber}
                onInput={(event) => set({ councilNumber: event.currentTarget.value })}
                class={cx(controlClass, 'col-span-2 h-11 sm:col-span-1')}
              />
            )}
          </div>
        </fieldset>
        <div class="flex flex-col gap-3">
          <Select
            id="trainingInsuranceMode"
            label="Planos e convênios"
            value={draft.insuranceMode}
            options={insuranceOptions}
            onChange={(insuranceMode) => set({ insuranceMode })}
          />
          {draft.insuranceMode === insuranceOptions[2] && (
            <TextInput
              id="trainingInsuranceNames"
              label="Quais convênios"
              value={draft.insuranceNames}
              placeholder="Ex.: Amil, Bradesco Saúde, SulAmérica"
              maxLength={500}
              onInput={(insuranceNames) => set({ insuranceNames })}
            />
          )}
        </div>
        <TextArea
          id="cfgClinicalRules"
          label="Regras clínicas e biossegurança (opcional)"
          value={draft.clinicalRules}
          placeholder="Ex.: trazer exames anteriores; chegar 10 minutos antes."
          maxLength={businessTextLimits.clinical_rules}
          onInput={(clinicalRules) => set({ clinicalRules })}
        />
      </div>
    </PanelSection>
  );
}

function saveStatus({ draft, meta, dirty, error }: BusinessScreenState) {
  if (error) return error;
  if (soloBlocker(draft, meta)) return 'Resolva o aviso acima para salvar.';
  const missing = draftMissing(draft);
  if (missing.length)
    return `Para salvar, falta informar ${joinPt(missing.map((item) => item.label))}.`;
  const recommended = draftRecommended(draft);
  if (recommended.length)
    return `Para a IA responder melhor, complete também: ${joinPt(recommended)}.`;
  return dirty ? 'Há alterações ainda não salvas.' : 'Tudo certo por aqui.';
}

function SaveBar({ state }: { state: BusinessScreenState }) {
  const { draft, meta, saving, error } = state;
  const blocker = soloBlocker(draft, meta);
  const status = saveStatus(state);
  return (
    <div
      id="businessSaveBar"
      class="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pz-line bg-pz-panel p-3 pl-4 shadow-[0_8px_24px_rgba(11,11,15,0.08)]"
    >
      <p
        id="businessSaveStatus"
        role={error ? 'alert' : 'status'}
        class={cx('m-0 min-w-0 flex-1 text-[13px]', error ? 'text-pz-danger' : 'text-pz-muted')}
      >
        {status}
      </p>
      <Button
        id="btnSaveBusinessConfig"
        type="submit"
        variant="primary"
        disabled={saving || Boolean(blocker)}
      >
        {saving ? 'Salvando…' : 'Salvar configurações'}
      </Button>
    </div>
  );
}

/** No envio inválido, focamos o primeiro controle da pergunta correspondente. */
function focusMissingField(form: HTMLFormElement, field: string) {
  const firstControl: Record<string, string> = {
    wsStepTeam: 'wsTeamStructure',
    wsStepOfferings: 'offerings',
    wsStepHealth: 'wsHealthMode',
    wsStepInPerson: 'wsInPersonLocation',
    wsStepDelivery: 'wsProductDelivery',
    wsStepHours: 'wsHoursMode',
    trainingSchedule: `trainingDay-${scheduleOrder[0]}`,
    cfgSoloBreakStart: 'cfgSoloBreakStart-hour',
  };
  const name = firstControl[field] ?? field;
  const control = Array.from(form.elements).find(
    (item) => item.id === name || item.getAttribute('name') === name,
  );
  if (control instanceof HTMLElement) {
    control.focus();
    control.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }
}

export function BusinessSettingsScreen({
  state,
  actions,
}: {
  state: BusinessScreenState;
  actions: BusinessScreenActions;
}) {
  const { draft } = state;
  const ready = Boolean(draft.team) && draft.offerings.length > 0;
  return (
    <form
      id="businessConfigForm"
      noValidate
      class="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        actions.onSave((field) => focusMissingField(form, field));
      }}
    >
      <PanelSection title="Nome no painel" help={PANEL_NAME_HELP} data-business-card="panel-name">
        <input
          id="wsEditName"
          aria-label="Nome no painel"
          maxLength={120}
          placeholder="Ex.: Atendimento Principal"
          value={draft.panelName}
          onInput={(event) => actions.onChange({ panelName: event.currentTarget.value })}
          class={cx(controlClass, 'h-11 max-w-md')}
        />
      </PanelSection>
      <ProfileCard state={state} actions={actions} />
      {ready && <OperationCard state={state} actions={actions} />}
      {ready && draftIsHealth(draft) && <HealthCard state={state} actions={actions} />}
      <SaveBar state={state} />
    </form>
  );
}
