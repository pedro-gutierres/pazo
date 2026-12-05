import type { ComponentChildren } from 'preact';
import {
  type InPersonLocation,
  type ProductDelivery,
  type ScheduleDay,
  businessHasAddress,
  businessTextLimits,
  offers,
  offersShipping,
  weekdayNames,
} from '../../account/business-profile-contract';
import { cx, PanelSection } from '../components';
import {
  delayOptions,
  draftOffersServices,
  draftProfile,
  parkingOptions,
  scheduleOrder,
} from './business-draft';
import {
  type BusinessScreenActions,
  type BusinessScreenState,
  Checks,
  Choices,
  markClass,
  noticeClass,
  Question,
  Select,
  TextArea,
  TimeSelect,
} from './business-form-controls';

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

export function BusinessOperationSection({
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
          <p id="wsHoursAlwaysWarning" role="status" class={noticeClass}>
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
