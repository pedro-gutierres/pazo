import {
  type BusinessOffering,
  businessOfferingLabels,
  businessOfferings,
  businessTextLimits,
} from '../../account/business-profile-contract';
import { cx, PanelSection } from '../components';
import { BoxIcon, DownloadIcon, MapPinIcon, VideoIcon } from '../components/icons';
import { draftOffersServices, soloBlocker } from './business-draft';
import {
  type BusinessScreenActions,
  type BusinessScreenState,
  Choices,
  markClass,
  noticeClass,
  Question,
  TextArea,
  TextInput,
} from './business-form-controls';

const HEALTH_HELP =
  'Consultórios, clínicas, psicologia, odontologia, estética clínica e afins. Com a saúde marcada, a IA evita diagnósticos e prescrições e você informa o registro profissional e os convênios.';
const IDENTITY_HELP =
  'Define como a IA se refere a você nas conversas: por exemplo, "Dra. Ana" (marca pessoal) ou "Estúdio Bela Forma" (marca comercial).';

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

export function BusinessProfileSection({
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
          <p id="wsSoloBlockedNotice" role="alert" class={noticeClass}>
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
