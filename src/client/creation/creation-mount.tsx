import { effect } from '@preact/signals';
import { mountScreen } from '../components/mount';
import { dashboardMounts } from '../dashboard/mounts';
import {
  backBusinessCreation,
  changeCreationNiche,
  changeCreationName,
  chooseCreationNiche,
  closeBusinessCreation,
  continueBusinessCreation,
  creationState,
  leaveCreationForPlan,
} from './creation-flow';
import { CreationScreen } from './creation-screen';

const actions = {
  close: closeBusinessCreation,
  back: backBusinessCreation,
  changeNiche: changeCreationNiche,
  chooseNiche: chooseCreationNiche,
  changeName: changeCreationName,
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
