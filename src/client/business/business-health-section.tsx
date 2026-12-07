import { businessTextLimits } from '../../account/business-profile-contract';
import { controlClass, cx, PanelSection, SelectControl } from '../components';
import { type BusinessDraft, brazilStates, councilTypes, insuranceOptions } from './business-draft';
import {
  type BusinessScreenActions,
  type BusinessScreenState,
  Select,
  TextArea,
  TextInput,
} from './business-form-controls';

export function BusinessHealthSection({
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
          label="Orientações clínicas e biossegurança (opcional)"
          value={draft.clinicalRules}
          placeholder="Ex.: trazer exames anteriores; chegar 10 minutos antes."
          maxLength={businessTextLimits.clinical_rules}
          onInput={(clinicalRules) => set({ clinicalRules })}
        />
      </div>
    </PanelSection>
  );
}
