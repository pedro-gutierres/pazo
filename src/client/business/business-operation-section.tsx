import type { ComponentChildren } from 'preact';
import { businessTextLimits } from '../../account/business-profile-contract';
import { cx, PanelSection } from '../components';
import { delayOptions, hasOwnHours, parkingOptions } from './business-draft';
import { ScheduleEditor } from './schedule-editor';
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
  const parts: ComponentChildren[] = [];
  const divided = () => parts.length > 0;

  // Quem recebe pedidos conta a entrega na seção Entrega, com bairros e taxas.
  if (
    draft.deliveryDetails ||
    (!state.delivery && (!draft.services || draft.offerings.includes('physical_products')))
  )
    parts.push(
      <div key="delivery">
        <TextArea
          id="cfgDeliveryDetails"
          label="Entrega e retirada"
          value={draft.deliveryDetails}
          placeholder="Ex.: Entregamos em Curitiba ou você pode retirar na loja."
          maxLength={businessTextLimits.delivery_details}
          onInput={(deliveryDetails) => set({ deliveryDetails })}
        />
      </div>,
    );
  const digitalOrOnlineOnly =
    draft.offerings.length > 0 &&
    !draft.offerings.includes('in_person_services') &&
    !draft.offerings.includes('physical_products');
  if (digitalOrOnlineOnly) {
    parts.push(
      <div
        key="receives-in-person"
        class={cx('flex flex-wrap items-center gap-3', divided() && 'border-t border-pz-line pt-5')}
      >
        <label class="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-pz-ink">
          <input
            id="cfgReceivesInPerson"
            type="checkbox"
            checked={draft.receivesInPerson}
            onChange={(event) => set({ receivesInPerson: event.currentTarget.checked })}
            class={markClass}
          />
          <span>Você recebe clientes neste endereço?</span>
        </label>
        {!draft.receivesInPerson && (draft.address.trim() || draft.parking.length > 0) && (
          <button
            id="btnClearHiddenAddress"
            type="button"
            class="text-[13px] font-medium text-pz-muted underline hover:text-pz-ink"
            onClick={() => set({ address: '', parking: [] })}
          >
            Limpar endereço salvo
          </button>
        )}
      </div>,
    );
  }
  if (!digitalOrOnlineOnly || draft.receivesInPerson) {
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
          label="Endereço para informar aos clientes"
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
  }
  if (draft.services || draft.serviceLocationDetails) {
    parts.push(
      <div key="service-location" class={cx(divided() && 'border-t border-pz-line pt-5')}>
        <TextArea
          id="cfgServiceLocationDetails"
          label="Detalhes do atendimento presencial (opcional)"
          value={draft.serviceLocationDetails}
          placeholder="Ex.: Atendemos a domicílio em Curitiba."
          maxLength={businessTextLimits.service_location_details}
          onInput={(serviceLocationDetails) => set({ serviceLocationDetails })}
        />
      </div>,
    );
  }
  if (draft.services || draft.onlineDetails)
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
  if (hasOwnHours(draft))
    parts.push(
      <Question
        key="hours"
        id="wsStepHours"
        title={solo ? 'Como funcionam os seus horários?' : 'Quando você abre?'}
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
            {draft.services && solo
              ? 'A IA responde a qualquer hora, mas só marca nos horários livres da Agenda.'
              : 'A IA responde e fecha com o cliente a qualquer hora.'}
          </p>
        )}
        {draft.hoursMode === 'scheduled' && (
          <div class="flex flex-col gap-3">
            {solo && (
              <p class="m-0 text-[13px] text-pz-muted">
                Estes horários valem para a sua Agenda e para a IA marcar ou encaminhar conversas.
              </p>
            )}
            <ScheduleEditor days={draft.schedule} onChange={(schedule) => set({ schedule })} />
            <div class="flex flex-col gap-3 border-t border-pz-line pt-4">
              {holiday}
              {solo && (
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
              )}
              {solo && draft.breakEnabled && (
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
          Os dias e horários de cada pessoa ficam em Equipe.
        </p>
      </div>,
    );
  if (draft.services)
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
