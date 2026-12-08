import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { dashboardMounts } from '../dashboard/mounts';
import {
  answerBusinessCreation,
  backBusinessCreation,
  changeCreationDraft,
  closeBusinessCreation,
  creationState,
  enterCreatedBusiness,
  restartBusinessCreation,
} from './creation-flow';
import { CreationScreen } from './creation-screen';

/** Monta as perguntas de criação no ponto fixo da moldura do painel. */
export function mountBusinessCreation() {
  const root = dashboardMounts.workspaceDialogRoot;
  if (!root) return;
  effect(() => {
    mountScreen(
      root,
      <CreationScreen
        state={creationState.value}
        close={closeBusinessCreation}
        back={backBusinessCreation}
        restart={restartBusinessCreation}
        changeDraft={changeCreationDraft}
        answer={(text) => {
          void answerBusinessCreation(text);
        }}
        enter={enterCreatedBusiness}
      />,
    );
  });
}
