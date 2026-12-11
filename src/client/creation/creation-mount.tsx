import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { dashboardMounts } from '../dashboard/mounts';
import {
  answerCreationStep,
  backBusinessCreation,
  changeCreationSchedule,
  changeCreationText,
  chooseCreationNiche,
  closeBusinessCreation,
  continueBusinessCreation,
  creationState,
  enterCreatedBusiness,
} from './creation-flow';
import { CreationScreen } from './creation-screen';

const actions = {
  close: closeBusinessCreation,
  back: backBusinessCreation,
  chooseNiche: chooseCreationNiche,
  answer: answerCreationStep,
  changeText: changeCreationText,
  changeSchedule: changeCreationSchedule,
  next: () => {
    void continueBusinessCreation();
  },
  enter: enterCreatedBusiness,
};

/** Monta a criação do negócio no ponto fixo da moldura do painel. */
export function mountBusinessCreation() {
  const root = dashboardMounts.workspaceDialogRoot;
  if (!root) return;
  effect(() => {
    mountScreen(root, <CreationScreen state={creationState.value} actions={actions} />);
  });
}
