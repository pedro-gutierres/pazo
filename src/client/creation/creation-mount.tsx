import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { dashboardMounts } from '../dashboard/mounts';
import {
  answerCreationStep,
  backBusinessCreation,
  changeCreationNiche,
  changeCreationText,
  chooseCreationNiche,
  closeBusinessCreation,
  continueBusinessCreation,
  creationState,
  leaveCreationForPlan,
  togglePreparingForClient,
} from './creation-flow';
import { CreationScreen } from './creation-screen';

const actions = {
  close: closeBusinessCreation,
  back: backBusinessCreation,
  changeNiche: changeCreationNiche,
  togglePreparingForClient,
  chooseNiche: chooseCreationNiche,
  answer: answerCreationStep,
  changeText: changeCreationText,
  openPlan: leaveCreationForPlan,
  next: () => {
    void continueBusinessCreation();
  },
};

/** Monta a criação do negócio no ponto fixo da moldura do painel. */
export function mountBusinessCreation() {
  const root = dashboardMounts.workspaceDialogRoot;
  if (!root) return;
  effect(() => {
    mountScreen(root, <CreationScreen state={creationState.value} actions={actions} />);
  });
}
