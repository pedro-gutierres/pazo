import type { WorkspaceHome } from '../../app/workspace/workspace-home-contract';
import { Button, cx } from '../components';
import { ChartTips } from './home-charts';
import { ChartsRow, DayPanel } from './home-day';
import {
  AnswerDialog,
  type HomeAnswerState,
  type HomeNeedsActions,
  NeedsPanel,
} from './home-needs';
import { type HomePeopleActions, PeoplePanel } from './home-people';
import { type HomeSetupActions, SetupPanel, type SetupState } from './home-setup';

export type HomeScreenState = {
  /** Só acompanha: o dia e os gráficos, sem o que pede ação. */
  viewOnly?: boolean;
  home: WorkspaceHome | null;
  /** Os primeiros passos, até a IA atender. */
  setup: SetupState | null;
  loading: boolean;
  error: string;
  growing: boolean;
  /** "Precisa de você" aberto por inteiro. */
  showAll: boolean;
  /** Dúvida da IA sendo respondida na janela. */
  answer: HomeAnswerState | null;
  /** Quem o dono já chamou: sai de quem vale chamar. */
  called: readonly string[];
  /** Quem vale chamar, aberto por inteiro. */
  allPeople: boolean;
};

export type HomeScreenActions = HomeNeedsActions &
  HomePeopleActions &
  HomeSetupActions & { onRetry: () => void };

export function HomeScreen({
  state,
  actions,
}: {
  state: HomeScreenState;
  actions: HomeScreenActions;
}) {
  const { home } = state;
  if (!home) {
    return (
      <div class="flex flex-col items-start gap-3 py-6" data-home-status>
        <p class="m-0 text-sm text-pz-muted" role={state.error ? 'alert' : 'status'}>
          {state.error || 'Carregando…'}
        </p>
        {state.error && <Button onClick={actions.onRetry}>Tentar de novo</Button>}
      </div>
    );
  }
  return (
    <div class="mx-auto w-full max-w-6xl py-2" data-home-moment={home.moment}>
      {home.day ? (
        <ChartTips>
          <div class="flex flex-col gap-5">
            <div
              class={cx(
                'grid gap-5',
                !state.viewOnly && 'lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]',
              )}
            >
              <DayPanel day={home.day} home={home} />
              {!state.viewOnly && (
                <NeedsPanel
                  needs={home.needs}
                  showAll={state.showAll}
                  growing={state.growing}
                  actions={actions}
                />
              )}
            </div>
            {!state.viewOnly && home.opportunity && (
              <PeoplePanel
                opportunity={home.opportunity}
                called={state.called}
                showAll={state.allPeople}
                actions={actions}
              />
            )}
            <ChartsRow home={home} />
          </div>
        </ChartTips>
      ) : (
        state.setup && <SetupPanel home={home} state={state.setup} actions={actions} />
      )}
      <AnswerDialog answer={state.answer} actions={actions} />
    </div>
  );
}
