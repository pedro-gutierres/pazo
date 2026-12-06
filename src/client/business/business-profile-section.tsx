import { type BusinessOffering, businessTextLimits } from '../../account/business-profile-contract';
import { PanelSection } from '../components';
import {
  type BusinessScreenActions,
  type BusinessScreenState,
  Choices,
  Question,
  TextArea,
  TextInput,
} from './business-form-controls';

const HEALTH_HELP =
  'Consultórios, clínicas, psicologia, odontologia, estética clínica e afins. Com a saúde marcada, a IA evita diagnósticos e prescrições e você informa o registro profissional e os convênios.';
const IDENTITY_HELP =
  'Define como a IA se refere a você nas conversas: por exemplo, "Dra. Ana" (marca pessoal) ou "Estúdio Bela Forma" (marca comercial).';

/** Exemplo da frase sobre o negócio, conforme o primeiro tipo de oferta marcado. */
const descriptionExamples: Record<BusinessOffering, string> = {
  in_person_services: 'Ex.: Estúdio de pilates em Curitiba focado em reabilitação e pós-parto.',
  online_services: 'Ex.: Psicóloga clínica com atendimento online para adultos com ansiedade.',
  physical_products:
    'Ex.: Loja de cosméticos naturais feitos à mão, com entrega em Belo Horizonte.',
  digital_products: 'Ex.: Cursos online de confeitaria para quem quer vender doces em casa.',
};

export function BusinessProfileSection({
  state,
  actions,
}: {
  state: BusinessScreenState;
  actions: BusinessScreenActions;
}) {
  const { draft } = state;
  const set = actions.onChange;
  const solo = draft.team === 'solo';
  const example = descriptionExamples[draft.offerings[0] ?? 'in_person_services'];
  return (
    <PanelSection title="Seu negócio" data-business-card="profile">
      {draft.services && (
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

      {solo && (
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

      {!solo && (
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
    </PanelSection>
  );
}
