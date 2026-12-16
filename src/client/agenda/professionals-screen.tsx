import { dashboardHref } from '../core/dashboard-location';
import { Button } from '../components';
import { primary } from './agenda-styles';
import {
  type ProfessionalCard,
  ProfessionalCards,
  type ProfessionalCardsActions,
} from './professional-cards';

export {
  defaultProfessionalInitial,
  type ProfessionalFormValues,
  ProfessionalModal,
  type ProfessionalModalActions,
  type ProfessionalModalInitial,
  type ProfessionalModalState,
  type ProfessionalServiceOption,
} from './professional-modal';

export type ProfessionalsScreenState = {
  loading: boolean;
  failed: boolean;
  status: string;
  items: ProfessionalCard[];
  showAgendaBackLink?: boolean;
  showAccountTeamLink?: boolean;
};

export type ProfessionalsScreenActions = ProfessionalCardsActions & {
  onCreate: (opener: HTMLButtonElement) => void;
  onRetry: () => void;
  onOpenAccountTeam?: () => void;
};

/** Tela unificada de Equipe do negócio (pessoas, papéis e expediente na Agenda). */
export function ProfessionalsScreen({
  state,
  actions,
}: {
  state: ProfessionalsScreenState;
  actions: ProfessionalsScreenActions;
}) {
  return (
    <>
      {state.showAgendaBackLink !== false && (
        <a
          href={dashboardHref('agenda')}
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
      )}
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h2 id="professionalsListHeading" class="m-0 text-xl font-semibold text-pz-ink">
            Quem atende por aqui?
          </h2>
          <p class="m-0 text-[13px] text-pz-muted">
            Pessoas, papéis e horários disponíveis para a IA encaminhar ou agendar.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {state.showAccountTeamLink && actions.onOpenAccountTeam && (
            <Button id="btnPeopleAccountTeam" onClick={actions.onOpenAccountTeam}>
              Acessos da conta
            </Button>
          )}
          <button
            id="createProfessional"
            type="button"
            class={primary}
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
            Adicionar pessoa
          </button>
        </div>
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
